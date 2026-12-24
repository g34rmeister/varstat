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
const Desc = require('../src/desc.js');
const Assumptions = require('../src/assumptions.js');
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

test('unbalanced data: the order of the sources and unadjusted means are flagged', () => {
  const y = [[20.4, 19.4, 20.3, 19.9], [23.5, 24.2, 24.6, 23.7], [31.1, 31.5, 30.6, 30.8], [39.8, 40.3, 39.9, null]];
  const ds = (Y) => table({ Block: Y.flatMap((r, i) => r.map(() => 'B' + (i + 1))), Trt: Y.flatMap((r) => r.map((_, j) => 'T' + (j + 1))), Y: Y.flat() });
  const w = warns(analyze(ds(y), ['Block', 'Trt'], 'Y', { 1: [TUKEY] }));
  assert.strictEqual(w.length, 2);
  assert.match(w[0], /unbalanced \(Block × Trt\).*type I/); assert.match(w[1], /plain averages of Trt, not adjusted for Block/);
  y[3][3] = 40;
  assert.deepStrictEqual(warns(analyze(ds(y), ['Block', 'Trt'], 'Y', { 1: [TUKEY] })), []);
});

test('bundled balanced designs give no model warnings; the augmented blocks do', () => {
  const M = {
    'crd_diets.csv': ['WeightGain', 'Diet'], 'doses.csv': ['Yield', 'Block', 'Dose'], 'rcbd_cultivars.csv': ['Yield', 'Block', 'Cultivar'],
    'factorial_blocks.csv': ['Biomass', 'Block', 'Irrigation', 'Variety', 'Irrigation*Variety'],
    'factorial_npk.csv': ['Yield', 'Block', 'N', 'P', 'K', 'N*P', 'N*K', 'P*K', 'N*P*K'], 'latin_square.csv': ['Yield', 'Row', 'Column', 'Treatment'],
    'split_plot.csv': ['Yield', 'Block', 'Tillage', 'error=Block*Tillage', 'Cultivar', 'Tillage*Cultivar'],
    'split_plot_time.csv': ['Height', 'Fertilizer', 'error=Pot(Fertilizer)', 'Day', 'Fertilizer*Day'],
  };
  for (const [f, [y, ...model]] of Object.entries(M)) {
    const plan = Object.fromEntries(model.map((t, i) => [i, t.startsWith('error') || t.includes('*') ? [] : [TUKEY]]));
    assert.deepStrictEqual(warns(analyze(example(f), model, y, plan)), [], f);
  }
  const w = warns(analyze(example('augmented_blocks.csv'), ['Rep', 'Block(Rep)', 'Type', 'Entry(Type)'], 'Yield', { 3: [TUKEY] }));
  assert.ok(w.some((t) => /plain averages of Entry\(Type\), not adjusted for Block\(Rep\)/.test(t)), w.join('\n'));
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
