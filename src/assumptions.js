/* VarStat — checks of the assumptions behind an analysis of variance: normal residuals, equal variances, outliers.

   Residuals of blocked designs are correlated, so the usual tables for Levene's test do not hold for them: with three
   blocks the test centred on medians never rejects, and centred on means it rejects far too often. The residuals depend
   only on the design and the errors, so the reference distribution is simulated for the design at hand instead. */
(function (root) {
  'use strict';
  const L = root.LinAlg || require('./linalg.js');
  const S = root.Desc || require('./desc.js');
  const T = (s, ...a) => (root.I18N ? root.I18N.t(s, ...a) : s.replace(/\{(\d+)\}/g, (m, i) => a[i]));
  const LEVEL = 0.05;

  function removeFit(Q, v) {
    for (const q of Q) { const d = L.dot(q, v); if (d !== 0) for (let i = 0; i < v.length; i++) v[i] -= d * q[i]; }
    return v;
  }
  function median(a, k) { // of a[0..k-1]; sorts in place
    if (k > 40) a.subarray(0, k).sort(); // a typed array sorts by value; below this size the loop is faster
    else for (let i = 1; i < k; i++) { const x = a[i]; let j = i - 1; while (j >= 0 && a[j] > x) { a[j + 1] = a[j]; j--; } a[j + 1] = x; }
    return k % 2 ? a[(k - 1) / 2] : (a[k / 2 - 1] + a[k / 2]) / 2;
  }
  // Levene's test centred on medians. Returns the sums of squares of the absolute deviations between and within groups.
  function leveneSS(e, groups, buf) {
    let n = 0, total = 0, squares = 0, between = 0;
    for (const g of groups) {
      for (let j = 0; j < g.length; j++) buf[j] = e[g[j]];
      const m = median(buf, g.length);
      let s = 0; for (const i of g) { const z = Math.abs(e[i] - m); s += z; squares += z * z; }
      between += s * s / g.length; total += s; n += g.length;
    }
    const c = total * total / n, real = (ss) => (ss > 1e-12 * squares ? ss : 0); // deviations that are all equal differ by rounding only
    return { between: real(between - c), within: real(squares - between), n };
  }
  const share = (s) => { const t = s.between + s.within; return t > 0 ? s.between / t : 0; };

  /* fit: result of Anova.fitModel. Returns { resid, fitted, normal, variances: [...], outlier } */
  function check(fit, { seed = 20240601, draws } = {}) {
    const n = fit.n, Q = fit.basis.Q, dfE = fit.residual.df;
    if (!(dfE > 0)) throw new Error(T('The assumptions cannot be checked: the error has no degrees of freedom.'));
    if (!(fit.residual.ss > 0)) throw new Error(T('The assumptions cannot be checked: there is no error variation.'));
    const e = Float64Array.from(fit.y, (v) => v - fit.ybar);
    removeFit(Q, removeFit(Q, e));
    // 1 − leverage: zero for observations that the model reproduces exactly, such as unreplicated entries
    const free = new Float64Array(n).fill(1);
    for (const q of Q) for (let i = 0; i < n; i++) free[i] -= q[i] * q[i];
    const used = []; for (let i = 0; i < n; i++) if (free[i] > 1e-8) used.push(i);
    const largest = (r) => { let ss = 0, at = -1, mx = -1; for (const i of used) { ss += r[i] * r[i]; const z = r[i] * r[i] / free[i]; if (z > mx) { mx = z; at = i; } } return { z2: mx / ss, at }; };

    const tests = fit.rows.filter((r) => r.term.type === 'effect' && r.df > 0).map((r) => {
      const by = new Map();
      for (const i of used) { const k = r.term.all.map((nm) => String(fit.F[nm][fit.idx[i]])).join('\u0001'); if (!by.has(k)) by.set(k, []); by.get(k).push(i); }
      const groups = [...by.values()].filter((g) => g.length > 1);
      return { label: r.term.label, groups, hits: 0, varies: false };
    });
    const buf = new Float64Array(n);
    const observed = tests.map((t) => (t.groups.length > 1 ? leveneSS(e, t.groups, buf) : null));
    const out = largest(e);

    const B = draws || Math.max(499, Math.min(4999, Math.floor(3e8 / (n * Math.max(1, Q.length)))));
    const rnd = L.rng(seed), sim = new Float64Array(n);
    let outHits = 0;
    for (let b = 0; b < B; b++) {
      for (let i = 0; i < n; i += 2) {
        const r = Math.sqrt(-2 * Math.log(1 - rnd())), a = 2 * Math.PI * rnd();
        sim[i] = r * Math.cos(a); if (i + 1 < n) sim[i + 1] = r * Math.sin(a);
      }
      removeFit(Q, sim);
      if (largest(sim).z2 >= out.z2 * (1 - 1e-10)) outHits++;
      tests.forEach((t, j) => {
        if (!observed[j]) return;
        const s = share(leveneSS(sim, t.groups, buf));
        if (s > 1e-9 && s < 1 - 1e-9) t.varies = true; // otherwise the design fixes the statistic, e.g. two treatments in blocks
        if (s >= share(observed[j]) * (1 - 1e-10)) t.hits++;
      });
    }
    const p = (hits) => (hits + 1) / (B + 1);
    const variances = tests.map((t, j) => {
      const o = observed[j];
      if (!o || !t.varies) return { label: t.label, testable: false, F: NaN, p: NaN };
      const k = t.groups.length;
      return { label: t.label, testable: true, df1: k - 1, df2: o.n - k, F: o.between > 0 ? (o.between / (k - 1)) / (o.within / (o.n - k)) : 0, p: p(t.hits) };
    });
    const ue = used.map((i) => e[i]);
    const sw = ue.length >= 3 && ue.length <= 5000 ? S.shapiroWilk(ue) : null;
    return {
      draws: B, resid: e, fitted: Float64Array.from(fit.y, (v, i) => v - e[i]), n: used.length,
      normal: sw ? { W: sw.W, p: sw.p } : null, variances,
      outlier: { row: fit.idx[out.at] + 1, z: Math.sign(e[out.at]) * Math.sqrt(out.z2 * dfE), p: dfE > 1 ? p(outHits) : NaN },
    };
  }

  function blocks(fit) {
    const head = { type: 'heading', level: 3, text: T('Assumptions of the analysis of variance') };
    let r;
    try { r = check(fit); } catch (e) { return [head, { type: 'warning', text: e.message }]; }
    const ok = T('No problem found'), cannot = T('Cannot be tested in this design');
    const rows = [], doubts = [];
    const add = (what, stat, value, p, problem) => { const bad = p < LEVEL; rows.push([what, stat, value, p, Number.isNaN(p) ? cannot : bad ? problem : ok]); return bad; };
    if (r.normal && add(T('Normal residuals (Shapiro–Wilk)'), 'W', r.normal.W, r.normal.p, T('Not normal'))) doubts.push(T('the residuals are not normal'));
    const uneven = r.variances.filter((v) => add(T('Equal variances between levels of {0} (Levene)', v.label), 'F', v.F, v.p, T('Variances differ')));
    if (uneven.length) doubts.push(T('the variance changes between levels of {0}', uneven.map((v) => v.label).join(', ')));
    const outlier = add(T('Largest standardized residual (row {0})', r.outlier.row), 'z', r.outlier.z, r.outlier.p, T('Possible outlier'));
    if (outlier) doubts.push(T('row {0} is far from the rest, so check it for a typing error', r.outlier.row));
    const round = (a) => Array.from(a, (v) => Number(v.toPrecision(7)));
    const x = round(r.fitted), lo = x.reduce((a, b) => Math.min(a, b)), hi = x.reduce((a, b) => Math.max(a, b));
    const pad = (hi - lo || Math.abs(hi) || 1) * 0.04, from = lo - pad, to = hi + pad; // keeps the outermost points off the edges
    const out = [head, { type: 'table', columns: [T('Check'), T('Statistic'), T('Value'), T('p-value'), T('Conclusion at α = {0}', LEVEL)], kinds: ['text', 'text', 'num', 'p', 'text'], rows }];
    // A single outlier also makes the residuals look non-normal; a transformation is not the remedy for that
    if (doubts.length) out.push({ type: 'warning', text: T('The F tests and comparisons of this analysis may not be reliable: {0}.', doubts.join('; ')) + (outlier && !uneven.length ? '' : ' ' + T('A transformation of the response often helps with normality and variances.')) });
    out.push({ type: 'chart', spec: { title: T('Residuals — {0}', fit.yName), xLabel: T('Fitted value'), yLabel: T('Residual'), yNoZero: true, xDomain: [from, to],
      layers: [{ type: 'line', x: [from, to], y: [0, 0], color: 'var(--muted)', width: 1.25, dash: true }, { type: 'points', x, y: round(r.resid) }] } });
    let note = T('The points should form an even band around zero, without a funnel or a curve. With few error degrees of freedom these tests only find large problems, so look at the chart too. The p-values of Levene’s test (centred on medians) and of the largest residual are simulated for this design ({0} samples).', r.draws);
    if (fit.errorList.length > 1) note += ' ' + T('These are the residuals of {0}; the other errors are not checked.', fit.residual.label);
    out.push({ type: 'note', text: note });
    return out;
  }

  const Assumptions = { check, blocks };
  root.Assumptions = Assumptions;
  if (typeof module !== 'undefined' && module.exports) module.exports = Assumptions;
})(typeof globalThis !== 'undefined' ? globalThis : this);
