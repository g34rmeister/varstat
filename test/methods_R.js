/* Checks VarStat against R where examples_R.js and adjusted_R.js do not look: regression with all its diagnostics, polynomials
   on the levels of a factor, tests for one and two samples, rank tests, correlation, Dunnett's test and the distributions.
   node test/methods_R.js   (needs Rscript with jsonlite and multcomp; the R code is in methods.R) */
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
globalThis.I18N = require('../src/i18n.js');
const D = require('../src/dist.js'), L = require('../src/linalg.js'), A = require('../src/anova.js'), S = require('../src/desc.js');
const G = require('../src/regress.js'), X = require('../src/extra.js'), I = require('../src/inference.js');

// simulated data, the same in every run
const u = L.rng(20261224), z = () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
const times = (n, f) => Array.from({ length: n }, (_, i) => f(i)), round = (v, d = 2) => Number(v.toFixed(d)), column = (name, values) => ({ name, type: 'numeric', values });
const cases = [], add = (kind, tag, data, ours) => cases.push({ kind, tag, data, ours });
const get = (rows, key) => rows.map((r) => r[key]), used = (rows, key) => rows.map((r) => (r.df ? r[key] : null));

// ---------------- regression ----------------
function regression(tag, columns, terms) {
  const r = G.regression({ columns: Object.entries(columns).map(([k, v]) => column(k, v)) }, terms, 'y', { type1: true, type2: true, partialR2: true, diagnostics: true });
  const c = r.coefs, [model, error, total] = r.anova, row = (key) => get(r.diag, key), dropped = c.map((q) => !!q.aliased);
  // VarStat leaves out a term when less than 1e-8 of its length is new after the terms before it. R's own limit is 1e-7, and it
  // estimates that length less exactly. So R uses its own limit where VarStat leaves a term out, and a low one where it keeps all.
  add('regression', tag, { columns, formula: 'y ~ ' + terms.map((t) => (/[\^*]/.test(t) ? `I(${t})` : t)).join(' + '), tolerance: dropped.includes(true) ? 1e-7 : 1e-10 }, {
    dropped, estimate: c.map((q) => (q.aliased ? null : q.estimate)), se: get(c, 'se'), t: get(c, 't'), p: get(c, 'p'), low: get(c, 'low'), high: get(c, 'high'),
    'SS total': total.ss, 'SS error': error.ss, F: model.F, 'p of F': model.p, R2: r.r2, 'adjusted R2': r.r2adj, 'root MSE': r.rootMSE,
    'SS type I': get(r.type1, 'ss'), 'p type I': used(r.type1, 'p'), 'SS type II': used(r.type2, 'ss'), 'p type II': used(r.type2, 'p'),
    fitted: row('yhat'), 'SE of fitted': row('seFit'), 'band low': row('low'), 'band high': row('high'), residual: row('resid'), 'standardized residual': row('stud'), 'deleted residual': row('rstud'),
    leverage: row('h'), Cook: row('cook'), DFFITS: row('dffits'), COVRATIO: row('covratio'),
  });
}
times(40, () => {
  const n = 10 + Math.floor(u() * 40), x1 = times(n, () => round(10 + 4 * z())), x2 = times(n, () => round(100 * u())), x3 = x1.map((v) => round(0.5 * v + z()));
  const y = x1.map((v, i) => round(5 + 1.3 * v - 0.04 * x2[i] + 2 * z(), 3));
  regression('three predictors', { x1, x2, x3, y }, ['x1', 'x2', 'x3']);
  regression('a square and a product', { x1, x2, x3, y }, ['x1', 'x1^2', 'x2', 'x1*x2']);
  regression('nearly the same predictor', { x1, x4: x1.map((v) => round(v + 1e-4 * z(), 7)), x2, y }, ['x1', 'x4', 'x2']);
  regression('the same predictor in other units', { x1, x5: x1.map((v) => round(3 + 2 * v)), x2, y }, ['x1', 'x5', 'x2']);
});

