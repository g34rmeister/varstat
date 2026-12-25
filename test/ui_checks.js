/* Behaviour of the interface that has broken before or is easy to break. Exits with an error when a check fails.
   Run: node test/ui_checks.js */
const { chromium } = require('playwright-core');
const fs = require('fs'), path = require('path');
const XLSX = require('xlsx');
const CHROME = ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
const PAGE = 'file://' + path.join(__dirname, '..', 'dist', 'VarStat.html');

let failed = 0;
const ok = (name, pass, seen = '') => { console.log(pass ? 'PASS' : 'FAIL', name, pass ? '' : JSON.stringify(seen)); if (!pass) failed++; };

(async () => {
  const b = await chromium.launch({ ...(CHROME ? { executablePath: CHROME } : {}), args: ['--headless=new'] });
  const errs = [];
  const open = async () => {
    const p = await (await b.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
    p.setDefaultTimeout(15000);
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_FILE_NOT_FOUND|ERR_FAILED|ERR_TUNNEL|fonts\.(googleapis|gstatic)/.test(m.text())) errs.push('console: ' + m.text()); });
    await p.goto(PAGE); await p.waitForFunction(() => window.App && window.Dialogs && window.EXAMPLES);
    return p;
  };
  const next = (p) => p.locator('.dialog .dlg-foot button.primary').click();
  const report = (p) => p.evaluate(() => App.entryText(App.S.report[App.S.report.length - 1]));

  // ---------- the checkbox for the assumptions ----------
  let p = await open();
  await p.evaluate(() => {
    const ds = Data.parseDelimited(window.EXAMPLES.find((x) => x.file === 'rcbd_cultivars.csv').csv);
    ds.columns.find((c) => c.name === 'Yield').values[10] *= 10; App.setDataset(ds, 'typing error', { silent: true });
  });
  const box = p.getByLabel(/Check the assumptions/);
  const lastStep = async () => {
    await p.evaluate(() => Dialogs.anova());
    const box1 = p.locator('.dialog .editor-line input');
    if (!(await p.locator('.dialog .listbox button').count())) for (const t of ['Block', 'Cultivar']) { await box1.fill(t); await box1.press('Enter'); }
    await next(p); await p.waitForSelector('.dialog .src-card'); await next(p); await box.waitFor();
  };
  const run = async () => { const n = await p.evaluate(() => App.S.report.length); await next(p); await p.waitForFunction((n) => App.S.report.length > n, n); return report(p); };
  const stored = () => p.evaluate(() => !!App.S.settings.checkAssumptions);
  await lastStep();
  ok('assumptions: off by default', !(await box.isChecked()));
  await box.click(); await p.keyboard.press('Escape');
  ok('assumptions: cancelling keeps the old choice', !(await stored()));
  await lastStep();
  ok('assumptions: reopened checkbox reflects cancelled choice', !(await box.isChecked()));
  let text = await run();
  ok('assumptions: absent from the report when off', !/Assumptions of the analysis/.test(text));
  await lastStep(); await box.click(); text = await run();
  ok('assumptions: the row with the typing error is named', /Assumptions of the analysis/.test(text) && /row 11 is far from the rest/.test(text), text);
  await p.reload(); await p.waitForFunction(() => window.App);
  ok('assumptions: the choice survives a reload', await stored());
  for (const [l, rx] of [['pt', /a linha 11 está longe/], ['es', /la fila 11 está lejos/], ['tl', /malayo sa iba ang row 11/]]) {
    await p.evaluate(() => { App.S.report = []; }); await p.selectOption('#lang', 'en'); await p.evaluate(() => { App.S.lastAnova = null; });
    await lastStep(); await run(); await p.selectOption('#lang', l);
    text = await report(p); ok(`assumptions: the report follows a change to ${l}`, rx.test(text), text);
  }
  await p.context().close();

  // ---------- Dunnett's test in the ANOVA dialog ----------
  p = await open();
  await p.evaluate(() => App.setDataset(Data.parseDelimited(window.EXAMPLES.find((x) => x.file === 'factorial_blocks.csv').csv), 'factorial', { silent: true }));
  await p.evaluate(() => Dialogs.anova());
  for (const t of ['Block', 'Irrigation', 'Variety', 'Irrigation*Variety']) { const line = p.locator('.dialog .editor-line input'); await line.fill(t); await line.press('Enter'); }
  await next(p);
  const card = (i) => p.locator('.dialog .src-card').nth(i), control = (i) => card(i).getByLabel('Control treatment');
  for (const i of [2, 3]) { await card(i).getByRole('button', { name: '+ Add test' }).click(); await card(i).getByLabel('Test', { exact: true }).selectOption('dunnett'); }
  await control(2).selectOption('V2');
  const levels = async () => (await control(3).locator('option').allTextContents()).join();
  const before = await levels(); await card(3).getByLabel(/Compare levels of/).selectOption('Variety');
  ok('Dunnett: the controls offered are the levels being compared', before === 'High,Low,Medium' && await levels() === 'V1,V2,V3,V4', [before, await levels()]);
  await control(3).selectOption('V3'); await next(p); text = await run();
  ok('Dunnett: the report uses the chosen controls', (text.match(/^\s*Control: V2$/gm) || []).length === 1 && (text.match(/^\s*Control: V3$/gm) || []).length === 3, text);
  await p.evaluate(() => Dialogs.anova()); await next(p);
  ok('Dunnett: the control is kept for the next analysis', await control(2).inputValue() === 'V2' && await control(3).inputValue() === 'V3');
  await p.keyboard.press('Escape'); await p.selectOption('#lang', 'pt'); text = await report(p);
  ok('Dunnett: the report follows a change of language', /Teste de Dunnett/.test(text) && /LI do IC 95%/.test(text), text);
  await p.evaluate(() => Dialogs.dunnett());
  ok('Dunnett: the stand-alone dialog says that it ignores blocks', /ignora blocos/.test(await p.locator('.dialog').innerText()));
  await p.context().close();

  // ---------- merged cells of a workbook ----------
  p = await open();
  const ws = XLSX.utils.aoa_to_sheet([['Trt', 'Yield'], ['A', 10], [null, null], ['A', 12], ['B', 15], [null, 17], ['B', 16]]);
  ws['!merges'] = ['A2:A3', 'B2:B3', 'A5:A6'].map((r) => XLSX.utils.decode_range(r));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'S');
  await p.evaluate((bytes) => App.openFile(new File([new Uint8Array(bytes)], 'merged.xlsx')), [...XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' })]);
  const values = () => p.evaluate(() => App.S.ds.columns.map((c) => c.values));
  const warned = () => p.evaluate(() => Anova.analyze(App.snapshot(), Anova.parseModel(['Trt'], ['Trt', 'Yield']), 'Yield', 'none', {}, {}).blocks.some((x) => x.type === 'warning' && /^1 of the 6 values of Yield were copied/.test(x.text)));
  ok('merged cells: filled down', JSON.stringify(await values()) === '[["A","A","A","B","B","B"],[10,10,12,15,17,16]]', await values());
  ok('merged cells: copies in the response are reported', await warned());
  await p.reload(); await p.waitForFunction(() => window.App);
  ok('merged cells: still reported after a reload', await warned());
  const cell = p.locator('#grid input[data-r="1"][data-c="1"]'); await cell.fill(''); await cell.press('Enter');
  ok('merged cells: a cleared copy no longer counts', !(await warned()) && (await values())[1][1] === null, await values());

  // ---------- typed numbers ----------
  await p.selectOption('#lang', 'pt');
  await p.evaluate(() => App.setDataset({ columns: [{ name: 'A', type: 'numeric', values: [1, 2] }] }, 't', { silent: true }));
  for (const [typed, want] of [['0.125', 0.125], ['0,125', 0.125], ['1.234', 1.234], ['1,5', 1.5], ['1,500', 1.5], ['1.234,5', 1234.5], ['abc', 1234.5]]) {
    const c = p.locator('#grid input[data-r="0"][data-c="0"]'); await c.fill(typed); await c.press('Enter');
    const v = await p.evaluate(() => App.S.ds.columns[0].values[0]); ok(`typing ${typed} in Portuguese gives ${want}`, v === want, v);
  }
  await p.selectOption('#lang', 'en');
  for (const [typed, want] of [['0.125', 0.125], ['0,125', 0.125], ['1.234', 1.234], ['1,5', 1.5], ['1,500', 1500]]) {
    const c = p.locator('#grid input[data-r="0"][data-c="0"]'); await c.fill(typed); await c.press('Enter');
    const v = await p.evaluate(() => App.S.ds.columns[0].values[0]); ok(`typing ${typed} in English gives ${want}`, v === want, v);
  }
  // ---------- data-edit undo / redo ----------
  await p.evaluate(() => App.setDataset({ columns: [{ name: 'A', type: 'numeric', values: [10, 20] }] }, 'undo-test', { silent: true }));
  ok('undo: empty after opening dataset', await p.evaluate(() => !App.canUndo() && !App.canRedo()));
  const uc = p.locator('#grid input[data-r="0"][data-c="0"]'); await uc.fill('99'); await uc.press('Enter');
  ok('undo: cell edit can be undone and redone', await p.evaluate(() => {
    const a = App.S.ds.columns[0].values[0];
    App.undoData(); const b = App.S.ds.columns[0].values[0];
    App.redoData(); const c = App.S.ds.columns[0].values[0];
    return a === 99 && b === 10 && c === 99;
  }));
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });
  await p.keyboard.press('Control+z');
  ok('undo: Ctrl+Z reverts last edit outside input', await p.evaluate(() => App.S.ds.columns[0].values[0] === 10));
  await p.keyboard.press('Control+Shift+Z');
  ok('undo: Ctrl+Shift+Z reapplies edit', await p.evaluate(() => App.S.ds.columns[0].values[0] === 99));
  ok('no errors on the page', !errs.length, errs);
  await b.close();
  if (failed) { console.log(failed + ' failed'); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
