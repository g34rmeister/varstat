/* Regression & edge-case unit tests for VarStat's pure-JS engine.
   Run: node test/unit.js */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const I18N = require('../src/i18n.js');
globalThis.I18N = I18N;
const Dist = require('../src/dist.js');
const LinAlg = require('../src/linalg.js');
const Data = require('../src/data.js');
const Anova = require('../src/anova.js');
const Adjusted = require('../src/adjusted.js');
const Desc = require('../src/desc.js');
const Assumptions = require('../src/assumptions.js');
const Extra = require('../src/extra.js');
const Inf = require('../src/inference.js');
const Reg = require('../src/regress.js');
const Des = require('../src/design.js');
const Rep = require('../src/reports.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
}
const approx = (a, b, tol = 1e-9, msg) => {
  assert.ok(isFinite(a) && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg || ''} expected ${b}, got ${a}`);
};

// ---------------- dist.js ----------------
test('pnorm handles NaN, negative sd, and ±Infinity', () => {
  assert.ok(Number.isNaN(Dist.pnorm(NaN)));
  assert.ok(Number.isNaN(Dist.pnorm(NaN, 0, 1, true)));
  assert.ok(Number.isNaN(Dist.pnorm(0, 0, -1)));
  assert.strictEqual(Dist.pnorm(Infinity), 1);
  assert.strictEqual(Dist.pnorm(Infinity, 0, 1, true), 0);
  assert.strictEqual(Dist.pnorm(-Infinity), 0);
  assert.strictEqual(Dist.pnorm(-Infinity, 0, 1, true), 1);
});

test('pf and pchisq handle Infinity and invalid params', () => {
  assert.strictEqual(Dist.pf(Infinity, 1, 3, true), 0);
  assert.strictEqual(Dist.pf(Infinity, 1, 3, false), 1);
  assert.ok(Number.isNaN(Dist.pf(NaN, 1, 3)));
  assert.ok(Number.isNaN(Dist.pf(2, 0, 3)));
  assert.strictEqual(Dist.pchisq(Infinity, 3, true), 0);
  assert.strictEqual(Dist.pchisq(Infinity, 3, false), 1);
  assert.ok(Number.isNaN(Dist.pchisq(2, 0)));
  assert.ok(Number.isNaN(Dist.pchisqNC(2, 3, -1)));
});

test('ptukey and qtukey handle Infinity and invalid df', () => {
  assert.strictEqual(Dist.ptukey(Infinity, 3, 10, false), 1);
  assert.strictEqual(Dist.ptukey(Infinity, 3, 10, true), 0);
  assert.ok(Number.isNaN(Dist.ptukey(3, 3, 0)));
  assert.ok(Number.isNaN(Dist.qtukey(0.95, 3, 0)));
  approx(Dist.ptukey(Dist.qtukey(0.95, 5, 15), 5, 15), 0.95, 1e-8);
  approx(Dist.qtukey(0.95, 2, 10), Math.SQRT2 * Dist.qt(0.975, 10), 1e-8);
});

test('studentized range with few error DF is exact', () => {
  // SciPy and a double integral agree on these; R's qtukey is up to 1.7% off here
  for (const [p, k, df, q] of [[0.95, 3, 2, 8.3307826456], [0.95, 3, 3, 5.9095984534], [0.99, 10, 3, 16.6908091176], [0.95, 30, 3, 12.2073415058], [0.99, 30, 3, 21.4429344811]]) {
    approx(Dist.qtukey(p, k, df), q, 1e-9, `qtukey(${p}, ${k}, ${df})`);
    approx(Dist.ptukey(q, k, df), p, 1e-9, `ptukey(${q}, ${k}, ${df})`);
  }
});

test('qt upper-tail quantile and extreme tails', () => {
  approx(Dist.qt(1e-10, 10, true), -Dist.qt(1e-10, 10, false), 1e-9);
  approx(Dist.pt(Dist.qt(1e-10, 10, true), 10, true), 1e-10, 1e-6);
  // reference values: 40-digit numerical integration (mpmath)
  approx(Dist.ptNC(500, 10, 5, true) / 1.04657801143e-18, 1, 1e-9);
  approx(Dist.ptNC(200, 10, 5, true) / 9.94279716534e-15, 1, 1e-9);
  approx(Dist.ptNC(5, 10, 5, true) + Dist.ptNC(5, 10, 5, false), 1, 1e-12);
  approx(Dist.ptNC(25, 10, 5, true), 1 - Dist.ptNC(25, 10, 5, false), 1e-7);
  approx(Dist.pbinom(0, 50, 0.5, true) + Dist.pbinom(0, 50, 0.5, false), 1, 1e-12);
  assert.ok(Dist.ppois(40, 5, true) > 0 && Dist.ppois(40, 5, true) < 1e-20);
  // negative t & negative delta must not cancel via 1 - ptNC(-t, df, -delta, false)
  approx(Dist.ptNC(-500, 10, -5, false) / 1.04657801143e-18, 1, 1e-9);
});

test('quantile and discrete functions return NaN on invalid/NaN inputs', () => {
  assert.ok(Number.isNaN(Dist.qnorm(NaN)));
  assert.ok(Number.isNaN(Dist.qnorm(0.5, 0, -1)));
  assert.ok(Number.isNaN(Dist.qchisq(NaN, 3)));
  assert.ok(Number.isNaN(Dist.qf(NaN, 3, 12)));
  assert.ok(Number.isNaN(Dist.qchisqNC(NaN, 3, 1)));
  assert.ok(Number.isNaN(Dist.qtNC(NaN, 3, 1)));
  assert.ok(Number.isNaN(Dist.qtukey(0.95, 0, 10)));
  assert.ok(Number.isNaN(Dist.pbinom(NaN, 10, 0.5)));
  assert.ok(Number.isNaN(Dist.ppois(NaN, 3)));
  assert.ok(Number.isNaN(Dist.solveMonotone((x) => x, NaN, 0, 1)));
  assert.ok(Number.isNaN(Dist.solveMonotone(() => NaN, 0.5, 0, 1)));
});

// ---------------- linalg.js ----------------
test('lstsq handles uncentered degree-6 polynomial on 100..106 with full rank', () => {
  const xs = [100, 101, 102, 103, 104, 105, 106];
  const X = xs.map((x) => [1, x, x ** 2, x ** 3, x ** 4, x ** 5, x ** 6]);
  const y = xs.map((x) => (x - 103) ** 2);
  const fit = LinAlg.lstsq(X, y);
  assert.strictEqual(fit.rank, 7);
  assert.ok(fit.aliased.every((a) => !a));
  xs.forEach((x, i) => {
    const yhat = LinAlg.dot(X[i], fit.b);
    approx(yhat, y[i], 1e-6);
  });
  // Verify ginv * XtX = I approximately on well-conditioned problem
  const X2 = [[1, 10, 2], [1, 12, 5], [1, 15, 3], [1, 18, 9], [1, 20, 4]];
  const y2 = [3, 7, 6, 15, 10];
  const f2 = LinAlg.lstsq(X2, y2);
  const prod = LinAlg.matMul(f2.ginv, f2.XtX);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) approx(prod[i][j], i === j ? 1 : 0, 1e-9);
  // Negative weight is clamped to 0 consistently across XtX and QR
  const fNeg = LinAlg.lstsq([[1, 2], [1, 4], [1, 6]], [3, 5, 9], [1, 1, -5]);
  const fZero = LinAlg.lstsq([[1, 2], [1, 4], [1, 6]], [3, 5, 9], [1, 1, 0]);
  assert.deepStrictEqual(fNeg.XtX, fZero.XtX);
  assert.deepStrictEqual(Array.from(fNeg.b), Array.from(fZero.b));
});

// ---------------- anova.js ----------------
test('fitModel preserves precision with large offset', () => {
  const ds = { columns: [
    { name: 'Trt', type: 'text', values: ['A', 'A', 'A', 'B', 'B', 'B'] },
    { name: 'Y', type: 'numeric', values: [1e8 + 1, 1e8 + 2, 1e8 + 3, 1e8 + 4, 1e8 + 5, 1e8 + 6] },
  ] };
  const fit = Anova.fitModel(ds, Anova.parseModel(['Trt'], ['Trt', 'Y']), 'Y');
  approx(fit.rows[0].ss, 13.5, 1e-8);
  approx(fit.residual.ss, 4.0, 1e-8);
  // Whitespace-only Y is missing, and constant Y gives F=0, p=1
  const ws = { columns: [
    { name: 'Trt', type: 'text', values: ['A', 'A', 'B', 'B', 'B'] },
    { name: 'Y', type: 'text', values: [5, 5, '   ', 5, 5] },
  ] };
  const fConst = Anova.fitModel(ws, Anova.parseModel(['Trt'], ['Trt', 'Y']), 'Y');
  assert.strictEqual(fConst.n, 4);
  assert.strictEqual(fConst.rows[0].F, 0);
  assert.strictEqual(fConst.rows[0].p, 1);
  assert.ok(Anova.naturalCompare(' ', 0) > 0);
});

test('parseTerm rejects stray * before (', () => {
  assert.throws(() => Anova.parseTerm('A*(B)', ['A', 'B']));
});

test('scottKnottGroups and compareMeans guard mse=0, df<=0, F=Infinity', () => {
  assert.deepStrictEqual(Anova.scottKnottGroups([10, 10, 10, 10], 0, 4, 12, 0.05), [[0, 3]]);
  assert.throws(() => Anova.compareMeans([{ label: 'a', mean: 1, n: 2 }, { label: 'b', mean: 2, n: 2 }], { method: 'tukey', mse: 1, df: 0 }));
  for (const method of ['tukey', 'snk', 'lsd', 'bonferroni', 'scottknott', 'wallerduncan']) {
    const eq = Anova.compareMeans([{ label: 'a', mean: 5, n: 2 }, { label: 'b', mean: 5, n: 2 }], { method, mse: 0, df: 2, F: Infinity, qdf: 1 });
    assert.strictEqual(eq.rows[0].letters, eq.rows[1].letters, `${method} mse=0 equal means`);
    const ne = Anova.compareMeans([{ label: 'a', mean: 1, n: 2 }, { label: 'b', mean: 2, n: 2 }], { method, mse: 0, df: 2, F: Infinity, qdf: 1 });
    assert.notStrictEqual(ne.rows[0].letters, ne.rows[1].letters, `${method} mse=0 unequal means`);
  }
  assert.throws(() => Anova.compareMeans([{ label: 'a', mean: 1, n: 2 }, { label: 'b', mean: 2, n: 2 }], { method: 'bogus', mse: 0, df: 2 }), /Unknown test/);
  const wdLow = Anova.compareMeans([{ label: 'a', mean: 1, n: 2 }, { label: 'b', mean: 2, n: 2 }], { method: 'wallerduncan', mse: 0, df: 2, F: 0.5, qdf: 1 });
  assert.strictEqual(wdLow.rows[0].letters, wdLow.rows[1].letters);
});

test('contrasts and complexVariance guard degenerate inputs', () => {
  const zc = Anova.contrasts([{ label: 'a', mean: 1, n: 2 }, { label: 'b', mean: 2, n: 2 }], [{ name: 'z', coefs: [0, 0] }], { mse: 1, df: 2 })[0];
  assert.ok(Number.isNaN(zc.t) && Number.isNaN(zc.pT));
  const c1 = Anova.contrasts([{ label: 'a', mean: 1, n: 2 }], [{ name: 'c', coefs: [1] }], { mse: 1, df: 2 })[0];
  assert.ok(Number.isNaN(c1.scheffeF) && Number.isNaN(c1.pScheffe));
  const ds = Data.parseDelimited(fs.readFileSync(path.join(__dirname, '..', 'examples', 'split_plot.csv'), 'utf8'));
  const fit = Anova.fitModel(ds, Anova.parseModel(['Block', 'Tillage', 'error=Block*Tillage', 'Cultivar', 'Tillage*Cultivar']), 'Yield');
  assert.throws(() => Anova.complexVariance(fit, { b: 1, k: 0, ea: 1, eb: 2 }));
  assert.throws(() => Anova.complexVariance(fit, { b: -100, k: 2, ea: 1, eb: 2 }));
  const badMse = Anova.contrasts([{ label: 'a', mean: 1, n: 2 }, { label: 'b', mean: 2, n: 2 }], [{ name: 'c', coefs: [-1, 1] }], { mse: NaN, df: 2 })[0];
  assert.ok(Number.isNaN(badMse.se) && Number.isNaN(badMse.t) && Number.isNaN(badMse.pT) && Number.isNaN(badMse.pScheffe));
  const negMse = Anova.contrasts([{ label: 'a', mean: 1, n: 2 }, { label: 'b', mean: 2, n: 2 }], [{ name: 'c', coefs: [-1, 1] }], { mse: -1, df: 2 })[0];
  assert.ok(Number.isNaN(negMse.se) && Number.isNaN(negMse.t) && Number.isNaN(negMse.pScheffe));
  const zeroDf = Anova.contrasts([{ label: 'a', mean: 1, n: 2 }, { label: 'b', mean: 2, n: 2 }], [{ name: 'c', coefs: [-1, 1] }], { mse: 0, df: 0 })[0];
  assert.ok(Number.isNaN(zeroDf.pT) && Number.isNaN(zeroDf.pScheffe));
});

test('regressionOnLevels handles mse=0 and full degree-6 poly on 100..106', () => {
  const items = [100, 101, 102, 103, 104, 105, 106].map((x) => ({ x, mean: (x - 103) ** 2, n: 4 }));
  const reg = Anova.regressionOnLevels(items, [1, 2, 3, 4, 5, 6], { mse: 0, df: 21 });
  assert.strictEqual(reg.models.length, 6);
  assert.strictEqual(reg.table[1].p, 0);
  const flat = Anova.regressionOnLevels([1, 2, 3, 4].map((x) => ({ x, mean: 5, n: 3 })), [1], { mse: 0, df: 8 });
  assert.strictEqual(flat.models[0].coefs[1].t, 0);
  assert.strictEqual(flat.models[0].coefs[1].p, 1);
  const prop = Anova.regressionOnLevels([1, 2, 3, 4].map((x) => ({ x, mean: 2 * x, n: 3 })), [1], { mse: 0, df: 8 });
  assert.strictEqual(prop.models[0].coefs[0].t, 0);
  assert.strictEqual(prop.models[0].coefs[0].p, 1);
});

// ---------------- data.js ----------------
const colsOf = (txt) => Data.parseDelimited(txt).columns.map((c) => c.values);
test('typed numbers: a decimal point is never taken for a thousands separator', () => {
  for (const pt of [false, true]) {
    for (const [s, v] of [['0.001', 0.001], ['0.125', 0.125], ['1.234', 1.234], ['12.345', 12.345], ['0,125', 0.125], ['1,5', 1.5], [',5', 0.5], ['.5', 0.5], ['1e-3', 0.001],
      ['1.234,5', 1234.5], ['1.234.567', 1234567], ['1,234.5', 1234.5], ['1,234,567', 1234567], ['-1,5', -1.5]]) assert.strictEqual(Data.parseCellNumber(s, pt), v, `${s} pt=${pt}`);
    for (const s of ['', 'abc', '1,2,3', '1.2.3', '1,23.4']) assert.ok(Number.isNaN(Data.parseCellNumber(s, pt)), s);
  }
  assert.strictEqual(Data.parseCellNumber('1,500', false), 1500);
  assert.strictEqual(Data.parseCellNumber('1,500', true), 1.5);
});

test('file columns: decimal comma, decimal point and thousands', () => {
  assert.deepStrictEqual(colsOf('a\tb\n0.125\t2,5\n0.250\t3,5'), [[0.125, 0.25], [2.5, 3.5]]);
  assert.deepStrictEqual(colsOf('a\tb\n1.234\t2,5\n2.500\t3,5'), [[1.234, 2.5], [2.5, 3.5]]);
  assert.deepStrictEqual(colsOf('a,b\n"1,5",x\n"2,3",y'), [[1.5, 2.3], ['x', 'y']]);
  assert.deepStrictEqual(colsOf('a;b\n,5;1\n5,;2'), [[0.5, 5], [1, 2]]);
  assert.deepStrictEqual(colsOf('a;b\n1.234,5;1\n2.500;2'), [[1234.5, 2500], [1, 2]]);
  assert.deepStrictEqual(colsOf('a;b\n1.2;2,3\n3.4;4,2'), [[1.2, 3.4], [2.3, 4.2]]);
  assert.deepStrictEqual(colsOf('x\n1,5\n2.5'), [[1.5, 2.5]]);
  assert.strictEqual(Data.parseDelimited('a;b\n1,5;x\nfoo;y').columns[0].type, 'text');
  const mat = Data.fromMatrix([['a', 'b', 'c', 'd'], [1, 'NA', '0,125', '1,234.5'], [2, '.', '0,250', '2,000'], [3, 4, '1,5', 7]]);
  assert.deepStrictEqual(mat.columns.map((c) => c.type), ['numeric', 'numeric', 'numeric', 'numeric']);
  assert.deepStrictEqual(mat.columns.map((c) => c.values), [[1, 2, 3], [null, null, 4], [0.125, 0.25, 1.5], [1234.5, 2000, 7]]);
  // Scientific notation with thousands separators
  assert.strictEqual(Data.parseNumber('1,234.5e2', undefined), 123450);
  assert.strictEqual(Data.parseNumber('1.234,5e2', undefined), 123450);
  assert.strictEqual(Data.parseNumber('1.234e2', undefined), 123.4);
  // Mixed opposite grouping/decimal conventions in one column become text
  assert.strictEqual(Data.parseDelimited('x\n1.234,5\n12.34').columns[0].type, 'text');
  assert.strictEqual(Data.parseDelimited('x\n1.234,5\n1,234.5').columns[0].type, 'text');
  assert.ok(Number.isNaN(Data.parseNumber('1,234.5', '.')));
  assert.ok(Number.isNaN(Data.parseNumber('1.234,5', ',')));
  // Explicit opts.decimalComma is honored (and plain integers / dot-less scientific notation stay numeric)
  assert.deepStrictEqual(Data.parseDelimited('a;b\n1.234;0,125\n2.500;1,5', { decimalComma: true }).columns.map((c) => c.values), [[1234, 2500], [0.125, 1.5]]);
  assert.deepStrictEqual(Data.parseDelimited('a;b\n1,234;0.125\n2,500;1.5', { decimalComma: false }).columns.map((c) => c.values), [[1234, 2500], [0.125, 1.5]]);
  assert.strictEqual(Data.parseDelimited('a;b\n1.5;2,5', { decimalComma: true }).columns[0].type, 'text');
  assert.deepStrictEqual(Data.parseDelimited('a\n1.234,5\n2\n1e5').columns[0].values, [1234.5, 2, 100000]);
  assert.deepStrictEqual(Data.parseDelimited('a;b\n1;2\n3;4', { decimalComma: true }).columns.map((c) => c.values), [[1, 3], [2, 4]]);
  assert.deepStrictEqual(Data.parseDelimited('a;b\n1.234;2\n2.500;3', { decimalComma: true }).columns.map((c) => c.values), [[1234, 2500], [2, 3]]);
  // Trailing separator before exponent (and lone trailing separator on grouped numbers) rejected
  for (const s of ['1.234,e2', '1,234.e2', '1.234,', '1,234.']) assert.ok(Number.isNaN(Data.parseNumber(s)), s);
  // fromMatrix treats JS NaN as null (numeric) and trims text cells
  const matNaN = Data.fromMatrix([['a', 'b'], [1, ' foo '], [NaN, 'bar']]);
  assert.strictEqual(matNaN.columns[0].type, 'numeric');
  assert.deepStrictEqual(matNaN.columns[0].values, [1, null]);
  assert.deepStrictEqual(matNaN.columns[1].values, ['foo', 'bar']);
});

test('regression aliases columns that are collinear up to rounding, consistently with type I SS', () => {
  const rnd = LinAlg.rng(7), n = 40, x1 = [], x2 = [], x3 = [], y = [];
  for (let i = 0; i < n; i++) { x1.push(rnd() * 10); x2.push(rnd() * 10); x3.push(+(x1[i] + x2[i]).toFixed(10)); y.push(2 + x1[i] + 0.5 * x2[i] + rnd() - 0.5); }
  const r = Reg.regression({ columns: [['X1', x1], ['X2', x2], ['X3', x3], ['Y', y]].map(([name, values]) => ({ name, values })) }, ['X1', 'X2', 'X3'], 'Y', { type1: true });
  assert.deepStrictEqual(r.coefs.map((c) => c.aliased), [false, false, false, true]);
  assert.strictEqual(r.type1.reduce((s, t) => s + t.df, 0), r.anova[0].df);
});

test('parseFDT throws friendly Error on truncated file', () => {
  const buf = Buffer.concat([
    Buffer.from('ADBS\x00\x00\x00\x00'),
    Buffer.from([0xFF, 0x01, 0x04, 0x00, 0x02, 0x00, 0x00, 0x00, 0x58, 0x00]),
    Buffer.from([0xFF, 0x02, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0xFF, 0x04]),
    Buffer.from([0x00, 0x00, 0x01, 0x02]),
  ]);
  assert.throws(() => Data.parseFDT(buf), (e) => !(e instanceof RangeError) && /Truncated/i.test(e.message));
});

// ---------------- desc.js ----------------
test('desc guards: cv abs/zero, freqDist k cap, bootstrapMean B, kde h<=0', () => {
  approx(Desc.summary([-10, -10, -10]).cv, 0, 1e-12);
  assert.ok(Number.isNaN(Desc.summary([-1, 0, 1]).cv));
  assert.ok(Desc.freqDist([1, 2, 3, 4, 5], 'manual', 1e9).k <= 500);
  assert.strictEqual(Desc.bootstrapMean([1, 2, 3], 1).B, 2);
  assert.throws(() => Desc.kde([1, 2, 3], 'gaussian', 0));
  assert.strictEqual(Desc.kde(Array.from({ length: 120000 }, (_, i) => i % 10), 'gaussian', 1, 10).x.length, 10);
  assert.strictEqual(Desc.tTestOne([5, 5, 5], 5).p, 1);
  assert.strictEqual(Desc.tTestOne([5, 5, 5], 4).p, 0);
  assert.strictEqual(Desc.tTestOne([5, 5, 5], 4, 'less').p, 1);
  const k1 = Desc.kde([1, 2, 3], 'gaussian', 1, 1);
  assert.ok(k1.x.length >= 2 && k1.x.every(isFinite) && k1.y.every(isFinite));
});

// ---------------- inference.js ----------------
test('inference edge cases: proportion, CV, zero variance', () => {
  const tp = Inf.testProportion({ y: 0, n: 10, p0: 0 });
  assert.strictEqual(tp.p, 1);
  assert.strictEqual(tp.pExact, 1);
  assert.strictEqual(tp.reject, false);
  assert.strictEqual(Inf.ciProportion({ y: 0, n: 10 }).methods[1].low, 0);
  assert.strictEqual(Inf.ciProportion({ y: 10, n: 10 }).methods[1].high, 1);
  assert.throws(() => Inf.ciProportion({ y: 11, n: 10 }));
  const cv = Inf.ciCV({ cv: 150, n: 5 });
  assert.strictEqual(cv.unboundedHigh, true);
  assert.ok(Number.isNaN(cv.high));
  assert.strictEqual(Inf.varianceRatio({ s1: 2, n1: 5, s2: 0, n2: 5 }).p, 0);
  assert.strictEqual(Inf.testMean({ mean: 5, sd: 0, n: 5, mu0: 5 }).p, 1);
  assert.strictEqual(Inf.testMean({ mean: 6, sd: 0, n: 5, mu0: 5 }).p, 0);
  // s1 = s2 = 0: testDiffMeans and estimation('diff') agree on pooled
  const tdEq = Inf.testDiffMeans({ m1: 5, s1: 0, n1: 3, m2: 5, s2: 0, n2: 3 });
  assert.strictEqual(tdEq.recommended, 'pooled');
  assert.strictEqual(tdEq.pooled.p, 1);
  assert.strictEqual(tdEq.reject, false);
  const tdNe = Inf.testDiffMeans({ m1: 5, s1: 0, n1: 3, m2: 6, s2: 0, n2: 3 });
  assert.strictEqual(tdNe.recommended, 'pooled');
  assert.strictEqual(tdNe.pooled.p, 0);
  assert.strictEqual(tdNe.reject, true);
  assert.ok(Rep.estimation('diff', { m1: 5, s1: 0, n1: 3, m2: 6, s2: 0, n2: 3 }, 0.05).some((b) => b.type === 'note' && /pooled/i.test(b.text)));
});

// ---------------- regress.js ----------------
test('regress parseExpr, buildMatrix, diagnostics, and selection edge cases', () => {
  assert.strictEqual(Reg.parseExpr('log(X)', ['X', 'log']).f({ X: 100, log: 5 }), 2);
  const bm = Reg.buildMatrix({ columns: [{ name: 'A+B', values: [1, 2, 3] }, { name: 'X', values: [2, 4, 6] }] }, ['X'], 'A+B');
  assert.deepStrictEqual(bm.y, [1, 2, 3]);
  const bmPct = Reg.buildMatrix({ columns: [{ name: 'A%B', values: [1, 2, 3] }, { name: 'X', values: [2, 4, 6] }] }, ['X'], 'A%B');
  assert.deepStrictEqual(bmPct.y, [1, 2, 3]);
  // Type I SS preserves precision with large Y offset
  const off = { columns: [{ name: 'X', values: [1, 2, 3, 4] }, { name: 'Y', values: [1e8 + 2, 1e8 + 4, 1e8 + 6, 1e8 + 8] }] };
  const rOff = Reg.regression(off, ['X'], 'Y', { type1: true, type2: true });
  approx(rOff.type1[0].ss, 20, 1e-8);
  // Constant Y regression
  const cReg = Reg.regression({ columns: [{ name: 'X', values: [1, 2, 3, 4] }, { name: 'Y', values: [5, 5, 5, 5] }] }, ['X'], 'Y', { type1: true, type2: true });
  assert.ok(Number.isNaN(cReg.r2));
  assert.strictEqual(cReg.anova[0].F, 0);
  assert.strictEqual(cReg.anova[0].p, 1);
  assert.strictEqual(cReg.coefs[1].t, 0);
  assert.strictEqual(cReg.coefs[1].p, 1);
  const df1 = { columns: [{ name: 'X', values: [1, 2, 3] }, { name: 'Y', values: [1.1, 1.9, 3.2] }] };
  const d0 = Reg.regression(df1, ['X'], 'Y', { diagnostics: true }).diag[0];
  assert.ok(Number.isNaN(d0.rstud) && Number.isNaN(d0.covratio));
  const perf = { columns: [{ name: 'X1', values: [1, 2, 3, 4, 5] }, { name: 'X2', values: [2, 1, 4, 3, 5] }, { name: 'Y', values: [3, 5, 7, 9, 11] }] };
  const sel = Reg.selection(perf, ['X1', 'X2'], 'Y', { method: 'stepwise' });
  assert.ok(sel.finalTerms.includes('X1'));
  // Forward selection on n=3 with collinear candidate does not crash or enter constant X1
  const fwdSmall = { columns: [{ name: 'X1', values: [1, 1, 1] }, { name: 'X2', values: [1, 2, 3] }, { name: 'Y', values: [2, 4, 6] }] };
  const selSmall = Reg.selection(fwdSmall, ['X1', 'X2'], 'Y', { method: 'forward', alphaIn: 1 });
  assert.ok(!selSmall.finalTerms.includes('X1'));
  assert.deepStrictEqual(selSmall.finalTerms, ['X2']);
  const tooSmall = { columns: [{ name: 'X1', values: [1, 2, 3] }, { name: 'X2', values: [1, 3, 2] }, { name: 'X3', values: [2, 1, 3] }, { name: 'Y', values: [1, 2, 3] }] };
  assert.throws(() => Reg.selection(tooSmall, ['X1', 'X2', 'X3'], 'Y', { method: 'backward' }));
});

// ---------------- design.js ----------------
test('randomizePlan TDZ fixed and bootstrapMCP guards mse=0 / dfE<=0', () => {
  assert.throws(() => Des.randomizePlan({ design: 'crd', reps: 2, plotFactors: [] }), /Define at least one factor/);
  assert.throws(() => Des.randomizePlan({ design: 'crd', reps: 0, plotFactors: [{ name: 'T', levels: 2 }] }), /Replicates must be at least 1/);
  assert.throws(() => Des.randomizeLattice({ k: 3, reps: 0 }), /Replicates must be at least 1/);
  const p0a = Des.randomizePlan({ design: 'rcbd', reps: 2, plotFactors: [{ name: 'Plot', levels: 2 }], seed: 0 });
  const p0b = Des.randomizePlan({ design: 'rcbd', reps: 2, plotFactors: [{ name: 'Plot', levels: 2 }], seed: 0 });
  assert.deepStrictEqual(p0a.rows, p0b.rows);
  assert.deepStrictEqual(p0a.cols, ['Plot', 'Block', 'Plot_2']);
  assert.deepStrictEqual(Des.randomizeLattice({ k: 3, reps: 2, seed: 0 }).rows, Des.randomizeLattice({ k: 3, reps: 2, seed: 0 }).rows);
  const constG = [{ label: 'A', values: [5, 5] }, { label: 'B', values: [5, 5] }];
  assert.strictEqual(Des.bootstrapMCP(constG, { method: 'tukey', B: 200 }).rows[0].letters, Des.bootstrapMCP(constG, { method: 'tukey', B: 200 }).rows[1].letters);
  assert.strictEqual(Des.bootstrapMCP(constG, { method: 'control', control: 'A', B: 200 }).comparisons[0].pAdj, 1);
  assert.strictEqual(Des.bootstrapMCP(constG, { method: 'control', control: 'A', B: 200 }).comparisons[0].significant, false);
  assert.throws(() => Des.bootstrapMCP([{ label: 'A', values: [1] }, { label: 'B', values: [2] }], { method: 'tukey', B: 200 }));
  assert.throws(() => Des.bootstrapMCP([{ label: 'A', values: [1, 2] }], { method: 'tukey', B: 200 }));
});

// ---------------- reports.js ----------------
test('reports: constant Shapiro-Wilk, direct tails, Cook\'s D, p kind, pctLabel', () => {
  const dr = Rep.descriptive({ columns: [{ name: 'x', type: 'numeric', values: [5, 5, 5, 5] }] }, { vars: ['x'], alpha: 0.42, options: { normality: true, bootstrap: true, B: 200 } });
  assert.ok(dr.some((b) => b.type === 'warning'));
  assert.ok(dr.find((b) => b.title && b.title.includes('Bootstrap')).rows.some((r) => r[0].includes('(58%)')));
  const dr2 = Rep.descriptive({ columns: [{ name: 'x', type: 'numeric', values: [1, 2, 3, 4] }] }, { vars: ['x'], alpha: 0.0025 });
  assert.ok(dr2.find((b) => b.type === 'kv').rows.some((r) => r[0].includes('(99.75%)')));
  const bInf = Rep.bootstrapMCP({ columns: [{ name: 'g', type: 'text', values: ['A', 'A', 'A', 'B', 'B', 'B'] }, { name: 'y', type: 'numeric', values: [1, 2, Infinity, 3, NaN, 4] }] }, 'g', ['y'], { method: 'tukey', B: 200 });
  assert.ok(bInf.find((b) => b.type === 'table').rows.every((r) => r[1] === 2));
  const pNeg = Rep.probability('norm', { mean: 0, variance: -1, x: 1, mode: 'prob' })[1].rows;
  assert.ok(Number.isNaN(pNeg[3][1]));
  const pLow = Rep.probability('norm', { mean: 0, variance: 1, x: -10, mode: 'prob' })[1].rows;
  assert.ok(pLow[4][1] > 0 && pLow[4][1] < 1e-20);
  const hm = Rep.hypothesis('mean', { mean: 10, sd: 2, n: 20, mu0: 9 }, 0.05, 'greater')[1].rows;
  assert.strictEqual(hm.find((r) => r[0] === 'p-value')[2], 'p');
  assert.ok(hm.some((r) => r[0] === 'Critical t'));
  const hv = Rep.hypothesis('variance', { variance: 4, n: 20, sigma2: 3 }, 0.05, 'two')[1].rows;
  assert.strictEqual(hv.find((r) => r[0] === 'p-value')[2], 'p');
  const mreg = Data.parseDelimited(fs.readFileSync(path.join(__dirname, '..', 'examples', 'multiple_regression.csv'), 'utf8'));
  const rDiag = Rep.regression(mreg, ['X1', 'X2'], ['Y'], { predicted: true }).find((b) => b.title && b.title.includes('Predicted'));
  assert.ok(rDiag.columns.includes("Cook's D"));
  assert.ok(rDiag.columns.includes('DFFITS'));
  assert.ok(!rDiag.columns.some((c) => c.includes("CookT('s")));
  const gr = Rep.descriptive({ columns: [{ name: 'g', type: 'text', values: ['A', 'A', 'A'] }, { name: 'x', type: 'numeric', values: [1, NaN, 3] }] }, { vars: ['x'], by: 'g' });
  assert.strictEqual(gr.find((b) => b.type === 'kv').rows[0][1], 2);
});

// ---------------- reference values (scipy 1.18, statsmodels 0.15) ----------------
const table = (cols) => ({ columns: Object.entries(cols).map(([name, values]) => ({ name, values, type: typeof values[0] === 'number' ? 'numeric' : 'text' })) });
const G3 = table({ t: [...'aaaabbbccccc'], y: [20.1, 22.4, 19.8, 21.7, 25.3, 24.1, 26.8, 18.2, 17.5, 19.9, 18.8, 16.4] });

test('one-way ANOVA table matches scipy', () => {
  const f = Anova.fitModel(G3, Anova.parseModel(['t'], ['t', 'y']), 'y'), r = f.rows[0];
  assert.deepStrictEqual([r.df, f.residual.df], [2, 9]);
  approx(r.ss, 98.32466666666662); approx(f.residual.ss, 15.332);
  approx(r.F, 28.85866162274981);
  assert.ok(Math.abs(r.p / 0.00012162350941753283 - 1) < 1e-8, `p = ${r.p}`);
});

test('Tukey and LSD critical differences match scipy', () => {
  const items = [['a', 21, 4], ['b', 25.4, 3], ['c', 18.16, 5]].map(([label, mean, n]) => ({ label, mean, n }));
  const o = { mse: 15.332 / 9, df: 9, alpha: 0.05 };
  approx(Anova.compareMeans(items, { ...o, method: 'tukey' }).dms, 2.63343201959032, 1e-7);
  approx(Anova.compareMeans(items, { ...o, method: 'lsd' }).dms, 2.1336766226864974, 1e-8);
});

test('two-sample t tests match scipy', () => {
  const r = Inf.testDiffMeans({ m1: 10.2, s1: 1.5, n1: 8, m2: 8.6, s2: 1.9, n2: 11 });
  approx(r.pooled.t, 1.9716716802856347); approx(r.pooled.p, 0.06514583388185041); assert.strictEqual(r.pooled.df, 17);
  approx(r.welch.t, 2.0495448210571734); approx(r.welch.p, 0.05632851570394814);
});

test('linear regression matches statsmodels', () => {
  const d = table({ x1: [1, 2, 3, 4, 5, 6, 7, 8], x2: [2, 1, 4, 3, 6, 8, 5, 9], y: [3.1, 3.9, 7.2, 6.8, 10.9, 13.2, 11.1, 16.8] });
  const r = Reg.regression(d, ['x1', 'x2'], 'y', { type1: true, diagnostics: true });
  const each = (got, exp) => exp.forEach((v, i) => approx(got[i], v, 1e-9));
  each(r.coefs.map((c) => c.estimate), [0.6296296296296293, 0.8518518518518514, 0.9814814814814806]);
  each(r.coefs.map((c) => c.se), [0.3674821245924267, 0.1469928498369708, 0.12787167778986736]);
  each(r.coefs.map((c) => c.p), [0.14731736597968387, 0.002155351466177734, 0.0005982148491835078]);
  approx(r.fit.sse, 1.1037037037037056);
  each(r.type1.map((t) => t.F), [639.5134228187908, 58.91359060402682]);
  each(r.diag.map((g) => g.cook), [0.2798670955614631, 0.5405633273947402, 0.004321749787217651, 0.021620914345206695, 0.00568819243287307, 0.2669152171475432, 1.2710071355719699, 0.6433157274664999]);
  each(r.diag.map((g) => g.rstud), [-0.995157669191959, 2.0333094003632324, 0.1925187392929829, -0.4061879258161243, 0.2579186404908773, -1.1080866083440684, -1.6768495507786578, 1.8317288777552647]);
});

test('Scott class count follows 3.49 s n^(-1/3)', () => {
  const x = Array.from({ length: 64 }, (_, i) => i); // range 63, s = 18.6190, width 16.245 -> 4 classes
  assert.strictEqual(Desc.freqDist(x, 'scott').k ?? Desc.freqDist(x, 'scott').classes.length, 4);
});

test('a source with no effect is not significant when the error is only rounding', () => {
  for (const base of [0.1, 22.94, 495.3, 3170.24]) for (const nb of [1, 2, 5]) for (const nt of [3, 6]) {
    const b = [], t = [], y = [];
    for (let i = 0; i < Math.max(nb, 2); i++) for (let j = 0; j < nt; j++) { b.push('b' + i); t.push('t' + j); y.push(nb === 1 ? base : +(base * (1 + i * 0.37)).toFixed(2)); }
    const f = Anova.fitModel(table({ b, t, y }), Anova.parseModel(['b', 't'], ['b', 't', 'y']), 'y');
    assert.strictEqual(f.rows[1].p, 1, `base ${base}, ${nb} blocks, ${nt} levels: p = ${f.rows[1].p}`);
    if (nb > 1) assert.strictEqual(f.rows[0].p, 0, 'real block differences are still found');
  }
});

test('leverages stay exact for nearly collinear columns with a large offset', () => {
  const n = 20, x1 = Array.from({ length: n }, (_, i) => 1e5 + i / 2), e = Array.from({ length: n }, (_, i) => ((i * 7) % 5 - 2) * 1e-3);
  const y = x1.map((v, i) => i + ((i * 3) % 4));
  const lev = (a, b) => Reg.regression(table({ a, b, y }), ['a', 'b'], 'y', { diagnostics: true }).diag.map((g) => g.h);
  // the same column space, centred and orthogonal enough to be harmless
  const got = lev(x1, x1.map((v, i) => v + e[i])), ref = lev(x1.map((v) => v - 1e5), e.map((v) => v * 1e3));
  got.forEach((h, i) => approx(h, ref[i], 1e-6, 'row ' + (i + 1)));
  approx(got.reduce((s, h) => s + h, 0), 3, 1e-9);
});

// ---------------- wrong answers that used to come without a warning ----------------
const warns = (r) => r.blocks.filter((b) => b.type === 'warning').map((b) => b.text);
const example = (f) => Data.parseDelimited(fs.readFileSync(path.join(__dirname, '..', 'examples', f), 'utf8'));
const analyze = (ds, model, y, plan = {}) => Anova.analyze(ds, Anova.parseModel(model, ds.columns.map((c) => c.name)), y, 'none', plan);
const TUKEY = { test: 'tukey', alpha: 0.05 };
const notes = (r) => r.blocks.filter((b) => b.type === 'note').map((b) => b.text);
const letters = (r) => r.blocks.filter((b) => b.groupsCol); // tables of means with letters

test('unbalanced data: the order of the sources is flagged and the means are adjusted', () => {
  const y = [[20.4, 19.4, 20.3, 19.9], [23.5, 24.2, 24.6, 23.7], [31.1, 31.5, 30.6, 30.8], [39.8, 40.3, 39.9, null]];
  const ds = (Y) => table({ Block: Y.flatMap((r, i) => r.map(() => 'B' + (i + 1))), Trt: Y.flatMap((r) => r.map((_, j) => 'T' + (j + 1))), Y: Y.flat() });
  const r = analyze(ds(y), ['Block', 'Trt'], 'Y', { 1: [TUKEY] }), w = warns(r);
  assert.strictEqual(w.length, 1); assert.match(w[0], /unbalanced \(Block × Trt\).*type I/);
  assert.ok(notes(r).some((t) => /^Adjusted means: .*the means of Trt are adjusted for Block/.test(t)));
  // emmeans 1.10 in R: the plot was lost in the best block, so the plain average of T4 (24.8) says nothing about T4
  const t = letters(r)[0];
  assert.deepStrictEqual(t.columns, ['Level', 'n', 'Plain average', 'Adjusted mean', 'Std. error', 'Groups']);
  assert.deepStrictEqual(t.rows.map((x) => [x[0], x[5]]), [['T4', 'a'], ['T1', 'a'], ['T2', 'a'], ['T3', 'a']]);
  [[24.8, 28.5333333333, 0.280252862013], [28.7, 28.7, 0.233184476327], [28.85, 28.85, 0.233184476327]].forEach((v, i) => v.forEach((x, j) => approx(t.rows[i][j + 2], x, 1e-11)));
  y[3][3] = 40;
  const full = analyze(ds(y), ['Block', 'Trt'], 'Y', { 1: [TUKEY] });
  assert.deepStrictEqual([warns(full), letters(full)[0].columns], [[], ['Level', 'n', 'Mean', 'Groups']]);
});

test('bundled balanced designs give no model warnings and keep their plain averages', () => {
  const M = {
    'crd_diets.csv': ['WeightGain', 'Diet'], 'doses.csv': ['Yield', 'Block', 'Dose'], 'rcbd_cultivars.csv': ['Yield', 'Block', 'Cultivar'],
    'factorial_blocks.csv': ['Biomass', 'Block', 'Irrigation', 'Variety', 'Irrigation*Variety'],
    'factorial_npk.csv': ['Yield', 'Block', 'N', 'P', 'K', 'N*P', 'N*K', 'P*K', 'N*P*K'], 'latin_square.csv': ['Yield', 'Row', 'Column', 'Treatment'],
    'split_plot.csv': ['Yield', 'Block', 'Tillage', 'error=Block*Tillage', 'Cultivar', 'Tillage*Cultivar'],
    'split_plot_time.csv': ['Height', 'Fertilizer', 'error=Pot(Fertilizer)', 'Day', 'Fertilizer*Day'],
  };
  for (const [f, [y, ...model]] of Object.entries(M)) {
    const plan = Object.fromEntries(model.map((t, i) => [i, t.startsWith('error') || t.includes('*') ? [] : [TUKEY]]));
    const r = analyze(example(f), model, y, plan);
    assert.deepStrictEqual(warns(r), [], f); assert.ok(!JSON.stringify(r.blocks).includes('djusted'), f);
  }
});

// ---------------- adjusted means: reference values from R (emmeans 1.10, lmerTest 3.1) ----------------
const adjust = (ds, model, y, names) => { const fit = Anova.fitModel(ds, Anova.parseModel(model, ds.columns.map((c) => c.name)), y), cells = Anova.cellStats(fit, names), res = Adjusted.adjustedMeans(fit, names, cells); return { fit, cells, res, fam: res.reason ? null : Adjusted.family(res, cells.map((_, i) => i)) }; };
const all = (got, exp, tol) => exp.forEach((v, i) => approx(got[i], v, tol, 'item ' + i));
const SPLIT = ['Block', 'Tillage', 'error=Block*Tillage', 'Cultivar', 'Tillage*Cultivar'];
const lostSubplots = () => { const ds = example('split_plot.csv'); ds.columns[3].values[4] = ds.columns[3].values[13] = null; return ds; };

test('adjusted means of nested entries match emmeans', () => {
  const { res, fam } = adjust(example('augmented_blocks.csv'), ['Rep', 'Block(Rep)', 'Type', 'Entry(Type)'], 'Yield', ['Entry', 'Type']);
  all(res.cells.map((c) => c.adj), [2.19833333333, 2.075, 2.38066666667, 3.24188888889, 2.30166666667, 2.24266666667, 2.11744444444, 2.18144444444, 2.17266666667, 2.46066666667, 2.06588888889], 1e-11);
  all(res.cells.map((c) => c.se).slice(1, 5), [0.183262468267, 0.354548095792, 0.347255839098, 0.346333511204], 1e-11);
  const d = fam.contrast(fam.unit(2, 10)); all([d.est, Math.sqrt(d.variance), d.df], [0.314777777778, 0.480559847149, 14], 1e-11);
});

test('nesting is seen in the data when the model does not write it', () => {
  const aug = example('augmented_blocks.csv'), means = (model, names) => adjust(aug, model, 'Yield', names).res.cells.map((c) => c.adj);
  all(means(['Rep', 'Block(Rep)', 'Type', 'Entry'], ['Entry']), means(['Rep', 'Block(Rep)', 'Type', 'Entry(Type)'], ['Entry', 'Type']), 1e-12);
  // blocks numbered through, two in one replicate and three in the other
  const cells = [1, 2, 3, 4, 5].flatMap((b) => ['a', 'b', 'c'].map((t) => [b < 3 ? 'r1' : 'r2', 'b' + b, t])).slice(1), y = [5, 7, 4, 6, 9, 3, 6, 6, 8, 9, 9, 5, 5, 8];
  const ds = table({ Rep: cells.map((c) => c[0]), Block: cells.map((c) => c[1]), Trt: cells.map((c) => c[2]), y }), m = (model) => adjust(ds, model, 'y', ['Trt']).res.cells.map((c) => c.adj), a = m(['Rep', 'Block', 'Trt']), b = m(['Block', 'Trt']);
  all([a[1] - a[0], a[2] - a[0]], [b[1] - b[0], b[2] - b[0]], 1e-12);
  assert.ok(Math.abs(a[0] - b[0]) > 0.01, 'each replicate has the same weight, not each block');
});

test('split plot with lost subplots matches lmer and emmeans', () => {
  const a = adjust(lostSubplots(), SPLIT, 'Yield', ['Tillage']);
  all(a.res.variances, [0.0437774596242, 0.0107249709831], 1e-7);
  all(a.res.cells.map((c) => c.adj), [5.16382847873, 5.72375, 5.84498830779], 1e-9);
  all(a.res.cells.map((c) => c.se), [0.112701408478, 0.110837657314, 0.112701408478], 1e-8);
  all([a.fam.F.F, a.fam.F.df1, a.fam.F.df2, a.fam.F.p], [10.4198776577, 2, 5.70778056169, 0.0124412985942], 1e-7);
  const b = adjust(lostSubplots(), SPLIT, 'Yield', ['Tillage', 'Cultivar']), early = Adjusted.family(b.res, [0, 2, 4]), d = early.contrast(early.unit(0, 2));
  all([d.est, Math.sqrt(d.variance), d.df], [-0.432476615573, 0.17005205109, 7.46], 1e-3);
  // the report: every pair has its own error, whatever complex variance was asked for
  const r = analyze(lostSubplots(), SPLIT, 'Yield', { 1: [TUKEY], 4: [{ ...TUKEY, unfold: 'Tillage', complex: { use: false } }] });
  assert.ok(notes(r).some((t) => /The model has 2 errors.*REML.*Satterthwaite/.test(t))); assert.strictEqual(warns(r).length, 1);
  assert.deepStrictEqual(letters(r).map((t) => t.rows.map((x) => x[0] + ' ' + x[5])), [['Conventional a', 'Minimum b', 'No-till b'], ['Conventional a', 'No-till a b', 'Minimum b'], ['Conventional a', 'Minimum b', 'No-till b']]);
});

test('on balanced data adjusted means give the mean squares of the table', () => {
  const { fit, cells, res } = adjust(example('split_plot.csv'), SPLIT, 'Yield', ['Tillage', 'Cultivar']), n = 4;
  all(res.cells.map((c) => c.adj), cells.map((c) => c.mean), 1e-12);
  const pair = (i, j) => { const f = Adjusted.family(res, [i, j]); return f.contrast(f.unit(0, 1)); }, cv = Anova.complexVariance(fit, { ea: 1, eb: 2, b: 1, k: 2 });
  all([pair(0, 1).variance, pair(0, 1).df, pair(0, 2).variance, pair(0, 2).df], [2 * fit.residual.ms / n, fit.residual.df, 2 * cv.mse / n, cv.dfExact], 1e-9);
  // the same when the main plots vary less than the subplots, which makes the variance between them negative
  const g = [], v = [3, 5, 4, 6, 2, 5, 5, 3, 4, 6, 3, 5, 2, 6, 5, 4, 3, 6]; for (let b = 0; b < 3; b++) for (let a = 0; a < 3; a++) for (let s = 0; s < 2; s++) g.push(['b' + b, 'a' + a, 's' + s]);
  const neg = adjust(table({ Block: g.map((x) => x[0]), A: g.map((x) => x[1]), S: g.map((x) => x[2]), y: v }), ['Block', 'A', 'error=Block*A', 'S', 'A*S'], 'y', ['A']);
  assert.ok(neg.res.variances[0] < 0); all([neg.fam.contrast(neg.fam.unit(0, 1)).variance, neg.fam.contrast(neg.fam.unit(0, 1)).df], [2 * neg.fit.rows[2].ms / 6, 4], 1e-9);
});

test('a negative variance that lost plots make impossible is held at zero', () => {
  // the main plots agree too well with each other, and they no longer have the same size
  const rows = ['1ax8', '1ay13', '1by14', '1bz13', '2ay4', '2az5', '2bx12', '2by9', '3ax9', '3ay9', '3az10', '3bx11', '3by19', '3bz8'];
  const ds = table({ Block: rows.map((r) => 'b' + r[0]), A: rows.map((r) => r[1]), S: rows.map((r) => r[2]), y: rows.map((r) => Number(r.slice(3))) });
  const { res } = adjust(ds, ['Block', 'A', 'error=Block*A', 'S', 'A*S'], 'y', ['A']), plain = adjust(ds, ['Block', 'A', 'S', 'A*S'], 'y', ['A']).res;
  assert.deepStrictEqual(res.atZero, ['Block*A']);
  all(res.cells.flatMap((c) => [c.adj, c.se]), plain.cells.flatMap((c) => [c.adj, c.se]), 1e-8); // then it is the model without that error
  approx(res.dfOf(res.parts.map((P) => P[0][0])), plain.dfE, 1e-6);
});

test('levels without an adjusted mean are left out, and a design that allows none keeps the warning', () => {
  const y = [5, 7, 9, 6, 8, 7, 9, 5.5, 7.1, 9.4, 6.3, 8.2, 7.4, 9.9], cells = ['pa', 'pb', 'pc', 'qa', 'qb', 'ra', 'rc'], two = [...cells, ...cells];
  const r = analyze(table({ A: two.map((c) => c[0]), B: two.map((c) => c[1]), y }), ['A', 'B', 'A*B'], 'y', { 1: [TUKEY], 2: [{ ...TUKEY, unfold: 'A' }] });
  const w = warns(r); assert.ok(w.some((t) => /plain averages of B, not adjusted for A.*Adjusted means could not be calculated: the levels share too few combinations/.test(t)), w.join('\n'));
  const five = analyze(table({ A: two.slice(0, 14).map((c) => c[0]).concat('q', 'q'), B: two.slice(0, 14).map((c) => c[1]).concat('c', 'c'), y: [...y, 10, 11] }), ['A', 'B', 'A*B'], 'y', { 0: [TUKEY] });
  assert.ok(warns(five).some((t) => /No adjusted mean can be calculated for A: r,/.test(t)));
  const t = letters(five)[0]; assert.deepStrictEqual([t.rows.length, t.rows[2][0], t.rows[2][5], Number.isNaN(t.rows[2][3])], [3, 'r', '', true]);
  // two sets of treatments that never share a block
  const d = [['1', 'a'], ['1', 'b'], ['2', 'a'], ['2', 'b'], ['3', 'c'], ['3', 'd'], ['4', 'c'], ['4', 'd'], ['5', 'c'], ['5', 'd']], apart = analyze(table({ Block: d.map((x) => 'b' + x[0]), Trt: d.map((x) => x[1]), y: [1, 2, 3, 5, 1, 4, 2, 6, 3, 4] }), ['Block', 'Trt'], 'y', { 1: [TUKEY] });
  assert.match(warns(apart)[1], /plain averages of Trt, not adjusted for Block.*could not be calculated/); assert.deepStrictEqual(letters(apart)[0].columns, ['Level', 'n', 'Mean', 'Groups']);
});

test('regression and contrasts of adjusted means match lm and emmeans', () => {
  const ds = example('doses.csv'), y = ds.columns.find((c) => c.name === 'Yield'); y.values[1] = y.values[16] = null;
  const { fam } = adjust(ds, ['Block', 'Dose'], 'Yield', ['Dose']), r = Adjusted.regression(fam, [1, 2].map((id) => ({ id, ...Anova.REG_TERMS[id] })), (c) => c.levels[0]);
  // the slopes of Yield ~ Block + Dose + Dose², tested with the error of Yield ~ Block + factor(Dose)
  all(r.models[1].coefs.slice(1).flatMap((c) => [c.estimate, c.se]), [0.035095625, 0.0029017333384009, -0.000121953125, 0.0000176498017816], 1e-11);
  all(r.table.map((x) => x.ss), [15.1845041667, 2.0306008333, 0.0823075, 0.4253225], 1e-9); all([r.models[1].lackF, r.models[1].lackP], [0.96759, 0.41291], 1e-5);
  const c = Adjusted.contrasts(fam, [{ name: 'c', coefs: [1, -1, 0, 0, 0] }])[0], d = fam.contrast(fam.unit(0, 1));
  all([c.estimate, c.se, c.df, c.F], [d.est, Math.sqrt(d.variance), 10, d.est ** 2 / d.variance], 1e-12);
});

test('letters: two means share one exactly when they do not differ, whatever the pattern', () => {
  const rnd = LinAlg.rng(7);
  for (let t = 0; t < 300; t++) {
    const k = 2 + Math.floor(rnd() * 8), differ = new Set(); for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) if (rnd() < 0.4) differ.add(i + ',' + j);
    const l = Adjusted.lettersFor(k, (i, j) => !differ.has(Math.min(i, j) + ',' + Math.max(i, j)), (g) => 'L' + g).map((x) => x.split(' '));
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) assert.strictEqual(l[i].some((x) => l[j].includes(x)), !differ.has(i + ',' + j));
  }
});

test('every comparison test runs on adjusted means', () => {
  const ds = example('rcbd_cultivars.csv'); ds.columns[2].values[3] = ds.columns[2].values[14] = null;
  const r = analyze(ds, ['Block', 'Cultivar'], 'Yield', { 1: ['tukey', 'snk', 'bonferroni', 'lsd', 'scottknott', 'wallerduncan'].map((test) => ({ test, alpha: 0.05 })) }), t = letters(r);
  assert.strictEqual(t.length, 6); assert.strictEqual(warns(r).length, 1);
  const groups = (i) => new Set(t[i].rows.flatMap((x) => x[5].split(' '))).size; // stricter tests cannot separate more
  assert.ok(groups(2) <= groups(3) && groups(0) <= groups(3), 'Bonferroni and Tukey against LSD');
  assert.ok(t[4].rows.every((x) => /^[a-z]$/.test(x[5])), 'Scott–Knott groups do not overlap');
  const kv = (name) => r.blocks.filter((b) => b.type === 'kv').flatMap((b) => b.rows).filter((x) => x[0] === name).map((x) => x[1]), df = kv('Error degrees of freedom')[0];
  approx(kv('Per-comparison significance level')[0], 0.05 / 15); all(kv('Critical t'), [Dist.qt(1 - 0.025 / 15, df), Dist.qt(0.975, df)], 1e-12);
  const { fam } = adjust(ds, ['Block', 'Cultivar'], 'Yield', ['Cultivar']); let v = 0; for (let i = 0; i < 6; i++) for (let j = i + 1; j < 6; j++) v += fam.contrast(fam.unit(i, j)).variance / 15;
  approx(kv('Average standard error of a difference')[0], Math.sqrt(v));
});

test('unfoldRule: combined variance for a whole-plot factor within subplot levels', () => {
  const lv = { Block: 4, A: 3, B: 4, C: 2, Time: 5 }, n = (f) => lv[f];
  const rule = (model, term, U) => { const t = Anova.parseModel(model); return Anova.unfoldRule(t, t.findIndex((x) => x.type === 'effect' && x.label === term), U, n); };
  const split = ['Block', 'A', 'error=Block*A', 'B', 'A*B'];
  assert.deepStrictEqual(rule(split, 'A*B', 'A'), { ea: 1, eb: 2, b: 3, k: 4 });
  assert.strictEqual(rule(split, 'A*B', 'B'), null);
  assert.strictEqual(rule(['Block', 'A', 'B', 'A*B'], 'A*B', 'A'), null);
  const inTime = ['Block', 'A', 'error=Block*A', 'Time', 'error=Block*Time', 'A*Time'];
  assert.deepStrictEqual([rule(inTime, 'A*Time', 'A'), rule(inTime, 'A*Time', 'Time')], [{ ea: 1, eb: 3, b: 4, k: 5 }, { ea: 2, eb: 3, b: 2, k: 3 }]);
  assert.deepStrictEqual(rule(['Block', 'A', 'error=Block*A', 'B', 'C', 'A*B*C'], 'A*B*C', 'A'), { ea: 1, eb: 2, b: 7, k: 8 });
  // three errors in one comparison: there is no single pair of values
  assert.deepStrictEqual(rule([...split, 'error=Block*A*B', 'C', 'A*B*C'], 'A*B*C', 'A'), { ea: 1, eb: 3 });
  // B at fixed A and C: the whole-plot error is the same on both sides and cancels, unless B has its own strips
  assert.deepStrictEqual(rule([...split, 'error=Block*A*B', 'C', 'A*B*C'], 'A*B*C', 'B'), { ea: 2, eb: 3, b: 1, k: 2 });
  assert.deepStrictEqual(rule(['Block', 'A', 'error=Block*A', 'B', 'error=Block*B', 'A*B', 'error=Block*A*B', 'C', 'A*B*C'], 'A*B*C', 'B'), { ea: 2, eb: 4 });
});

test('split plot: using one error, or the wrong constants, for a mixed comparison is flagged', () => {
  const model = ['Block', 'Tillage', 'error=Block*Tillage', 'Cultivar', 'Tillage*Cultivar'];
  const run = (complex, unfold = 'Tillage') => warns(analyze(example('split_plot.csv'), model, 'Yield', { 4: [{ ...TUKEY, unfold, complex }] }));
  assert.match(run({ use: false })[0], /mixes two errors, but only Error 1 was used.*error a = 1, error b = 2, b = 1 and k = 2/);
  assert.match(run({ use: true, ea: 1, eb: 2, b: 2, k: 3 })[0], /calls for error a = 1, error b = 2, b = 1 and k = 2/);
  assert.deepStrictEqual(run({ use: true, ea: 1, eb: 2, b: 1, k: 2 }), []);
  assert.deepStrictEqual(run({ use: false }, 'Cultivar'), []);
  // values filled in by the dialog follow the rows used, here with every Yield of one cultivar missing
  const less = example('split_plot.csv'), col = (n) => less.columns.find((c) => c.name === n).values, extra = ['Block', 'Tillage', 'Cultivar', 'Yield'];
  const rows = col('Block').length;
  for (let i = 0; i < rows; i += 2) extra.forEach((n) => col(n).push(n === 'Yield' ? null : n === 'Cultivar' ? 'Third' : col(n)[i]));
  const out = analyze(less, model, 'Yield', { 4: [{ ...TUKEY, unfold: 'Tillage', complex: { use: true, ea: 1, eb: 2, b: 2, k: 3, auto: true } }] });
  assert.deepStrictEqual(warns(out), []);
  assert.deepStrictEqual(out.blocks.filter((b) => b.type === 'kv').flatMap((b) => b.rows).filter((x) => x[0] === 'k'), [['k', 2]]);
});

test('model order: effects pooled into an interaction or an error are flagged', () => {
  const w = (model) => warns(analyze(example('factorial_blocks.csv'), model, 'Biomass'));
  assert.match(w(['Block', 'Irrigation', 'Irrigation*Variety']).join(), /Irrigation\*Variety also contains the effect of Variety,/);
  const late = w(['Block', 'Irrigation*Variety', 'Irrigation', 'Variety']);
  assert.match(late[0], /also contains the effect of Irrigation, Variety,/); assert.strictEqual(late.filter((t) => /zero degrees of freedom/.test(t)).length, 2);
  const sp = warns(analyze(example('split_plot.csv'), ['Block', 'error=Block*Tillage', 'Tillage', 'Cultivar', 'Tillage*Cultivar'], 'Yield'));
  assert.match(sp[0], /Error 1 \(Block\*Tillage\) also contains the effect of Tillage/);
});

test('rows without a level are counted, and merged cells are filled down', () => {
  const ds = table({ T: ['a', 'x', 'b', 'x', 'b'], Y: [1, 2, 3, 4, null] }); ds.columns[0].values[1] = ds.columns[0].values[3] = null;
  assert.match(warns(analyze(ds, ['T'], 'Y'))[0], /^Rows with Y left out for having no value in T: 2 of 4\.$/);
  const c = (v) => ({ v, t: typeof v === 'number' ? 'n' : 's' });
  const sheet = { '!ref': 'A1:C7', A1: c('Trt'), C1: c('Y'), A3: c('A'), B3: c(1), C3: c(10), B4: c(2), C4: c(11), A5: c('B'), B5: c(1), C5: c(12), B6: c(2), C6: c(13), B7: c(3), C7: c(14),
    '!merges': [{ s: { r: 0, c: 0 }, e: { r: 1, c: 0 } }, { s: { r: 2, c: 0 }, e: { r: 3, c: 0 } }, { s: { r: 4, c: 0 }, e: { r: 6, c: 0 } }] };
  assert.strictEqual(Data.fillMergedCells(sheet), 3);
  assert.deepStrictEqual(['A2', 'A3', 'A4', 'A5', 'A6', 'A7'].map((a) => sheet[a] && sheet[a].v), [undefined, 'A', 'A', 'B', 'B', 'B']);
});

test('numeric columns: dashes are missing values and one format holds for the whole column', () => {
  const col = (...v) => Data.parseDelimited('Y;Z\n' + v.map((x) => x + ';a').join('\n')).columns[0];
  assert.deepStrictEqual(col('1.234,5', '2.500', '3.100', '-').values, [1234.5, 2500, 3100, null]);
  assert.deepStrictEqual(col('980,5', '1.250', '870,2').values, [980.5, 1250, 870.2]);
  assert.deepStrictEqual(col('1.250', '2.300').values, [1.25, 2.3], 'nothing in the column shows thousands');
  assert.deepStrictEqual(col('3', 'N/A', '#N/A', 'nan', '4').values, [3, null, null, null, 4]);
  assert.deepStrictEqual(col('+', '-', '+').values, ['+', '-', '+'], 'a label stays a label');
  const text = col('1.234,5', '2.500', '3.100', '12 kg');
  assert.strictEqual(text.type, 'text');
  assert.deepStrictEqual(Data.nearlyNumeric([text]), [{ name: 'Y', entries: ['12 kg'] }]);
  for (const pt of [false, true]) { const r = Data.textToNumbers(text.values, pt); assert.deepStrictEqual([r.values, r.lost], [[1234.5, 2500, 3100, null], 1]); }
  assert.deepStrictEqual(Data.textToNumbers(['1,234', '0,987', 'x']).values, [1.234, 0.987, null]);
  assert.deepStrictEqual([Data.textToNumbers(['1,250', 'x']).values, Data.textToNumbers(['1,250', 'x'], true).values], [[1250, null], [1.25, null]]);
});

test('a column that mixes two number formats is reported, and only its clear entries are converted', () => {
  const r = Data.textToNumbers(['1.234,5', '1,234.5', '1.250', '1,250', '7', 'x']);
  assert.deepStrictEqual([r.values, r.lost], [[1234.5, 1234.5, null, null, 7, null], 3]);
  const reason = (...v) => Data.nearlyNumeric([{ name: 'Y', type: 'text', values: v }]);
  assert.deepStrictEqual(reason('1.234,5', '1,234.5', '3', '4', '5'), [{ name: 'Y', entries: ['1.234,5', '1,234.5'] }]);
  assert.deepStrictEqual(reason('1.234,5', '2.500', '1.5', '4'), [{ name: 'Y', entries: ['1.5'] }]);
  assert.deepStrictEqual(reason('a', 'b', '3'), []);
});

test('saving as CSV keeps codes written with a decimal comma, and never changes a number', () => {
  const again = (...v) => { const a = Data.parseDelimited('L;Y\n' + v.map((x, i) => x + ';' + i).join('\n')); return [a.columns[0], Data.parseDelimited(Data.toCSV(a)).columns[0]]; };
  assert.deepStrictEqual(again('1,1', '1,10', '1,2')[1].texts, ['1.1', '1.10', '1.2']);
  for (const v of [['1.250', '1250', '980,5'], ['1,250', '1250', '980.5'], ['01', '1', '2,50']]) { const [a, b] = again(...v); assert.deepStrictEqual(b.values, a.values, v.join(' ')); }
});

test('response values copied from merged cells are reported until they are edited', () => {
  const XLSX = require('xlsx');
  const sheet = XLSX.utils.aoa_to_sheet([[], [null, 'T', 'Y'], [null, 'a', 5], [null, null, null], [], [null, 'a', 6], [null, 'b', 8], [null, 'b', 9]]);
  sheet['!merges'] = [XLSX.utils.decode_range('B3:B4'), XLSX.utils.decode_range('C3:C4')];
  const ds = Data.fromSheet(sheet, (s) => XLSX.utils.sheet_to_json(s, { header: 1, raw: true, defval: null, blankrows: true }));
  const col = (n) => ds.columns.find((c) => c.name === n);
  assert.strictEqual(ds.filledCells, 2);
  assert.deepStrictEqual([col('T').values, col('Y').values, col('Y').copied], [['a', 'a', 'a', 'b', 'b'], [5, 5, 6, 8, 9], [null, 5, null, null, null]]);
  assert.match(warns(analyze(ds, ['T'], 'Y'))[0], /^1 of the 5 values of Y were copied from merged cells/);
  col('Y').values[1] = 5.5; assert.deepStrictEqual(warns(analyze(ds, ['T'], 'Y')).filter((t) => /merged/.test(t)), []);
});

test('dates and times load as the numbers that the workbook stores, from every kind of file', () => {
  const XLSX = require('xlsx'), utc = (...a) => new Date(Date.UTC(...a)), read = (sheet) => Data.fromSheet(sheet, (s) => XLSX.utils.sheet_to_json(s, { header: 1, raw: true, defval: null, blankrows: true })).columns.map((c) => c.values);
  const Data1 = XLSX.utils.aoa_to_sheet([['Sown', 'Weighed', 'Y'], [utc(2026, 0, 15), utc(2026, 6, 1, 12), 1.5], [utc(1995, 9, 15), utc(2026, 2, 29, 6), 2]], { cellDates: true, UTC: true });
  for (const bookType of ['xlsx', 'ods', 'biff8']) {
    const file = XLSX.write({ SheetNames: ['Data1'], Sheets: { Data1 } }, { bookType, type: 'buffer' });
    assert.deepStrictEqual(read(XLSX.read(file, { type: 'buffer' }).Sheets.Data1), [[46037, 34987], [46204.5, 46110.25], [1.5, 2]], bookType);
  }
  const c = (v, z) => ({ t: typeof v === 'number' ? 'n' : 's', v, z });
  const merged = { '!ref': 'A1:B3', A1: c('Hour'), B1: c('Y'), A2: c(0.28125, 'HH:MM:SS'), B2: c(0.15, '0%'), B3: c(3, '0'), '!merges': [XLSX.utils.decode_range('A2:A3')] };
  assert.deepStrictEqual(read(merged), [[0.28125, 0.28125], [0.15, 3]]);
});

test('quotes inside a cell do not swallow the following rows', () => {
  const v = (t) => Data.parseDelimited(t).columns.map((c) => c.values);
  assert.deepStrictEqual(v('Trt\tY\n1/2" drip\t20\n1/2" drip\t21\n3/4" drip\t25\nnone\t9\n'), [['1/2" drip', '1/2" drip', '3/4" drip', 'none'], [20, 21, 25, 9]]);
  assert.deepStrictEqual(v('Trt\tY\n"big" pots\t20\n"small pots\t21\nnone\t9\n'), [['"big" pots', '"small pots', 'none'], [20, 21, 9]]);
  assert.deepStrictEqual(v('A,B\n"x, ""y""\nz",1\n "p" ,2\n'), [['x, "y"\nz', 'p'], [1, 2]]);
});

test('codes that read as the same number are flagged and can be restored', () => {
  const ds = Data.parseDelimited('Line,Y\n1.1,3\n1.10,4\n1.1,5\n1.10,6\n1.2,8\n1.2,9\n'), c = ds.columns[0];
  assert.deepStrictEqual(c.values, [1.1, 1.1, 1.1, 1.1, 1.2, 1.2]);
  assert.match(warns(analyze(ds, ['Line'], 'Y'))[0], /^Line: 1\.1, 1\.10 were read as the same number/);
  assert.deepStrictEqual(c.values.map((_, i) => Data.cellText(c, i)), ['1.1', '1.10', '1.1', '1.10', '1.2', '1.2']);
  assert.deepStrictEqual(Data.parseDelimited(Data.toCSV(ds)).columns[0].texts, c.texts);
  c.values[1] = 7; assert.strictEqual(Data.cellText(c, 1), '7', 'an edited cell does not get its old text back');
  assert.strictEqual(ds.columns[1].texts, undefined);
  assert.strictEqual(Data.cellText(Data.parseDelimited('Plot,Y\n01,3\n02,4\n').columns[0], 0), '01');
});

// ---------------- assumptions.js ----------------
// The reference values come from SciPy; the simulated p-values from an independent simulation in NumPy with 20 000 samples.
const checked = (ds, model, y, opt) => Assumptions.check(Anova.fitModel(ds, Anova.parseModel(model, ds.columns.map((c) => c.name)), y), opt);
test('assumption checks match reference values', () => {
  const crd = checked(example('crd_diets.csv'), ['Diet'], 'WeightGain');
  approx(crd.normal.W, 0.95144, 1e-5); approx(crd.normal.p, 0.3625, 2e-4);
  approx(crd.variances[0].F, 1.1132732870611863, 1e-10); assert.deepStrictEqual([crd.variances[0].df1, crd.variances[0].df2], [3, 17]);
  approx(crd.variances[0].p, 0.290, 0.03); approx(crd.outlier.p, 0.778, 0.03);
  const rcbd = checked(example('rcbd_cultivars.csv'), ['Block', 'Cultivar'], 'Yield');
  approx(rcbd.normal.W, 0.96292, 1e-5); approx(rcbd.normal.p, 0.4999, 2e-4);
  approx(rcbd.variances[0].p, 0.391, 0.03); approx(rcbd.variances[1].p, 0.276, 0.03);
  assert.deepStrictEqual(checked(example('rcbd_cultivars.csv'), ['Block', 'Cultivar'], 'Yield'), rcbd, 'the simulation is repeatable');
});

test('assumption checks find a typing error and unequal variances', () => {
  const ds = example('rcbd_cultivars.csv'), y = ds.columns.find((c) => c.name === 'Yield').values;
  y[10] *= 10;
  const typo = checked(ds, ['Block', 'Cultivar'], 'Yield');
  assert.strictEqual(typo.outlier.row, 11); assert.ok(typo.outlier.p < 0.01 && typo.outlier.z > 0);
  const text = (d, m, resp) => warns(Anova.analyze(d, Anova.parseModel(m, d.columns.map((c) => c.name)), resp, 'none', {}, { check: true })).join(' ');
  assert.match(text(ds, ['Block', 'Cultivar'], 'Yield'), /row 11 is far from the rest/); assert.doesNotMatch(text(ds, ['Block', 'Cultivar'], 'Yield'), /transformation/);
  y.unshift(null); ds.columns.forEach((c) => { if (c.values !== y) c.values.unshift(c.values[0]); });
  assert.strictEqual(checked(ds, ['Block', 'Cultivar'], 'Yield').outlier.row, 12, 'rows left out still count in the row number');
  const T = [], Y = [], dev = [-1.2, 0.7, -0.4, 1.1, 0.3, -0.5];
  ['a', 'b', 'c', 'd'].forEach((t, i) => dev.forEach((d) => { T.push(t); Y.push(20 + i + d * (t === 'd' ? 12 : 1)); }));
  assert.ok(checked(table({ T, Y }), ['T'], 'Y').variances[0].p < 0.01);
  assert.match(text(table({ T, Y }), ['T'], 'Y'), /the variance changes between levels of T.*A transformation of the response/);
});

test('assumption checks say when a design cannot be tested', () => {
  const two = checked(table({ B: ['1', '1', '2', '2', '3', '3', '4', '4'], T: ['a', 'b', 'a', 'b', 'a', 'b', 'a', 'b'], Y: [5, 7, 6, 9, 4, 5, 8, 9] }), ['B', 'T'], 'Y');
  assert.deepStrictEqual(two.variances.map((v) => v.testable), [false, false], 'two treatments in blocks have mirrored residuals');
  const T = [...'aaaabbbb'], levene = (Y) => { const v = checked(table({ T, Y }), ['T'], 'Y').variances[0]; return [v.F, v.p]; };
  assert.deepStrictEqual(levene([0, 1, 0, 1, 0, 1, 0, 1]), [0, 1]);
  assert.deepStrictEqual(levene([0.1, 0.4, 0.1, 0.4, 1.1, 1.4, 1.1, 1.4]), [0, 1], 'equal spreads that differ by rounding only');
  const apart = levene([1, 2, 1, 2, 10, 20, 10, 20]); assert.ok(apart[0] === Infinity && apart[1] < 0.01, 'spreads that are constant within each level but differ between them');
  assert.throws(() => checked(table({ T: ['a', 'b', 'c'], Y: [1, 2, 4] }), ['T'], 'Y'), /no degrees of freedom/);
  assert.throws(() => checked(table({ T: ['a', 'a', 'b', 'b'], Y: [1, 1, 2, 2] }), ['T'], 'Y'), /no error variation/);
});

test('assumption checks appear in the report only when asked for', () => {
  const ds = example('split_plot.csv'), model = Anova.parseModel(['Block', 'Tillage', 'error=Block*Tillage', 'Cultivar', 'Tillage*Cultivar'], ds.columns.map((c) => c.name));
  const off = Anova.analyze(ds, model, 'Yield', 'none', {}, {}).blocks, on = Anova.analyze(ds, model, 'Yield', 'none', {}, { check: true }).blocks;
  const at = on.findIndex((b) => b.text === 'Assumptions of the analysis of variance');
  assert.deepStrictEqual(on.slice(at, at + 4).map((b) => b.type), ['heading', 'table', 'chart', 'note']);
  assert.match(on[at + 3].text, /the other errors are not checked/);
  assert.deepStrictEqual([...on.slice(0, at), ...on.slice(at + 4)], off, 'the rest of the report is unchanged');
});

test('adjusted contrasts and regression handle single-estimable-level slices', () => {
  const ds = table({
    Block: ['B1', 'B1', 'B1', 'B1', 'B1', 'B1', 'B2', 'B2', 'B2', 'B2', 'B2', 'B2'],
    A: ['1', '1', '2', '2', '3', '3', '1', '1', '2', '2', '3', '3'],
    B: ['1', '2', '1', '2', '1', '2', '1', '2', '1', '2', '1', '2'],
    Y: [10, 12, 14, 15, 18, 20, 11, 13, 15, 16, 19, 21],
  });
  const fit = Anova.fitModel(ds, Anova.parseModel(['Block', 'A', 'B', 'A*B'], ['Block', 'A', 'B', 'Y']), 'Y');
  const res = Adjusted.adjustedMeans(fit, ['A', 'B'], Anova.cellStats(fit, ['A', 'B']));
  const oneEst = { ...res, cells: res.cells.map((c, i) => (i === 2 ? { ...c, adj: NaN } : c)) };
  const fam1 = Adjusted.family(oneEst, [2, 4]);
  const c1 = Adjusted.contrasts(fam1, [{ name: 'C', coefs: [0, 1] }])[0];
  assert.strictEqual(fam1.k, 1);
  assert.ok(Number.isNaN(c1.scheffeF) && Number.isNaN(c1.pScheffe));
});

test('type3SS matches Type I when balanced, is order-invariant when unbalanced, and flags empty cells', () => {
  const fb = example('factorial_blocks.csv');
  const fitBal = Anova.fitModel(fb, Anova.parseModel(['Block', 'Irrigation', 'Variety', 'Irrigation*Variety'], fb.columns.map((c) => c.name)), 'Biomass');
  const t3Bal = Anova.type3SS(fitBal);
  assert.strictEqual(t3Bal.aliased, false);
  fitBal.rows.forEach((r, i) => {
    approx(t3Bal.rows[i].ss, r.ss, 1e-9);
    approx(t3Bal.rows[i].F, r.F, 1e-9);
  });
  // Unbalanced RCBD: order-invariant and matches Adjusted Wald F
  const rcbd = table({
    Block: ['B1', 'B1', 'B1', 'B1', 'B2', 'B2', 'B2', 'B2', 'B3', 'B3', 'B3', 'B3', 'B4', 'B4', 'B4'],
    Trt: ['1', '2', '3', '4', '1', '2', '3', '4', '1', '2', '3', '4', '1', '2', '3'],
    Y: [20.4, 19.4, 20.3, 19.9, 23.5, 24.2, 24.6, 23.7, 31.1, 31.5, 30.6, 30.8, 39.8, 40.3, 39.9],
  });
  const t3a = Anova.type3SS(Anova.fitModel(rcbd, Anova.parseModel(['Block', 'Trt'], ['Block', 'Trt', 'Y']), 'Y'));
  const t3b = Anova.type3SS(Anova.fitModel(rcbd, Anova.parseModel(['Trt', 'Block'], ['Block', 'Trt', 'Y']), 'Y'));
  approx(t3a.rows[1].ss, 0.22, 1e-9);
  approx(t3a.rows[1].F, t3b.rows[0].F, 1e-9);
  approx(t3a.rows[0].F, t3b.rows[1].F, 1e-9);
  const rep = Anova.analyze(rcbd, Anova.parseModel(['Block', 'Trt'], ['Block', 'Trt', 'Y']), 'Y', 'none', {});
  assert.ok(rep.blocks.some((b) => b.title && /Type III sums of squares/.test(b.title)));
  // Unbalanced factorial with large Y offset matches Adjusted Wald F on main effects
  const fac = table({
    A: ['1', '1', '1', '1', '1', '1', '2', '2', '2', '2', '2', '2', '1', '1', '1', '2', '2'],
    B: ['x', 'y', 'z', 'x', 'y', 'z', 'x', 'y', 'z', 'x', 'y', 'z', 'x', 'y', 'z', 'x', 'y'],
    Y: [10, 14, 19, 12, 13, 21, 15, 18, 22, 16, 20, 24, 11, 15, 20, 17, 19].map((v) => v + 1e6),
  });
  const fitF = Anova.fitModel(fac, Anova.parseModel(['A', 'B', 'A*B'], ['A', 'B', 'Y']), 'Y');
  const t3F = Anova.type3SS(fitF);
  assert.strictEqual(t3F.aliased, false);
  const adjA = Adjusted.family(Adjusted.adjustedMeans(fitF, ['A'], Anova.cellStats(fitF, ['A'])), [0, 1]);
  approx(t3F.rows[0].F, adjA.F.F, 1e-8);
  // Empty cell flags aliased and suppresses table in report
  const facEmp = { columns: fac.columns.map((c) => ({ ...c, values: c.values.filter((_, i) => !(fac.columns[0].values[i] === '2' && fac.columns[1].values[i] === 'z')) })) };
  const empRep = Anova.analyze(facEmp, Anova.parseModel(['A', 'B', 'A*B'], ['A', 'B', 'Y']), 'Y', 'none', {});
  assert.ok(empRep.blocks.some((b) => b.type === 'note' && /no data/.test(b.text)));
  assert.ok(!empRep.blocks.some((b) => b.title && /Type III sums of squares/.test(b.title)));
  // Duplicate / redundant model terms emit a distinct note instead of blaming missing data
  const dupRep = Anova.analyze(rcbd, Anova.parseModel(['Block', 'Trt', 'Trt'], ['Block', 'Trt', 'Y']), 'Y', 'none', {});
  assert.ok(dupRep.blocks.some((b) => b.type === 'note' && /duplicate or redundant terms \(Trt\)/.test(b.text)));
  assert.ok(!dupRep.blocks.some((b) => b.type === 'note' && /no data/.test(b.text)));
  const nestRep = Anova.analyze(fac, Anova.parseModel(['A', 'B', 'A*B', 'A(B)'], ['A', 'B', 'Y']), 'Y', 'none', {});
  assert.ok(nestRep.blocks.some((b) => b.type === 'note' && /duplicate or redundant terms \(A\(B\)\)/.test(b.text)));
  const nested = Anova.type3SS(Anova.fitModel(fac, Anova.parseModel(['A', 'B', 'A(B)'], ['A', 'B', 'Y']), 'Y')); // beside A and B, A(B) is their interaction
  assert.strictEqual(nested.aliased, false);
  nested.rows.forEach((r, i) => { assert.strictEqual(r.df, t3F.rows[i].df); approx(r.F, t3F.rows[i].F, 1e-8); });
  const selfRep = Anova.analyze(rcbd, Anova.parseModel(['Block', 'Trt', 'Trt*Trt'], ['Block', 'Trt', 'Y']), 'Y', 'none', {});
  assert.ok(selfRep.blocks.some((b) => b.type === 'note' && /duplicate or redundant terms \(Trt\*Trt\)/.test(b.text)));
});

test('type3SS keeps every source whole when simpler effects are left out of the model', () => {
  // factorial_blocks.csv without five plots. Reference: SAS's definition of type III functions, worked out separately in NumPy.
  const lost = [1, 6, 14, 20, 33], full = example('factorial_blocks.csv');
  const ds = table(Object.fromEntries(full.columns.map((c) => [c.name, c.values.filter((_, i) => !lost.includes(i))])));
  const block = ['Block', 2, 4.139505564238618], error = 3.1588129084967322;
  for (const [model, expected] of [
    [['Block', 'Irrigation', 'Variety', 'Irrigation*Variety'], [block, ['Irrigation', 2, 77.32589587835594], ['Variety', 3, 46.44271313332097], ['Irrigation*Variety', 6, 2.7953395196278445]]],
    [['Block', 'Irrigation*Variety'], [block, ['Irrigation*Variety', 11, 29.578315091172435]]],
    [['Block', 'Variety(Irrigation)'], [block, ['Variety(Irrigation)', 11, 29.578315091172435]]],
    [['Block', 'Irrigation', 'Irrigation*Variety'], [block, ['Irrigation', 2, 77.32589587835594], ['Irrigation*Variety', 9, 18.149905471527447]]],
    [['Irrigation*Variety', 'Variety', 'Block'], [['Irrigation*Variety', 8, 21.591727001637448], ['Variety', 3, 46.44271313332097], block]],
  ]) {
    const { blocks } = analyze(ds, model, 'Biomass'), t = blocks.find((b) => /^Type III sums of squares \(/.test(b.title || ''));
    expected.forEach(([label, df, F], i) => {
      assert.deepStrictEqual(t.rows[i].slice(0, 2), [label, df], model.join(', '));
      approx(t.rows[i][4], F, 1e-9);
      approx(t.rows[i][3] / t.rows[i][4], error, 1e-9); // the F test uses the error printed below it
    });
    approx(t.rows[expected.length][3], error, 1e-9);
  }
  // sources that share a factor, and the same source twice
  const fit = (model) => Anova.type3SS(Anova.fitModel(ds, Anova.parseModel(model, ds.columns.map((c) => c.name)), 'Biomass'));
  assert.deepStrictEqual(fit(['Block*Irrigation', 'Irrigation*Variety']).rows.map((r) => r.df), [6, 9]);
  assert.strictEqual(fit(['Block', 'Irrigation*Variety', 'Variety*Irrigation']).aliased, true);
});

// ---------------- extra.js ----------------
test('dunnett matches exact 2D Gauss-Legendre, k=2 t test, and zero-MSE edge case', () => {
  const groups = [
    { label: 'C', values: [10, 12, 11, 13] },
    { label: 'T1', values: [14, 15, 16, 15] },
    { label: 'T2', values: [11, 13, 12, 12, 14] },
    { label: 'T3', values: [18, 19, 17] },
  ];
  const r = Extra.dunnett(groups, 'C', 0.05);
  // Reference values from 128x160 Gauss-Legendre integration in scipy
  approx(r.dCrit, 2.6845665560568137, 1e-8);
  approx(r.comparisons[0].t, 4.550189595183114, 1e-12);
  approx(r.comparisons[0].pAdj, 0.00180439361852858, 1e-8);
  approx(r.comparisons[1].t, 1.2333396776895575, 1e-12);
  approx(r.comparisons[1].pAdj, 0.491786238077876, 1e-8);
  approx(r.comparisons[2].t, 7.823505829279135, 1e-12);
  approx(r.comparisons[2].pAdj, 1.32021591648908e-5, 1e-5);
  approx(Extra.qDunnett(0.95, [Math.SQRT1_2, Math.SQRT1_2, Math.SQRT1_2], 12), 2.6828700628374285, 1e-8);
  approx(Extra.pDunnett(2.5, [Math.SQRT1_2], 12, true), 2 * Dist.pt(-2.5, 12), 1e-9);
  const z = Extra.dunnett([{ label: 'C', values: [5, 5] }, { label: 'Same', values: [5, 5] }, { label: 'Diff', values: [7, 7] }], 'C', 0.05);
  assert.strictEqual(z.comparisons[0].pAdj, 1);
  assert.strictEqual(z.comparisons[0].significant, false);
  assert.strictEqual(z.comparisons[1].pAdj, 0);
  assert.strictEqual(z.comparisons[1].significant, true);
  // k=2 Dunnett matches two-sided pooled t test (unequal group sizes)
  const g2 = [{ label: 'C', values: [10, 12, 11, 13] }, { label: 'T', values: [14, 15, 16] }];
  const d2 = Extra.dunnett(g2, 'C', 0.05);
  const c2 = d2.comparisons[0];
  approx(d2.dCrit, Dist.qt(0.975, 5), 1e-8);
  approx(c2.pAdj, 2 * Dist.pt(-Math.abs(c2.t), 5), 1e-8);
  approx(c2.ciLow, c2.diff - Dist.qt(0.975, 5) * c2.se, 1e-8);
  approx(c2.ciHigh, c2.diff + Dist.qt(0.975, 5) * c2.se, 1e-8);
  assert.throws(() => Extra.dunnett([{ label: 'C', values: [1, 2] }], 'C'));
});

test('the Dunnett distribution matches independent integration, for few or many comparisons', () => {
  // [value, correlations, DF, P(largest |t| > value)] from Gauss-Legendre integration in NumPy with 40 nodes per panel
  for (const [d, lambdas, df, p] of [
    [12, Array(9).fill(Math.SQRT1_2), 1, 0.11032831068729841], [3.1, Array(20).fill(Math.SQRT1_2), 60, 0.039099751273730825],
    [3.1, Array(99).fill(Math.SQRT1_2), 400, 0.08990103153636857], [3.1, Array(6).fill(Math.sqrt(10 / 11)), 5, 0.052004613406412464],
    [2.3, [0.3, 0.5, 0.7, 0.85, 0.2], 3.7, 0.2665309329346118],
  ]) {
    approx(Dist.pdunnett(d, lambdas, df, true), p, 1e-10);
    approx(Dist.qdunnett(1 - p, lambdas, df), d, 1e-8);
  }
  for (const df of [1, 4.5, 30]) approx(Dist.pdunnett(2.2, [0.4], df, true), 2 * Dist.pt(-2.2, df), 1e-12); // one comparison is a t test
  assert.deepStrictEqual([Dist.pdunnett(2.2, [0.5, NaN], 9, true), Dist.qdunnett(0.95, [0.5, NaN], 9)], [NaN, NaN]);
  const s = Date.now(); Extra.dunnett(Array.from({ length: 100 }, (_, i) => ({ label: 't' + i, values: [i % 7, i % 5 + 1, i % 3 + 2] })), 't0');
  assert.ok(Date.now() - s < 5000, '100 treatments took ' + (Date.now() - s) + ' ms'); // it was 4 minutes
});

test('Dunnett in the analysis of variance uses the error of the source', () => {
  // Reference: least squares in NumPy and direct integration of the largest |t|
  const get = (blocks) => ({ kv: Object.fromEntries(blocks.filter((b) => b.type === 'kv').at(-1).rows), rows: blocks.filter((b) => b.type === 'table').at(-1).rows });
  const doses = example('doses.csv'), a = get(analyze(doses, ['Block', 'Dose'], 'Yield', { 1: [{ test: 'dunnett', alpha: 0.05, control: '0' }] }).blocks);
  assert.deepStrictEqual([a.kv.Control, a.kv['Error degrees of freedom'], a.rows[0].slice(0, 2), a.rows[0].slice(3)], ['0', 12, ['0', 4], ['', '', '', '', '', '', '']]);
  approx(a.kv['Error mean square (Error)'], 0.06706583333333328, 1e-12); approx(a.kv['Critical |t| (Dunnett)'], 2.807082618748634, 1e-9);
  [[1.1525, 6.293688863806946, 0.0001421767268810244], [2.105, 11.495197447560624, 2.8529926145141045e-7], [2.3775, 12.983293079133196, 7.343168039026481e-8], [2.5675, 14.02086434518379, 3.081679492983731e-8]].forEach(([diff, t, p], i) => {
    const r = a.rows[i + 1]; approx(r[3], diff, 1e-12); approx(r[5], t, 1e-9); approx(r[6] / p, 1, 1e-6); assert.strictEqual(r[7], 'yes');
    approx(r[8], diff - 2.807082618748634 * 0.1831199515800139, 1e-9); approx(r[9], diff + 2.807082618748634 * 0.1831199515800139, 1e-9);
  });
  // lost plots: adjusted means, each comparison with its own standard error. With two comparisons the correlation (0.395) is kept exactly.
  const lost = table({ Block: '1112233445566'.split(''), Trt: 'abcababacbcab'.split(''), Y: [10, 13, 12, 12, 16, 15, 17, 14, 17, 18, 15, 11, 16] });
  const run = (control, ds = lost) => analyze(ds, ['Block', 'Trt'], 'Y', { 1: [{ test: 'dunnett', alpha: 0.05, control }] }).blocks, b = get(run('a'));
  approx(b.kv['Critical |t| (Dunnett)'], 3.0540996768969713, 1e-8);
  [['b', 3.7777777777777777, 0.5954560447544116, 0.0026071383964275064, 'yes'], ['c', 2.088888888888887, 0.7531989391756394, 0.0688397112928036, 'no']].forEach(([level, diff, se, p, sig], i) => {
    const r = b.rows[i + 1]; assert.strictEqual(r[0], level); approx(r[4], diff, 1e-9); approx(r[5], se, 1e-9); approx(r[7], p, 1e-8); assert.strictEqual(r[8], sig);
  });
  // a control that is not there, or whose mean cannot be adjusted because of an empty cell
  assert.ok(warns({ blocks: run('z') }).includes('Control level "z" not found.'));
  const empty = table({ A: '11111122223333'.split(''), B: 'xyzxyzxyxyxyzx'.split(''), Y: [1, 2, 4, 2, 3, 4, 3, 5, 4, 5, 6, 8, 9, 7] });
  const noControl = (control) => warns(analyze(empty, ['A', 'B', 'A*B'], 'Y', { 0: [{ test: 'dunnett', alpha: 0.05, control }] })).filter((t) => /for the control/.test(t));
  assert.deepStrictEqual([noControl('1').length, noControl('2')], [0, ['No adjusted mean can be calculated for the control (2), so the other levels cannot be compared with it.']]);
  // the stand-alone test says what it leaves out
  assert.ok(Extra.dunnettReport(doses, 'Dose', ['Yield'], '0', 0.05).some((x) => x.type === 'note' && /ignores blocks and other factors/.test(x.text)));
});

test('Dunnett compares within each level of the other factor, with the variance of the unfolding', () => {
  const ds = example('split_plot.csv'), model = ['Block', 'Tillage', 'error=Block*Tillage', 'Cultivar', 'Tillage*Cultivar'];
  const op = { test: 'dunnett', alpha: 0.05, control: 'Conventional', unfold: 'Tillage', complex: { use: true, auto: true } };
  const { blocks } = analyze(ds, model, 'Yield', { 4: [op] }), tables = blocks.filter((b) => b.type === 'table' && b.columns.includes('Difference from control'));
  assert.strictEqual(tables.length, 2);
  const kv = Object.fromEntries(blocks.filter((b) => b.type === 'kv').at(-1).rows); // [MS(error 1) + MS(error 2)] / 2, with Satterthwaite's 8 DF
  assert.strictEqual(kv['Error degrees of freedom'], 8); approx(kv['Critical |t| (Dunnett)'], 2.6728, 1e-4);
  for (const t of tables) assert.deepStrictEqual(t.rows.map((r) => r[0]), ['Conventional', 'Minimum', 'No-till']);
  // several errors and lost plots: each comparison has its own DF
  const lost = table(Object.fromEntries(ds.columns.map((c) => [c.name, c.values.filter((_, i) => i !== 2 && i !== 13)])));
  const t = analyze(lost, model, 'Yield', { 4: [op] }).blocks.filter((b) => b.type === 'table').at(-2);
  assert.ok(t.columns.includes('DF') && t.rows[1][t.columns.indexOf('DF')] !== t.rows[2][t.columns.indexOf('DF')]);
});

test('kruskalWallis matches SciPy with ties and handles identical values', () => {
  const r = Extra.kruskalWallis([
    { label: 'A', values: [1, 2, 2, 3] },
    { label: 'B', values: [2, 3, 4, 5, 5] },
    { label: 'C', values: [6, 6, 7, 8] },
  ], 0.05);
  approx(r.H, 9.567226890756304, 1e-12);
  approx(r.p, 0.008365715231092275, 1e-12);
  assert.strictEqual(r.df, 2);
  assert.strictEqual(r.pairs.length, 3);
  assert.ok(r.pairs.every((p) => p.pAdj >= p.p - 1e-15 && p.pAdj <= 1));
  const flat = Extra.kruskalWallis([{ label: 'A', values: [4, 4] }, { label: 'B', values: [4, 4] }]);
  assert.strictEqual(flat.H, 0);
  assert.strictEqual(flat.p, 1);
});

test('friedman matches SciPy with ties and drops incomplete blocks', () => {
  const r = Extra.friedman(['T1', 'T2', 'T3'], [
    [1, 2, 3],
    [2, 2, 4],
    [3, 4, 4],
    [4, 5, 6],
    [5, 6, 7],
    [8, NaN, 9],
  ], 0.05);
  approx(r.chi2, 9.0, 1e-12);
  approx(r.p, 0.011108996538242256, 1e-12);
  assert.strictEqual(r.b, 5);
  assert.strictEqual(r.dropped, 1);
  assert.strictEqual(r.pairs.length, 3);
  const flat = Extra.friedman(['T1', 'T2'], [[2, 2], [5, 5]]);
  assert.strictEqual(flat.chi2, 0);
  assert.strictEqual(flat.p, 1);
  assert.strictEqual(flat.pairs[0].z, 0);
  assert.strictEqual(flat.pairs[0].p, 1);
  assert.strictEqual(flat.pairs[0].pAdj, 1);
  // k=2 with ties: tie-adjusted post-hoc SE satisfies Z^2 == chi2 and p == Friedman p
  const tied2 = Extra.friedman(['T1', 'T2'], [[1, 2], [2, 2], [3, 4], [5, 6], [7, 7], [8, 9]], 0.05);
  approx(tied2.pairs[0].z ** 2, tied2.chi2, 1e-12);
  approx(tied2.pairs[0].p, tied2.p, 1e-12);
});

test('extra report builders remove duplicate h2, annotate CIs/bars/alpha, and note averaged Friedman duplicates', () => {
  const ds = table({
    Block: ['B1', 'B1', 'B1', 'B1', 'B2', 'B2', 'B2', 'B3', 'B3', 'B3', 'B4', 'B4'],
    Trt: ['C', 'C', 'A', 'B', 'C', 'A', 'B', 'C', 'A', 'B', 'C', 'A'],
    Y: [10, 12, 14, 18, 11, 15, 19, 12, 16, 20, 13, 17],
  });
  // Friedman report: duplicate (B1, C) averaged note; B4 incomplete so left out; no redundant h2; table alpha/sigCols
  const fr = Extra.friedmanReport(ds, 'Block', 'Trt', ['Y'], 0.01);
  assert.strictEqual(fr[0].type, 'heading');
  assert.strictEqual(fr[0].level, 2);
  assert.strictEqual(fr[0].text, 'Y by Trt (blocks: Block)');
  assert.ok(fr.some((b) => b.type === 'note' && /1 block × treatment cell\(s\) had duplicate observations and were averaged/.test(b.text)));
  const frPair = fr.find((b) => b.type === 'table' && /Pairwise rank comparisons/.test(b.title));
  assert.strictEqual(frPair.alpha, 0.01);
  assert.deepStrictEqual(frPair.noSigCols, [3]);
  assert.deepStrictEqual(frPair.sigCols, [4]);
  // No duplicate note when only an incomplete block has duplicates
  const dsIncDup = table({
    Block: ['B1', 'B1', 'B2', 'B2', 'B3', 'B3'],
    Trt: ['A', 'B', 'A', 'B', 'A', 'A'],
    Y: [1, 2, 3, 4, 5, 6],
  });
  const frInc = Extra.friedmanReport(dsIncDup, 'Block', 'Trt', ['Y'], 0.05);
  assert.ok(!frInc.some((b) => b.type === 'note' && /duplicate observations/.test(b.text)));
  // Dunnett report: no redundant h2, confidence level in CI headers, alpha passed, chart legend keeps Mean ± SE
  const dn = Extra.dunnettReport(ds, 'Trt', ['Y'], 'C', 0.01);
  assert.deepStrictEqual([dn[0].type, dn[0].text], ['note', Extra.dunnettNote()]); // it holds for every response
  assert.strictEqual(dn[1].level, 2);
  assert.strictEqual(dn[1].text, 'Y by Trt');
  const dnTbl = dn.find((b) => b.type === 'table');
  assert.strictEqual(dnTbl.alpha, 0.01);
  assert.deepStrictEqual(dnTbl.sigCols, [8]);
  assert.ok(dnTbl.columns.includes('Lower 99% CI') && dnTbl.columns.includes('Upper 99% CI'));
  const dnChart = dn.find((b) => b.type === 'chart');
  assert.strictEqual(dnChart.spec.legend[0].label, 'Mean ± SE');
  // Kruskal–Wallis report: no redundant h2, alpha/noSigCols/sigCols on Dunn table
  const kw = Extra.kruskalReport(ds, 'Trt', ['Y'], 0.1);
  assert.strictEqual(kw[0].level, 2);
  assert.strictEqual(kw[0].text, 'Y by Trt');
  const kwPair = kw.find((b) => b.type === 'table' && /Dunn/.test(b.title));
  assert.strictEqual(kwPair.alpha, 0.1);
  assert.deepStrictEqual(kwPair.noSigCols, [3]);
  assert.deepStrictEqual(kwPair.sigCols, [4]);
  // Means chart report: no redundant h2, bar type in caption and Lower/Upper headers
  for (const [bar, alpha, title, lo, hi] of [
    ['se', 0.05, 'Mean ± SE', 'Lower (±SE)', 'Upper (±SE)'],
    ['sd', 0.05, 'Mean ± SD', 'Lower (±SD)', 'Upper (±SD)'],
    ['ci', 0.01, 'Mean ± 99% CI', 'Lower 99% CI', 'Upper 99% CI'],
  ]) {
    const mc = Extra.meansChartReport(ds, 'Trt', ['Y'], bar, alpha);
    assert.strictEqual(mc[0].level, 2);
    assert.strictEqual(mc[0].text, 'Y by Trt');
    const mcTbl = mc.find((b) => b.type === 'table');
    assert.strictEqual(mcTbl.title, title);
    assert.strictEqual(mcTbl.columns[5], lo);
    assert.strictEqual(mcTbl.columns[6], hi);
  }
});

test('correlation matches SciPy Pearson and Spearman with ties and missing pairs', () => {
  const cols = [
    { name: 'X', values: [1, 2, 2, 4, 5, 6, NaN] },
    { name: 'Y', values: [2, 3, 5, 4, 7, 8, 9] },
    { name: 'C', values: [3, 3, 3, 3, 3, 3, 3] },
  ];
  const pear = Extra.correlation(cols, 'pearson');
  approx(pear.matrix[0][1], 0.8927254132852838, 1e-12);
  approx(pear.pairs[0].p, 0.0166445062055658, 1e-12);
  assert.strictEqual(pear.pairs[0].n, 6);
  assert.ok(Number.isNaN(pear.matrix[0][2]));
  const spear = Extra.correlation(cols, 'spearman');
  approx(spear.matrix[0][1], 0.898645105261295, 1e-12);
  approx(spear.pairs[0].p, 0.014888622005580348, 1e-12);
  assert.throws(() => Extra.correlation([cols[0]]));
});

test('meansSummary computes SE, SD, and CI intervals and handles n=1', () => {
  const gs = [{ label: 'A', values: [2, 4, 6] }, { label: 'B', values: [5] }];
  const se = Extra.meansSummary(gs, 'se');
  approx(se.points[0].mean, 4, 1e-12);
  approx(se.points[0].sd, 2, 1e-12);
  approx(se.points[0].se, 2 / Math.sqrt(3), 1e-12);
  approx(se.points[0].hi - se.points[0].lo, 4 / Math.sqrt(3), 1e-12);
  assert.ok(Number.isNaN(se.points[1].lo));
  assert.ok(Number.isNaN(se.points[1].hi));
  const sd = Extra.meansSummary(gs, 'sd');
  approx(sd.points[0].hi - sd.points[0].lo, 4, 1e-12);
  assert.ok(Number.isNaN(sd.points[1].lo) && Number.isNaN(sd.points[1].hi));
  const ci = Extra.meansSummary(gs, 'ci', 0.05);
  approx(ci.points[0].hi, 4 + Dist.qt(0.975, 2) * (2 / Math.sqrt(3)), 1e-12);
  assert.ok(Number.isNaN(ci.points[1].lo) && Number.isNaN(ci.points[1].hi));
  const empty = Extra.meansSummary([{ label: 'Z', values: [] }], 'se');
  assert.ok(Number.isNaN(empty.points[0].mean) && Number.isNaN(empty.points[0].lo) && Number.isNaN(empty.points[0].hi));
});

test('kernelReport translates kernel and bandwidth labels in PT', () => {
  I18N.add('pt', JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'i18n_src', 'pt.json'), 'utf8')));
  const ptDict = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'i18n_src', 'pt.json'), 'utf8'));
  const prev = I18N.lang;
  // Use custom Portuguese label entries to verify T(...) wrapping even for formulas
  I18N.add('pt', { ...ptDict, 'Gaussian: K(u) = exp(−u²/2)/√(2π)': 'Gaussiano: K(u) = exp(−u²/2)/√(2π)', 'h2 = 1.06 · S · n^(−1/5)': 'REGRA_H2_PT' });
  try {
    I18N.setLang('pt');
    const blocks = Rep.kernelReport('Y', [1, 2, 3, 4, 5, 6], { kernel: 'gaussian', hChoice: 'h2' });
    const kv = Object.fromEntries(blocks.find((b) => b.type === 'kv').rows.map(([k, v]) => [k, v]));
    const tbl = blocks.find((b) => b.type === 'table');
    assert.strictEqual(kv[I18N.t('Kernel')], 'Gaussiano: K(u) = exp(−u²/2)/√(2π)');
    assert.strictEqual(kv[I18N.t('Bandwidth rule')], 'REGRA_H2_PT');
    assert.ok(tbl.rows.some((r) => r[0] === 'REGRA_H2_PT'));
    assert.ok(tbl.rows.some((r) => r[0] === ptDict['h4 = 0.79 · R · n^(−1/5) (R = interquartile range)']));
  } finally {
    I18N.setLang(prev);
  }
});

test('bootstrapMCP control table sets alpha and sigCols', () => {
  const ds = table({ Trt: ['C', 'C', 'C', 'A', 'A', 'A', 'B', 'B', 'B'], Y: [1, 1.1, 0.9, 5, 5.1, 4.9, 1.2, 1.0, 1.1] });
  const blocks = Rep.bootstrapMCP(ds, 'Trt', ['Y'], { method: 'control', alpha: 0.01, B: 200, control: 'C' });
  const tbl = blocks.find((b) => b.type === 'table');
  assert.strictEqual(tbl.alpha, 0.01);
  assert.deepStrictEqual(tbl.sigCols, [4]);
});

test('Anova.redundantTerms names each source that repeats an earlier one, once', () => {
  const ds = table({
    Block: ['B1', 'B1', 'B1', 'B2', 'B2', 'B2'],
    Trt: ['T1', 'T2', 'T3', 'T1', 'T2', 'T3'],
    Y: [1, 2, 3, 2, 3, 4],
  });
  const fitDup = Anova.fitModel(ds, Anova.parseModel(['Block', 'Trt', 'Trt', 'Trt'], ['Block', 'Trt', 'Y']), 'Y');
  assert.deepStrictEqual(Anova.redundantTerms(fitDup), ['Trt']);
  const fitNest = Anova.fitModel(
    table({ A: ['a1', 'a1', 'a2', 'a2'], B: ['b1', 'b2', 'b1', 'b2'], Y: [1, 2, 3, 4] }),
    Anova.parseModel(['A', 'B', 'A(B)', 'B(A)'], ['A', 'B', 'Y']),
    'Y'
  );
  assert.deepStrictEqual(Anova.redundantTerms(fitNest), ['B(A)']);
});

// ---------------- data without error variation ----------------
// Rounding must not count as an effect: every answer below is known exactly.
const fill = (n, v) => new Array(n).fill(v);
const PART = { type1: true, type2: true, partialR2: true };
const none = (r, msg) => { assert.strictEqual(r.p, 1, `${msg}: p = ${r.p}`); assert.strictEqual(r.F ?? r.t, 0, `${msg}: F or t`); if ('estimate' in r) assert.strictEqual(r.estimate, 0, `${msg}: estimate`); };

test('the mean of equal values is that value, and their variance is 0', () => {
  for (const v of [70.03, 77.3, 27.106, 0.1, 1e-7, 123456.789]) for (const n of [3, 7, 10, 49, 1000]) {
    assert.strictEqual(LinAlg.mean(fill(n, v)), v);
    const s = Desc.summary(fill(n, v));
    assert.strictEqual(s.mean, v); assert.strictEqual(s.variance, 0); assert.strictEqual(Desc.tTestOne(fill(n, v), v).p, 1);
  }
  const col = (name, values) => ({ name, type: 'numeric', values });
  assert.ok(Number.isNaN(Extra.correlation([col('X', [1, 2, 3, 4, 5, 6, 7]), col('C', fill(7, 70.03))]).pairs[0].r));
});

test('regression: a constant response has no effects', () => {
  for (const c of [77.3, 17.52, 52.946, 13.654, 66.17]) for (const n of [9, 14, 26]) {
    const X = Array.from({ length: n }, (_, i) => 1.5 * i + (i % 3)), Z = Array.from({ length: n }, (_, i) => (i * 7) % 11), ds = table({ X, Z, C: fill(n, c) });
    const r = Reg.regression(ds, ['X', 'Z', 'X^2'], 'C', PART), at = `y = ${c}, n = ${n}`;
    none(r.anova[0], at); r.coefs.slice(1).forEach((q) => none(q, at + ' ' + q.label)); r.type1.forEach((q) => none(q, at)); r.type2.forEach((q) => none(q, at));
    assert.strictEqual(r.coefs[0].p, 0); approx(r.coefs[0].estimate, c); assert.ok(Number.isNaN(r.r2));
    for (const method of ['stepwise', 'forward', 'backward']) assert.deepStrictEqual(Reg.selection(ds, ['X', 'Z', 'X^2'], 'C', { method, alphaIn: 0.15, alphaOut: 0.15 }).finalTerms, []);
  }
});

test('regression: only the terms of an exact line have an effect', () => {
  for (const [X, a, b] of [[[1, 2, 3, 4, 5, 6, 7], 0, 2], [[0.5, 1.7, 3.1, 4.4, 6, 8.3, 9.9], 36, -0.79], [[2015, 2016, 2017, 2018, 2019, 2020, 2021], 0, 1.49], [[2015, 2016, 2017, 2018, 2019, 2020, 2021], 20.7, 1.49]]) {
    const ds = table({ X, Z: [3, 1, 4, 1, 5, 9, 2], L: X.map((x) => +(a + b * x).toFixed(6)) });
    for (const other of ['Z', 'X^2']) {
      const r = Reg.regression(ds, ['X', other], 'L', PART), at = `${a} + ${b}·X, with ${other}`;
      assert.strictEqual(r.anova[0].p, 0, at); approx(r.r2, 1); assert.strictEqual(r.coefs[1].p, 0, at); approx(r.coefs[1].estimate, b, 1e-6);
      if (a) assert.strictEqual(r.coefs[0].p, 0, at); else none(r.coefs[0], at + ', intercept');
      none(r.coefs[2], at); none(r.type1[1], at); none(r.type2[1], at); assert.strictEqual(r.type1[0].p, 0); assert.strictEqual(r.type2[0].p, 0);
    }
    for (const method of ['stepwise', 'forward', 'backward']) assert.deepStrictEqual(Reg.selection(ds, ['X', 'Z', 'X*Z'], 'L', { method, alphaIn: 0.15, alphaOut: 0.15 }).finalTerms, ['X']);
  }
});

test('equal replicates: contrasts and polynomials find the effects that exist, and no others', () => {
  const err = { mse: 0, df: 12 }, items = (xs, f) => xs.map((x, i) => ({ x, label: String(x), mean: f(x, i), n: 4 }));
  for (const c of [74.3, 63.3, 88.6]) {
    const flat = items([0, 50, 100, 150], () => c);
    for (const q of Anova.contrasts(flat, [{ name: 'C1', coefs: [3, -1, -1, -1] }, { name: 'C2', coefs: [0.5, 0.5, -1, 0] }], err)) { assert.strictEqual(q.estimate, 0); assert.strictEqual(q.pT, 1); assert.strictEqual(q.pScheffe, 1); }
    assert.strictEqual(Anova.contrasts(items([1, 2, 3, 4], (x) => c + x / 10), [{ name: 'C1', coefs: [1, 0, 0, -1] }], err)[0].pT, 0);
  }
  for (const xs of [[0, 50, 100, 150, 200], [2015, 2016, 2017, 2018, 2019, 2020], [1500, 1520, 1540, 1560, 1580], [0.1, 0.2, 0.35, 0.5, 0.8]]) for (const c of [34.14, 74.3, 20.7]) for (const degree of [0, 1, 2]) {
    const { table: rows, models } = Anova.regressionOnLevels(items(xs, (x) => +(c + (degree ? 1.94 * (x - xs[0]) ** degree : 0)).toFixed(8)), [1, 2, 3], err), at = `X from ${xs[0]}, c = ${c}, degree ${degree}`;
    rows.slice(0, -1).forEach((r, j) => { if (r.df > 0 && j >= degree) none(r, `${at}: ${r.label}`); });
    if (degree) { assert.strictEqual(rows[degree - 1].p, 0, at); approx(models[degree - 1].r2, 1); assert.strictEqual(models[degree - 1].coefs[degree].p, 0, at); } else assert.ok(Number.isNaN(models[0].r2));
    models.slice(degree).forEach((m) => { const last = m.coefs[m.coefs.length - 1]; if (!last.aliased) none(last, `${at}: ${last.term}`); });
  }
});

test('bootstrap: groups of equal values share a letter whatever their sizes', () => {
  for (const c of [27.106, 31.737, 0.7]) {
    const groups = (v) => v.map((x, i) => ({ label: 'g' + i, values: fill(2 + i * 3, x) }));
    for (const method of ['tukey', 'snk', 'scottknott']) {
      assert.deepStrictEqual(Des.bootstrapMCP(groups([c, c, c, c]), { method, B: 50 }).rows.map((r) => r.letters), ['a', 'a', 'a', 'a'], method);
      assert.strictEqual(new Set(Des.bootstrapMCP(groups([c, c + 1, c]), { method, B: 50 }).rows.map((r) => r.letters)).size, 2, method);
    }
    assert.ok(Des.bootstrapMCP(groups([c, c, c]), { method: 'control', control: 'g1', B: 50 }).comparisons.every((x) => x.pAdj === 1 && !x.significant));
  }
});

test('with error variation, a small sum of squares is kept as it is', () => {
  // X^4 on years is nearly a combination of the lower powers, so its rounding is large. What the terms leave must still be shown.
  const noise = [0.3, -0.2, 0.1, 0.4, -0.5, 0.2, -0.1, -0.2], years = [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022];
  const deviation = (origin) => Anova.regressionOnLevels(years.map((x, i) => ({ x: x - origin, label: String(x), n: 3, mean: 50 + 5 * (x - 2018) ** 4 + noise[i] })), [1, 2, 3, 4], { mse: 0.01, df: 16 }).table[4];
  assert.strictEqual(deviation(0).df, 3); approx(deviation(2018).ss, 1.6049, 1e-4); approx(deviation(0).ss, deviation(2018).ss, 0.2); assert.ok(deviation(0).p < 1e-6);
});

// ---------------- all bundled examples ----------------
test('all bundled CSV examples parse cleanly', () => {
  const dir = path.join(__dirname, '..', 'examples');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.csv'));
  assert.strictEqual(files.length, 14);
  for (const f of files) {
    const ds = Data.parseDelimited(fs.readFileSync(path.join(dir, f), 'utf8'));
    assert.ok(ds.columns.length >= 2, f);
  }
});

console.log(`all ${passed} unit test suites passed`);