// large numbers close together make the powers of X nearly the same column
const LEVELS = {
  'years 2021-2025': times(5, (i) => 2021 + i), 'years 2015-2026': times(12, (i) => 2015 + i), 'years 1990-2020': times(31, (i) => 1990 + i), 'altitude 1500-1600': [1500, 1520, 1540, 1560, 1580, 1600],
  'plants per hectare': [40000, 50000, 60000, 70000, 80000], 'temperature in kelvin': [295, 297.5, 300, 302.5, 305], 'pressure 990-1030': [990, 1000, 1010, 1020, 1030], 'density 1.0-1.2': [1, 1.05, 1.1, 1.15, 1.2], 'doses 0-200': [0, 50, 100, 150, 200],
};
for (const [tag, levels] of Object.entries(LEVELS)) {
  const low = levels[0], width = levels[levels.length - 1] - low, part = (v) => (v - low) / width;
  times(4, () => {
    const x = [...levels, ...levels, ...levels], y = x.map((v) => round(4 + 6 * part(v) - 4 * part(v) ** 2 + 0.3 * z(), 3));
    regression('X², ' + tag, { x, y }, ['x', 'x^2']); regression('X³, ' + tag, { x, y }, ['x', 'x^2', 'x^3']);
  });
  if (levels.length <= 12) times(4, (i) => {
    const B = [], x = [], y = []; for (let b = 1; b <= 3 + i; b++) { const block = z(); for (const v of levels) { B.push(b); x.push(v); y.push(round(50 + block + 8 * part(v) - 5 * part(v) ** 2 + 0.7 * z(), 3)); } }
    const fit = A.fitModel({ columns: [column('B', B), column('x', x), column('y', y)] }, A.parseModel(['B', 'x'], ['B', 'x', 'y']), 'y');
    const means = A.cellStats(fit, ['x']).map((c) => ({ x: c.levels[0], label: String(c.levels[0]), mean: c.mean, n: c.n })), r = A.regressionOnLevels(means, [1, 2], { mse: fit.residual.ms, df: fit.residual.df }), rows = r.table.slice(0, 3);
    add('polynomials', tag, { B, x, y }, { SS: get(rows, 'ss'), F: get(rows, 'F'), p: get(rows, 'p'), 'error MS': fit.residual.ms, 'treatment SS': fit.rows[1].ss, 'block SS': fit.rows[0].ss, equation: r.models[1].b });
  });
}

// ---------------- tests ----------------
times(60, (i) => {
  const n = [3, 4, 5, 8, 11, 12, 20, 45, 100, 400][i % 10], x = times(n, () => (i % 3 ? round(12 + 3 * z(), 4) : round(10 + Math.exp(z()), 4))), mu = 11.5;
  const w = S.shapiroWilk(x), t = S.tTestOne(x, mu), v = S.wilcoxonSignedRank(x, mu), a = S.summary(x);
  add('one sample', 'n = ' + n, { x, mu }, { 'Shapiro-Wilk W': w.W, 'p Shapiro-Wilk': w.p, t: t.t, 'p t': t.p, 'Wilcoxon V': v.V, 'p Wilcoxon': v.p, 'p sign test': S.signTest(x, mu).p, mean: a.mean, variance: a.variance, low: a.ciLow, high: a.ciHigh });

  const y = times(4 + Math.floor(u() * 30), () => round(12.5 + 4 * z(), 4)), b = S.summary(y), d = I.testDiffMeans({ m1: a.mean, s1: a.sd, n1: n, m2: b.mean, s2: b.sd, n2: y.length });
  add('two samples', `n = ${n}, ${y.length}`, { x, y }, { t: d.pooled.t, p: d.pooled.p, 'Welch t': d.welch.t, 'Welch DF': d.welch.df, 'p Welch': d.welch.p, 'F of variances': a.variance / b.variance, 'p of variances': d.varianceTest.p });

  // every second data set below is rounded to whole numbers, so that it has ties
  const digits = i % 2 ? 3 : 0;
  if (n > 3) { const q = x.map((v0) => round(0.4 * v0 + 2 * z(), digits)), r = (method) => X.correlation([column('x', x), column('y', q)], method).pairs[0]; add('correlation', 'n = ' + n, { x, y: q }, { Pearson: r('pearson').r, p: r('pearson').p, Spearman: r('spearman').r }); }
  const k = 3 + (i % 4), groups = times(k, (j) => ({ label: 'g' + j, values: times(3 + Math.floor(u() * 8), () => round(10 + 0.8 * j + 2 * z(), digits)) })), long = { group: groups.flatMap((g) => g.values.map(() => g.label)), y: groups.flatMap((g) => g.values) };
  const kw = X.kruskalWallis(groups); add('Kruskal-Wallis', k + ' groups', long, { H: kw.H, p: kw.p });
  const table = times(4 + (i % 6), () => times(k, (j) => round(10 + 0.7 * j + 2 * z(), digits))), fr = X.friedman(times(k, (j) => 't' + j), table); add('Friedman', `${table.length} blocks, ${k} treatments`, { table }, { chi2: fr.chi2, p: fr.p });
  if (i < 25) add('Dunnett', k + ' groups', long, { p: get(X.dunnett(groups, 'g0').comparisons, 'pAdj') });
});

