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
  // Ctrl+Z right after pressing Enter (focus moved to next unmodified grid input) + Ctrl+Y redo
  const uc2 = p.locator('#grid input[data-r="0"][data-c="0"]');
  await uc2.fill('123'); await uc2.press('Enter');
  const nextFocused = await p.evaluate(() => {
    const a = document.activeElement;
    return a && a.tagName === 'INPUT' && a.dataset.r === '1' && a.dataset.c === '0';
  });
  ok('undo: Enter moves focus to next grid cell', nextFocused);
  await p.keyboard.press('Control+z');
  ok('undo: Ctrl+Z after Enter reverts edit while in unmodified grid input', await p.evaluate(() => App.S.ds.columns[0].values[0] === 99));
  await p.keyboard.press('Control+y');
  ok('undo: Ctrl+Y reapplies edit', await p.evaluate(() => App.S.ds.columns[0].values[0] === 123));
  // Undo while actively typing a modified value in a grid cell must NOT trigger data undo
  const uc3 = p.locator('#grid input[data-r="0"][data-c="0"]');
  await uc3.click(); await uc3.fill('456');
  await p.keyboard.press('Control+z');
  ok('undo: typing in modified grid cell is left to native input undo', await p.evaluate(() => App.S.ds.columns[0].values[0] === 123));
  await p.evaluate(() => { document.activeElement && document.activeElement.blur(); });

  // ---------- menu shortcut hints & disabled state ----------
  await p.evaluate(() => App.setDataset({ columns: [{ name: 'A', type: 'numeric', values: [1, 2] }, { name: 'B', type: 'numeric', values: [3, 4] }] }, 'menu-test', { silent: true }));
  const menuState0 = await p.evaluate(() => {
    const items = [...document.querySelectorAll('#menubar .dropdown button[role="menuitem"]')];
    const find = (re) => items.find((b) => re.test(b.textContent));
    const u = find(/Undo data edit/), r = find(/Redo data edit/);
    return { uHint: u && u.querySelector('small') && u.querySelector('small').textContent, rHint: r && r.querySelector('small') && r.querySelector('small').textContent, uDis: u && u.disabled, rDis: r && r.disabled };
  });
  ok('menu: Undo/Redo show shortcut hints and disable when empty', menuState0.uHint === 'Ctrl+Z' && menuState0.rHint === 'Ctrl+Shift+Z' && menuState0.uDis && menuState0.rDis, menuState0);
  const mc = p.locator('#grid input[data-r="0"][data-c="0"]'); await mc.fill('7'); await mc.press('Enter');
  const menuState1 = await p.evaluate(() => {
    const items = [...document.querySelectorAll('#menubar .dropdown button[role="menuitem"]')];
    const u = items.find((b) => /Undo data edit/.test(b.textContent));
    const r = items.find((b) => /Redo data edit/.test(b.textContent));
    return { uDis: u && u.disabled, rDis: r && r.disabled };
  });
  ok('menu: Undo enables after edit while Redo stays disabled', !menuState1.uDis && menuState1.rDis, menuState1);

  // ---------- toastUndo guard ----------
  await p.evaluate(() => App.setDataset({ columns: [{ name: 'Keep', type: 'numeric', values: [10, 20] }, { name: 'Drop', type: 'numeric', values: [30, 40] }] }, 'guard-test', { silent: true }));
  await p.locator('#grid .colh').nth(1).click();
  await p.locator('.dialog .dlg-foot button', { hasText: 'Delete variable' }).click();
  const tc = p.locator('#grid input[data-r="0"][data-c="0"]'); await tc.fill('88'); await tc.press('Enter');
  const toastGuard = await p.evaluate(() => {
    const btn = document.querySelector('.toast button');
    const dis = btn ? btn.disabled : null;
    if (btn) btn.click();
    return { dis, cols: App.colNames(), v0: App.S.ds.columns[0].values[0] };
  });
  ok('toastUndo: stale delete-toast Undo is disabled and cannot undo later edit', toastGuard.dis === true && toastGuard.cols.length === 1 && toastGuard.v0 === 88, toastGuard);

  // ---------- chart layout: long labels & legend headroom & non-finite errorbars ----------
  const chartChecks = await p.evaluate(() => {
    const labels = [
      'High Nitrogen Fertilizer (200 kg/ha)',
      'Low Nitrogen Fertilizer (50 kg/ha)',
      'Medium Nitrogen Fertilizer (100 kg/ha)',
      'Organic Compost Amendment',
      'Untreated Control (Baseline)',
    ];
    const csv = 'Treatment,GrainYield\n' + labels.flatMap((l, i) => [0, 1, 2].map((k) => `"${l}",${(6 - i * 0.6 + k * 0.2).toFixed(2)}`)).join('\n');
    const ds = Data.parseDelimited(csv);
    App.setDataset(ds, 'long_labels.csv', { silent: true });
    App.addEntry('Dunnett long', Extra.dunnettReport(App.snapshot(), 'Treatment', ['GrainYield'], 'Untreated Control (Baseline)', 0.05));
    const longSvg = document.querySelector('#report section.entry:last-child svg');
    const svgBox = longSvg.getBoundingClientRect();
    const xTicks = [...longSvg.querySelectorAll('text.c-tick')].filter((t) => t.getAttribute('text-anchor') !== 'end' || t.getAttribute('transform'));
    const yTicks = [...longSvg.querySelectorAll('text.c-tick')].filter((t) => t.getAttribute('text-anchor') === 'end' && !t.getAttribute('transform'));
    const polyOf = (el) => {
      const bb = el.getBBox();
      const m = el.getScreenCTM();
      const pt = (x, y) => { const p = longSvg.createSVGPoint(); p.x = x; p.y = y; const q = p.matrixTransform(m); return [q.x, q.y]; };
      return [pt(bb.x, bb.y), pt(bb.x + bb.width, bb.y), pt(bb.x + bb.width, bb.y + bb.height), pt(bb.x, bb.y + bb.height)];
    };
    const polysOverlap = (p1, p2) => {
      const axes = [];
      for (const poly of [p1, p2]) for (let i = 0; i < 2; i++) {
        const dx = poly[i + 1][0] - poly[i][0], dy = poly[i + 1][1] - poly[i][1];
        const len = Math.hypot(dx, dy) || 1;
        axes.push([-dy / len, dx / len]);
      }
      for (const [ax, ay] of axes) {
        const proj = (poly) => poly.map(([x, y]) => x * ax + y * ay);
        const a = proj(p1), b = proj(p2);
        if (Math.max(...a) <= Math.min(...b) + 1 || Math.max(...b) <= Math.min(...a) + 1) return false;
      }
      return true;
    };
    const tickBoxes = xTicks.map((t) => ({
      txt: [...t.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(''),
      hasTitle: !!t.querySelector('title'),
      box: t.getBoundingClientRect(),
      poly: polyOf(t),
    }));
    const yPolys = yTicks.map(polyOf);
    const clipped = tickBoxes.filter((x) => x.box.left < svgBox.left - 1 || x.box.right > svgBox.right + 1 || x.box.bottom > svgBox.bottom + 1);
    let overlaps = 0;
    for (let i = 0; i < tickBoxes.length; i++) {
      for (let j = i + 1; j < tickBoxes.length; j++) if (polysOverlap(tickBoxes[i].poly, tickBoxes[j].poly)) overlaps++;
      for (const yp of yPolys) if (polysOverlap(tickBoxes[i].poly, yp)) overlaps++;
    }
    const ds2 = Data.parseDelimited('Trt,Y\nA,1\nA,2\nA,1.5\nB,2\nB,3\nB,2.5\nC,3\nC,4\nC,3.5\nD,9\nD,10\nD,9.5');
    App.setDataset(ds2, 'legend_overlap.csv', { silent: true });
    App.addEntry('Means legend', Extra.meansChartReport(App.snapshot(), 'Trt', ['Y'], 'ci', 0.05));
    const legSvg = document.querySelector('#report section.entry:last-child svg');
    const legBox = legSvg.querySelector('g.c-legend').getBoundingClientRect();
    const errLines = [...legSvg.querySelectorAll('g[clip-path] line')];
    const minErrTop = Math.min(...errLines.map((l) => l.getBoundingClientRect().top));
    // non-finite errorbar skipping
    const nfHtml = Charts.render({ title: 'NF', xDomain: [0.4, 2.6], xLabels: [[1, 'One'], [2, 'Two']], layers: [{ type: 'errorbars', x: [1, 2], lo: [NaN, null], hi: [NaN, undefined] }, { type: 'points', x: [1, 2], y: [5, 7] }] });
    const nfWrap = document.createElement('div'); nfWrap.innerHTML = nfHtml;
    const nfErrLines = nfWrap.querySelectorAll('g[clip-path] line').length;
    return { clipped: clipped.length, overlaps, hasTitles: tickBoxes.every((x) => x.hasTitle || x.txt.length <= 22), legClear: legBox.bottom <= minErrTop + 0.5, legBottom: legBox.bottom, minErrTop, nfErrLines, nfHasNaN: /NaN/.test(nfHtml) };
  });
  ok('charts: long x-axis labels do not clip or overlap', chartChecks.clipped === 0 && chartChecks.overlaps === 0 && chartChecks.hasTitles, chartChecks);
  ok('charts: legend sits above top error bar', chartChecks.legClear, chartChecks);
  ok('charts: non-finite errorbar bounds are skipped', chartChecks.nfErrLines === 0 && !chartChecks.nfHasNaN, chartChecks);

  // ---------- .sig p-value highlighting ----------
  const sigChecks = await p.evaluate(() => {
    const rcbd = Data.parseDelimited(window.EXAMPLES.find((x) => x.file === 'rcbd_cultivars.csv').csv);
    App.setDataset(rcbd, 'rcbd_cultivars.csv', { silent: true });
    App.addEntry('KW test', Extra.kruskalReport(App.snapshot(), 'Cultivar', ['Yield'], 0.05));
    const dunnTbl = [...document.querySelectorAll('#report section.entry:last-child table.res')].pop();
    const dunnRows = [...dunnTbl.querySelectorAll('tbody tr')];
    const badUnadjSig = dunnRows.filter((tr) => tr.children[3].classList.contains('sig')).length;
    const adjSigOk = dunnRows.every((tr) => tr.children[4].classList.contains('sig') === (tr.children[5].textContent === 'yes'));
    // custom alpha = 0.01 table without Significant column
    App.addEntry('Alpha test', [{ type: 'table', alpha: 0.01, columns: ['Test', 'Pr > F'], kinds: ['text', 'p'], rows: [['A', 0.03], ['B', 0.005]] }]);
    const aRows = [...document.querySelectorAll('#report section.entry:last-child table.res tbody tr')];
    const alphaOk = !aRows[0].children[1].classList.contains('sig') && aRows[1].children[1].classList.contains('sig');
    return { badUnadjSig, adjSigOk, alphaOk };
  });
  ok('sig: unadjusted p-value not highlighted when Adjusted p present', sigChecks.badUnadjSig === 0 && sigChecks.adjSigOk, sigChecks);
  ok('sig: table alpha property controls highlighting', sigChecks.alphaOk, sigChecks);

  // ---------- Groups header alignment & a11y & PT menu wrapping ----------
  const a11yChecks = await p.evaluate(() => {
    const menubarRole = document.querySelector('#menubar').getAttribute('role');
    App.showError(new Error('test error'));
    const toastRole = document.querySelector('.toast').getAttribute('role');
    // groups header alignment
    App.addEntry('Groups test', [{ type: 'table', columns: ['Level', 'Mean', 'Groups'], kinds: ['text', 'num', 'text'], groupsCol: 2, rows: [['A', 1, 'a']] }]);
    const gth = document.querySelector('#report section.entry:last-child table.res th.grp');
    const gtd = document.querySelector('#report section.entry:last-child table.res td.grp');
    const grpAligned = !!(gth && gtd && getComputedStyle(gth).textAlign === 'left' && getComputedStyle(gtd).textAlign === 'left');
    // listbox aria-labelledby
    Dialogs.dunnett();
    const lb = document.querySelector('.dialog .listbox');
    const lblId = lb && lb.getAttribute('aria-labelledby');
    const lblEl = lblId && document.getElementById(lblId);
    const lbLabelled = !!(lblEl && lblEl.textContent.trim().length > 0);
    document.querySelectorAll('.scrim').forEach((s) => s.remove());
    // colh keyboard attrs
    const colh = document.querySelector('#grid .colh');
    const colhA11y = colh.getAttribute('role') === 'button' && colh.getAttribute('tabindex') === '0';
    return { menubarRole, toastRole, grpAligned, lbLabelled, colhA11y };
  });
  ok('a11y: menubar role, alert toast, groups align, listbox aria-labelledby, colh role/tabindex',
    a11yChecks.menubarRole === 'menubar' && a11yChecks.toastRole === 'alert' && a11yChecks.grpAligned && a11yChecks.lbLabelled && a11yChecks.colhA11y, a11yChecks);
  await p.locator('#grid .colh').first().focus();
  await p.keyboard.press('Enter');
  ok('a11y: Enter on .colh opens variable dialog', await p.locator('.dialog').isVisible());
  await p.keyboard.press('Escape');
  // Portuguese Analysis menu dropdown items must not wrap
  await p.selectOption('#lang', 'pt');
  await p.locator('#menubar .menu').nth(1).locator('> button').click();
  const ptWrap = await p.evaluate(() => {
    const btns = [...document.querySelectorAll('#menubar .menu.open .dropdown button')];
    const wrapped = [];
    for (const b of btns) for (const el of b.querySelectorAll('span, small')) {
      const range = document.createRange(); range.selectNodeContents(el);
      if (range.getClientRects().length > 1) wrapped.push(el.textContent);
    }
    return wrapped;
  });
  ok('menu: Portuguese Analysis dropdown items stay single-line', ptWrap.length === 0, ptWrap);

  // ---------- data-i18n-aria updates on language switch ----------
  const ariaLangs = {};
  for (const lang of ['pt', 'es', 'tl', 'en']) {
    await p.selectOption('#lang', lang);
    ariaLangs[lang] = await p.evaluate(() => ({
      menu: document.querySelector('#menubar').getAttribute('aria-label'),
      lang: document.querySelector('#lang').getAttribute('aria-label'),
      views: document.querySelector('.tabs').getAttribute('aria-label'),
      data: document.querySelector('.data-pane').getAttribute('aria-label'),
      report: document.querySelector('.report-pane').getAttribute('aria-label'),
    }));
  }
  ok('a11y: data-i18n-aria updates on language switch',
    ariaLangs.pt.menu === 'Menu principal' && ariaLangs.pt.lang === 'Idioma' && ariaLangs.pt.views === 'Exibições' && ariaLangs.pt.data === 'Dados' && ariaLangs.pt.report === 'Relatório' &&
    ariaLangs.es.menu === 'Menú principal' && ariaLangs.es.lang === 'Idioma' && ariaLangs.tl.menu === 'Pangunahing menu' && ariaLangs.tl.lang === 'Wika' && ariaLangs.en.menu === 'Main menu' && ariaLangs.en.lang === 'Language', ariaLangs);

  // ---------- nonparam defBlk prefers second text col + trt === blk throws role=alert ----------
  const npCheck = await p.evaluate(() => {
    App.setDataset({ columns: [
      { name: 'Trt', type: 'text', values: ['A', 'A', 'B', 'B'] },
      { name: 'Y', type: 'numeric', values: [1, 2, 3, 4] },
      { name: 'Blk', type: 'text', values: ['B1', 'B2', 'B1', 'B2'] },
    ] }, 'np_test.csv', { silent: true });
    Dialogs.nonparam();
    const selects = [...document.querySelectorAll('.dialog select')];
    const defaults = [selects[0].value, selects[1].value];
    document.querySelectorAll('.dialog input[type="radio"]')[1].click(); // friedman
    selects[1].value = selects[0].value;
    [...document.querySelectorAll('.dialog button')].find((b) => b.textContent === 'Analyse').click();
    const toast = document.querySelector('.toast');
    const role = toast && toast.getAttribute('role');
    const msg = toast && toast.textContent;
    document.querySelectorAll('.scrim').forEach((s) => s.remove());
    return { defaults, role, msg };
  });
  ok('nonparam: defaults Block to second text col and alerts on trt === blk',
    npCheck.defaults[0] === 'Trt' && npCheck.defaults[1] === 'Blk' && npCheck.role === 'alert' && /different/.test(npCheck.msg), npCheck);

  // ---------- meansChart skips hidden alpha validation when bar !== ci ----------
  const mcCheck = await p.evaluate(async () => {
    const before = document.querySelectorAll('#report section.entry').length;
    Dialogs.meansChart();
    const alphaInp = document.querySelector('.dialog input[inputmode="decimal"]');
    alphaInp.value = 'abc';
    document.querySelector('.dialog .listbox [role="option"]').click();
    [...document.querySelectorAll('.dialog button')].find((b) => b.textContent === 'Add to report').click();
    await new Promise((r) => setTimeout(r, 150));
    const after = document.querySelectorAll('#report section.entry').length;
    const stillOpen = !!document.querySelector('.dialog');
    return { added: after - before, stillOpen };
  });
  ok('meansChart: skips hidden alpha validation for ±SE', mcCheck.added === 1 && !mcCheck.stillOpen, mcCheck);

  // ---------- report-clear toastUndo disabled after addEntry ----------
  const clrUndo = await p.evaluate(() => {
    // Open Report menu and click Clear report
    [...document.querySelectorAll('#menubar .menu')][2].querySelector(':scope > button').click();
    const clrBtn = [...document.querySelectorAll('#menubar .menu.open .dropdown button')].find((b) => /Clear report/.test(b.textContent));
    clrBtn.click();
    const undoBtn = document.querySelector('.toast button');
    const enabledBefore = !!(undoBtn && !undoBtn.disabled);
    App.addEntry('New entry', [{ type: 'note', text: 'x' }]);
    const disabledAfter = !!(undoBtn && undoBtn.disabled && undoBtn.getAttribute('aria-disabled') === 'true');
    const countBefore = App.S.report.length;
    if (undoBtn) undoBtn.click();
    const countAfter = App.S.report.length;
    return { enabledBefore, disabledAfter, countBefore, countAfter };
  });
  ok('toastUndo: report-clear Undo disables after addEntry', clrUndo.enabledBefore && clrUndo.disabledAfter && clrUndo.countBefore === 1 && clrUndo.countAfter === 1, clrUndo);

  // ---------- wide Y-tick labels expand left margin ----------
  const wideY = await p.evaluate(() => {
    const svg = Charts.render({
      title: 'Wide Y', yLabel: 'Response',
      xLabels: [[1, 'A'], [2, 'B']],
      layers: [{ type: 'points', x: [1, 2], y: [1000000, 5000000] }],
    });
    const host = document.createElement('div');
    host.innerHTML = svg;
    const svgEl = host.firstChild;
    document.body.append(svgEl);
    const axis = [...svgEl.querySelectorAll('line')].find((l) => l.getAttribute('x1') === l.getAttribute('x2') && l.getAttribute('stroke') === 'var(--ink)');
    const axisX = parseFloat(axis.getAttribute('x1'));
    const yTicks = [...svgEl.querySelectorAll('text.c-tick')].filter((t) => t.getAttribute('text-anchor') === 'end');
    const leftMost = Math.min(...yTicks.map((t) => t.getBBox().x));
    const yLab = [...svgEl.querySelectorAll('text.c-label')].find((t) => t.textContent === 'Response');
    const yLabRight = yLab.getBoundingClientRect().right - svgEl.getBoundingClientRect().left;
    const tickLeft = Math.min(...yTicks.map((t) => t.getBoundingClientRect().left - svgEl.getBoundingClientRect().left));
    svgEl.remove();
    return { axisX, leftMost, tickLeft, yLabRight };
  });
  ok('charts: wide Y-tick labels expand m.l without clipping or hitting yLabel',
    wideY.axisX > 64 && wideY.leftMost >= 0 && wideY.tickLeft > wideY.yLabRight + 2, wideY);

  ok('no errors on the page', !errs.length, errs);
  await b.close();
  if (failed) { console.log(failed + ' failed'); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
