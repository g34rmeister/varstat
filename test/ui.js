const { chromium } = require('playwright-core');
const fs = require('fs');
const CHROME = ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => fs.existsSync(p));
(async () => {
  fs.mkdirSync('test/shots', { recursive: true });
  const b = await chromium.launch({ ...(CHROME ? { executablePath: CHROME } : {}), args: ['--headless=new'] });
  const p = await b.newPage({ viewport: { width: 1360, height: 860 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_FILE_NOT_FOUND|ERR_FAILED|ERR_TUNNEL|fonts\.(googleapis|gstatic)/.test(m.text())) errs.push('console: ' + m.text()); });
  await p.goto('file://' + process.cwd() + '/dist/VarStat.html');
  await p.waitForTimeout(800);
  await p.screenshot({ path: 'test/shots/1-start.png' });
  await p.click('.tabs button[data-t=report]').catch(()=>{});
  // ANOVA through UI on the split-plot sample
  await p.evaluate(() => { const e = window.EXAMPLES.find(x => x.file === 'split_plot.csv'); App.setDataset(Data.parseDelimited(e.csv), e.file, { silent: true }); });
  await p.click('#btn-anova');
  await p.waitForSelector('.dialog');
  for (const t of ['Block', 'Tillage', 'error=Block*Tillage', 'Cultivar', 'Tillage*Cultivar']) { await p.fill('.dialog .editor-line input', t); await p.keyboard.press('Enter'); }
  await p.screenshot({ path: 'test/shots/2-anova-model.png' });
  await p.click('.dialog .dlg-foot button.primary'); // next
  await p.waitForTimeout(200);
  // add test on N*P (last card)
  const cards = await p.$$('.dialog .src-card');
  await (await cards[cards.length - 1].$('button')).click();
  await p.waitForTimeout(100);
  await p.screenshot({ path: 'test/shots/3-anova-tests.png' });
  await (await cards[1].$('button')).click(); // N: tukey
  await p.click('.dialog .dlg-foot button.primary'); // next
  await p.waitForTimeout(200);
  await p.screenshot({ path: 'test/shots/4-anova-vars.png' });
  await p.click('.dialog .dlg-foot button.primary'); // run
  await p.waitForTimeout(2500);
  await p.screenshot({ path: 'test/shots/5-report.png', fullPage: false });
  const reportText = await p.evaluate(() => document.querySelector('#report').innerText.slice(0, 1500));
  console.log(reportText);
  const anovaText = await p.evaluate(() => App.entryText(App.S.report[App.S.report.length - 1]));
  // open every dialog; these four need a choice first, so their button must explain that and leave them open
  const NEED_CHOICE = ['descriptive', 'regression', 'selection', 'bootstrap'], problems = [];
  for (const d of ['descriptive', 'shapiro', 'kernel', 'probability', 'estimation', 'hypothesis', 'regression', 'selection', 'bootstrap', 'plans']) {
    await p.evaluate((d) => Dialogs[d](), d); await p.waitForTimeout(250);
    await p.screenshot({ path: `test/shots/d-${d}.png` });
    await p.locator('.dialog .dlg-foot button.primary').last().click({ timeout: 5000 }).catch(() => problems.push(d + ': the button could not be clicked')); await p.waitForTimeout(1500);
    const still = await p.$('.dialog'); if (!!still !== NEED_CHOICE.includes(d)) problems.push(d + (still ? ': stayed open' : ': closed without a choice'));
    if (still) { const t = await p.evaluate(() => document.querySelector('.toast') && document.querySelector('.toast').textContent); console.log('dialog', d, 'stayed open; toast:', t); await p.evaluate(() => document.querySelectorAll('.scrim').forEach(s => s.remove())); }
  }
  console.log('entries', await p.evaluate(() => App.S.report.length));
  // phone width + dark
  await p.emulateMedia({ colorScheme: 'dark' });
  await p.setViewportSize({ width: 400, height: 800 });
  await p.click('.tabs button[data-t=report]');
  await p.screenshot({ path: 'test/shots/6-phone-dark.png' });
  problems.push(...errs); if (!/Tukey test/.test(anovaText) || !/Complex variance/.test(anovaText)) problems.push('the ANOVA report is incomplete');
  console.log('PROBLEMS', problems);
  await b.close();
  if (problems.length) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
