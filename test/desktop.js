/* Tests a packaged app on the system it is made for, the way people use it. The release workflow runs this
   on every system and publishes only when it passes on all of them.

   node test/desktop.js <archive of the app> [the same archive of the last release] [folder for results]

   With the older archive it also checks that the new app opens what the older one saved. */
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync, spawnSync } = require('child_process');
const { _electron } = require('playwright-core');

const [archive, older, results = path.join(__dirname, 'shots', 'desktop')] = process.argv.slice(2);
const MAC = process.platform === 'darwin', WIN = process.platform === 'win32', LINUX = !MAC && !WIN;
const VERSION = require('../desktop/package.json').version;
if (!archive || (!LINUX && !process.env.CI)) {
  console.error(archive ? 'This replaces the data that VarStat saved on this computer. Set CI=1 to run it anyway.' : 'usage: node test/desktop.js <archive> [older archive] [folder for results]');
  process.exit(2);
}

const temp = (name) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `varstat-${name}-`));
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* Windows can still hold a file */ } });
  return dir;
};
if (LINUX) process.env.XDG_CONFIG_HOME = temp('settings'); // so that the settings of the person who runs this stay as they are
if (WIN) delete process.env.PSModulePath; // when PowerShell 7 started this, Windows PowerShell would find that one's modules here and fail
// Linux: only root can set up the sandbox, and without a screen the app can run unseen
const FLAGS = LINUX ? ['--no-sandbox', ...(process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? [] : ['--ozone-platform=headless', '--disable-gpu'])] : [];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (test, ms = 15000) => { for (const end = Date.now() + ms; ;) { if (await test()) return true; if (Date.now() > end) return false; await wait(200); } };
const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', timeout: 180000, maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
// an error stops the code at once; without "exit 0", a last command that finds nothing would also count as an error
const powershell = (code) => run('powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(`$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'\n${code}\nexit 0`, 'utf16le').toString('base64'));
let wrong = 0;
const check = (what, ok, info = '') => { if (!ok) wrong++; console.log((ok ? 'ok    ' : 'WRONG ') + what + (info ? ': ' + info : '')); };

function unpack(file) {
  const dir = temp('app');
  if (MAC) run('ditto', '-x', '-k', file, dir);
  else if (WIN) powershell(`Expand-Archive -LiteralPath '${path.resolve(file)}' -DestinationPath '${dir}'`);
  else run('tar', 'xzf', file, '-C', dir);
  const folder = MAC ? dir : path.join(dir, fs.readdirSync(dir)[0]), bundle = path.join(folder, 'VarStat.app');
  return { folder, bundle, exe: MAC ? path.join(bundle, 'Contents', 'MacOS', 'VarStat') : path.join(folder, WIN ? 'VarStat.exe' : 'varstat') };
}

async function start(exe, ...files) {
  const app = await _electron.launch({ executablePath: exe, args: [...FLAGS, ...files], timeout: 120000 }), page = await app.firstWindow(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // asked from outside again and again: waitForFunction needs eval, which the page's security policy blocks
  const ready = () => page.evaluate(() => !!(window.App && window.Dialogs && window.EXAMPLES)).catch(() => false);
  if (!(await until(ready, 60000))) throw new Error('the page did not get ready');
  return { app, page, errors };
}

// ---------------- what is in the archive ----------------
function contents({ folder, bundle, exe }) {
  const missing = ['README.txt', 'VarStat-LICENSE.txt', 'VarStat-NOTICE.md'].filter((f) => !fs.existsSync(path.join(folder, f)));
  check('instructions and licences', !missing.length, missing.length ? 'missing ' + missing.join(', ') : '');
  if (MAC) {
    const v = run('defaults', 'read', path.join(bundle, 'Contents', 'Info'), 'CFBundleShortVersionString'); check('version of the bundle', v === VERSION, v);
    const s = spawnSync('codesign', ['--verify', '--deep', '--strict', bundle], { encoding: 'utf8' }); check('signature', s.status === 0, s.stderr.trim()); // a Mac calls the app damaged without it
  }
  if (WIN) { const v = powershell(`(Get-Item '${exe}').VersionInfo.ProductVersion`); check('version of the program file', v === VERSION, v); }
}

// ---------------- data, report and settings saved by the last release ----------------
async function upgrade(oldExe, newExe) {
  const saved = (page) => page.evaluate(() => ({
    file: App.S.dsName, language: document.querySelector('#lang').value, decimals: App.S.settings.decimals,
    data: App.S.ds.columns.map((c) => [c.name, c.type, c.values]),
    numbers: App.S.report.map((e) => App.entryText(e).match(/\d+(?:[.,]\d+)?/g)), // not the words, which a new version may improve
  }));
  const a = await start(oldExe), last = await a.app.evaluate(({ app }) => app.getVersion());
  await a.page.selectOption('#lang', 'es'); await wait(400);
  await a.page.evaluate(() => { App.S.report = []; App.setDataset(Data.parseDelimited(window.EXAMPLES.find((x) => x.file === 'latin_square.csv').csv), 'mis datos.csv', { silent: true }); });
  const cell = a.page.locator('#grid input[data-r="0"][data-c="3"]'); await cell.fill('41.75'); await cell.press('Tab');
  await a.page.evaluate(() => Dialogs.descriptive());
  await a.page.locator('.dialog .listbox').first().locator('.item .grow', { hasText: 'Yield' }).first().click();
  await a.page.locator('.dialog .dlg-foot button.primary').last().click(); await wait(2000);
  const before = await saved(a.page); await a.app.close(); await wait(2500);

  const b = await start(newExe), after = await saved(b.page); await b.app.close();
  const lost = Object.keys(before).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  check(`opens what ${last} saved`, before.numbers.length === 1 && !lost.length && !b.errors.length, lost.length || b.errors.length ? [...lost, ...b.errors].join('; ') : `${after.file}, ${after.data[0][2].length} rows, language ${after.language}, one report`);
}

// ---------------- started by the system instead of this test ----------------
async function opened({ bundle, exe }) {
  const picture = path.resolve(results, 'desktop.png');
  if (MAC) {
    const NAME = 'VarStat.app/Contents/MacOS/VarStat', alive = () => spawnSync('pgrep', ['-f', NAME]).status === 0;
    run('open', bundle); await until(alive); await wait(6000);
    spawnSync('screencapture', ['-x', picture]); check('starts when it is opened in the Finder', alive());
    spawnSync('osascript', ['-e', 'quit app "VarStat"'], { timeout: 20000 });
    if (!(await until(() => !alive(), 10000))) spawnSync('pkill', ['-f', NAME]);
    await wait(1000);
  }
  if (WIN) {
    const out = powershell(`
      Start-Process '${exe}'
      for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Milliseconds 500; if (Get-Process VarStat -ErrorAction SilentlyContinue | Where-Object MainWindowTitle) { break } }
      Start-Sleep 4
      try {
        Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $m = New-Object System.Drawing.Bitmap $b.Width, $b.Height
        [System.Drawing.Graphics]::FromImage($m).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $m.Save('${picture}')
      } catch { }
      $w = Get-Process VarStat -ErrorAction SilentlyContinue | Where-Object MainWindowTitle
      "$($w.Responding) $($w.MainWindowTitle)"
      if ($w) { $w.CloseMainWindow() | Out-Null; Start-Sleep 3 }
      Get-Process VarStat -ErrorAction SilentlyContinue | Stop-Process -Force`);
    check('starts when it is opened in Explorer', /^True VarStat/.test(out), out);
  }
}

// ---------------- the features that differ between systems ----------------
async function features({ bundle, exe }) {
  const example = (f) => path.join(__dirname, '..', 'examples', f);
  const { app, page, errors } = await start(exe, example('factorial_blocks.csv'));
  const v = await app.evaluate(({ app: a }) => ({ version: a.getVersion(), electron: process.versions.electron, processor: process.arch }));
  check('version', v.version === VERSION, `${v.version} with Electron ${v.electron} for ${v.processor}`);
  const file = () => page.evaluate(() => (App.S.ds ? App.S.dsName : '')), shows = (name) => until(async () => (await file()) === name);
  check('opens the file it is started with', await shows('factorial_blocks.csv'), await file());

  const menus = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label).join(' | ')), menu = (label) => until(async () => (await menus()).includes(label), 5000);
  await page.selectOption('#lang', 'pt'); check('menus in Portuguese', await menu('Arquivo'), await menus());
  await page.selectOption('#lang', 'en'); check('menus in English', await menu('File | Edit | Analysis | Report'), await menus());

  const cell = page.locator('#grid input[data-r="0"][data-c="3"]'), value = () => page.evaluate(() => App.S.ds.columns[3].values[0]);
  const type = async (text) => { await cell.fill(text); await cell.press('Enter'); await wait(300); await page.evaluate(() => document.activeElement && document.activeElement.blur()); return value(); };
  const first = await value(), typed = await type('77'); await page.keyboard.press(MAC ? 'Meta+z' : 'Control+z'); await until(async () => (await value()) === first, 3000);
  check('edit and undo', typed === 77 && (await value()) === first, `${first} -> ${typed} -> ${await value()}`);

  // an analysis from the menu to the report
  await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items.find((i) => i.label === 'Analysis').submenu.items.find((i) => /^Analysis of variance/.test(i.label)).click());
  check('the menu opens the window of the analysis of variance', await until(() => page.evaluate(() => !!document.querySelector('.dialog .editor-line input')), 5000));
  const line = page.locator('.dialog .editor-line input'), next = async () => { await page.locator('.dialog .dlg-foot button.primary').click(); await wait(300); };
  for (const term of ['Block', 'Irrigation', 'Variety', 'Irrigation*Variety']) { await line.fill(term); await line.press('Enter'); }
  await next(); const card = page.locator('.src-card').nth(2); await card.getByRole('button', { name: '+ Add test' }).click(); await wait(200);
  await card.locator('select').first().selectOption('dunnett'); await wait(200); await next(); await next();
  await until(() => page.evaluate(() => App.S.report.length > 0));
  const text = await page.evaluate(() => App.S.report.map((e) => App.entryText(e)).join('\n')); check('analysis of variance with Dunnett', /Corrected total/.test(text) && /Dunnett/.test(text));
  await wait(500); await page.screenshot({ path: path.join(results, 'window.png') });

  // "Open with VarStat" while VarStat is running
  if (MAC) run('open', '-a', bundle, example('latin_square.csv')); else spawnSync(exe, [...FLAGS, example('latin_square.csv')], { timeout: 30000 });
  check('opens a second file while it is running', await shows('latin_square.csv'), await file());

  // on a Mac the menu bar gets a real key press before the page does
  if (MAC) {
    const press = async (keys, wanted) => {
      for (let i = 0; i < 3 && (await value()) !== wanted; i++) {
        await app.evaluate(({ app: a, BrowserWindow }) => { a.focus({ steal: true }); BrowserWindow.getAllWindows()[0].focus(); }); await wait(800);
        run('osascript', '-e', `tell application "System Events" to keystroke "z" using ${keys}`); await wait(800);
      }
      return value();
    };
    const was = await value(), now = await type('55'); const undone = await press('{command down}', was), redone = await press('{command down, shift down}', now);
    check('undo and redo from the keyboard', undone === was && redone === now, `${was} -> ${now} -> ${undone} -> ${redone}`);
  }

  const space = await page.evaluate(() => [document.documentElement.scrollHeight - innerHeight, getComputedStyle(document.body).margin].join(' ')); check('no margin and no second scrollbar', space === '0 0px', space);
  check('no errors in the page', !errors.length, errors.join('; ').slice(0, 600));
  await app.close();
}

(async () => {
  const system = LINUX ? /PRETTY_NAME="(.*)"/.exec(fs.readFileSync('/etc/os-release', 'utf8'))[1] : MAC ? 'macOS ' + run('sw_vers', '-productVersion') : os.version();
  console.log(`${path.basename(archive)} on ${system} (${os.arch()})`); fs.mkdirSync(results, { recursive: true });
  const app = unpack(archive); contents(app);
  if (older) await upgrade(unpack(older).exe, app.exe);
  await opened(app);
  await features(app);
  // every analysis, language and kind of file; the workflow compares this result with that of the web page
  const all = spawnSync(process.execPath, [path.join(__dirname, 'parity.js'), 'electron', app.exe, path.join(results, 'reports.json')], { stdio: 'inherit' }); check('every analysis, language and kind of file', all.status === 0);
  console.log(wrong ? wrong + ' checks WRONG' : 'all checks passed'); process.exit(wrong ? 1 : 0);
})().catch((e) => { console.error('FAILED', (e.stderr || e.message).slice(0, 1500)); process.exit(1); });