// ---------------- distributions: lower tail for quantiles, binomial, Poisson and noncentral ones, upper tail for the others ----------------
const args = {}, ours = {}, of = (name, a, value) => { (args[name] = args[name] || []).push(a); (ours[name] = ours[name] || []).push(value); };
for (const df of [1, 2, 5, 12.5, 40, 500]) {
  for (const t of [-8, -2.1, -0.3, 0.9, 3, 25]) { of('pt', [t, df], D.pt(t, df)); of('noncentral pt', [t, df, 1.7], D.ptNC(t, df, 1.7)); }
  for (const p of [1e-6, 0.025, 0.4, 0.95, 0.9999]) { of('qt', [p, df], D.qt(p, df)); of('qchisq', [p, df], D.qchisq(p, df)); for (const d2 of [3, 30]) of('qf', [p, df, d2], D.qf(p, df, d2)); }
  for (const x of [0.02, 1, 7, 30, 120]) { of('pchisq', [x, df], D.pchisq(x, df, true)); of('noncentral pchisq', [x, df, 6], D.pchisqNC(x, df, 6)); for (const d2 of [2, 9, 200]) of('pf', [x, df, d2], D.pf(x, df, d2, true)); }
}
for (const [n, p] of [[10, 0.3], [200, 0.04], [5000, 0.5]]) for (const y of [0, 2, 9, 60]) of('pbinom', [y, n, p], D.pbinom(y, n, p));
for (const mean of [0.3, 8, 150]) for (const y of [0, 4, 20, 170]) of('ppois', [y, mean], D.ppois(y, mean));
// R is not exact for fewer error DF than these; unit.js has exact values for 2 and 3
for (const k of [2, 3, 5, 10, 30]) for (const df of [8, 20, 120]) { for (const q of [1, 3.5, 6]) of('ptukey', [q, k, df], D.ptukey(q, k, df, true)); for (const p of [0.9, 0.95, 0.99]) of('qtukey', [p, k, df], D.qtukey(p, k, df)); }
add('distributions', '', args, ours);

// ---------------- the same in R ----------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'varstat-R-')), ask = path.join(dir, 'cases.json'), answer = path.join(dir, 'answers.json');
fs.writeFileSync(ask, JSON.stringify(cases.map(({ kind, data }) => ({ kind, data }))));
execFileSync('Rscript', ['--vanilla', path.join(__dirname, 'methods.R'), ask, answer], { stdio: ['ignore', 'inherit', 'inherit'] });
const R = JSON.parse(fs.readFileSync(answer, 'utf8')); fs.rmSync(dir, { recursive: true });

// ---------------- compare ----------------
// The relative difference that is allowed, and an absolute one where one of the two programs is known to be less exact
const RELATIVE = { 'Dunnett p': 2e-3, 'distributions qtukey': 1e-5 }; // R simulates the first and stops its search early for the second
const ABSOLUTE = { 'Dunnett p': 1e-5, 'distributions noncentral pt': 1e-12, 'distributions qf': 1e-14, 'distributions qchisq': 1e-14 }; // R simulates, R stops its series there, VarStat stops its search there (twice)
const none = (v) => v === null || v === undefined || Number.isNaN(v), rows = {}; let fails = 0;
cases.forEach(({ kind, tag, data, ours: mine }, i) => {
  const hard = /^(nearly|X³)/.test(tag); // columns that are nearly the same cost both programs some digits
  for (const key of Object.keys(mine)) {
    const a = [].concat(mine[key]), b = [].concat(R[i][key]), name = `${kind} ${key}`, row = rows[name] || (rows[name] = { compared: 0, worst: 0, wrong: [] });
    // values near zero are compared with the size of the others in their list, and p-values with 1e-9
    const list = Array.isArray(mine[key]) && kind !== 'distributions', scale = /^p\b/.test(key) && kind !== 'distributions' ? 1e-9 : list ? Math.max(0, ...b.filter((v) => !none(v)).map(Math.abs)) * (hard ? 1e-2 : 1e-3) : 1e-12;
    for (let j = 0; j < Math.max(a.length, b.length); j++) {
      if (none(a[j]) && none(b[j])) continue; // neither can calculate it
      const missing = none(a[j]) || none(b[j]), gap = missing ? Infinity : Math.abs(a[j] - b[j]), relative = missing ? Infinity : gap === 0 ? 0 : gap / Math.max(Math.abs(b[j]), scale);
      row.compared++; row.worst = Math.max(row.worst, relative);
      if (relative > (RELATIVE[name] || 1e-6) && gap > (ABSOLUTE[name] || 0)) { fails++; row.wrong.push(`${tag || (data[key][j] || []).join(', ')}: VarStat ${a[j]}, R ${b[j]}`); }
    }
  }
});
for (const [name, r] of Object.entries(rows)) {
  if (!r.compared) { fails++; r.wrong.push('nothing to compare'); }
  console.log((r.wrong.length ? 'WRONG ' : 'ok    ') + name.padEnd(36), String(r.compared).padStart(6), 'values, largest relative difference', r.worst.toExponential(1)); for (const w of r.wrong.slice(0, 10)) console.log('        ' + w);
}
console.log(fails ? fails + ' values differ from R' : 'all match R');
process.exit(fails ? 1 : 0);
