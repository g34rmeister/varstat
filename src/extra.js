/* VarStat — Dunnett's test, nonparametric tests (Kruskal–Wallis, Friedman),
   correlation matrix (Pearson, Spearman), and means chart with error bars. */
(function (root) {
  'use strict';
  const D = root.Dist || require('./dist.js');
  const L = root.LinAlg || require('./linalg.js');
  const A = root.Anova || require('./anova.js');
  const T = (s, ...a) => (root.I18N ? root.I18N.t(s, ...a) : s.replace(/\{(\d+)\}/g, (m, i) => a[i]));

  // ---------------- mid-ranks with tie tracking ----------------
  function ranksWithTies(vals) {
    const idx = vals.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const ranks = new Float64Array(vals.length);
    let tieSum = 0;
    for (let i = 0; i < idx.length;) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1].v === idx[i].v) j++;
      const r = (i + j + 2) / 2;
      for (let k = i; k <= j; k++) ranks[idx[k].i] = r;
      const t = j - i + 1;
      if (t > 1) tieSum += t * t * t - t;
      i = j + 1;
    }
    return { ranks, tieSum };
  }
  const medianOf = (arr) => {
    const s = Float64Array.from(arr).sort();
    const n = s.length;
    if (!n) return NaN;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  };

  // ---------------- Dunnett's two-sided test (exact 2D Gauss–Legendre integral) ----------------
  function pDunnettInf(d, lambdas) {
    if (d <= 0) return 0;
    if (!isFinite(d)) return 1;
    const lo = -8.5, hi = 8.5, pieces = 24;
    const f = (z) => {
      let prod = D.dnorm(z);
      for (const lam of lambdas) {
        const s = Math.sqrt(1 - lam * lam);
        const p = D.pnorm((d + lam * z) / s) - D.pnorm((-d + lam * z) / s);
        if (p <= 0) return 0;
        prod *= p;
      }
      return prod;
    };
    return Math.min(1, Math.max(0, D.integrate(f, lo, hi, pieces)));
  }
  function pDunnett(d, lambdas, df, upper = false) {
    if (Number.isNaN(d) || Number.isNaN(df) || df <= 0 || !lambdas.length) return NaN;
    if (d <= 0) return upper ? 1 : 0;
    if (!isFinite(d)) return upper ? 0 : 1;
    let p;
    if (!isFinite(df) || df > 50000) p = pDunnettInf(d, lambdas);
    else {
      const logdens = (s) => (df / 2) * Math.log(df) - D.lgamma(df / 2) - (df / 2 - 1) * Math.LN2 + (df - 1) * Math.log(s) - df * s * s / 2;
      const ulo = Math.log(Math.max(Math.sqrt(D.qchisq(1e-13, df) / df), 1e-12));
      const uhi = Math.log(Math.sqrt(D.qchisq(1 - 1e-13, df) / df));
      const pieces = Math.max(8, Math.ceil((uhi - ulo) / 0.35));
      const f = (u) => { const s = Math.exp(u); return pDunnettInf(d * s, lambdas) * Math.exp(logdens(s) + u); };
      p = Math.min(1, Math.max(0, D.integrate(f, ulo, uhi, pieces)));
    }
    return upper ? 1 - p : p;
  }
  function qDunnett(p, lambdas, df) {
    if (Number.isNaN(p) || Number.isNaN(df) || df <= 0 || !lambdas.length || p < 0 || p > 1) return NaN;
    if (p === 0) return 0;
    if (p === 1) return Infinity;
    return D.solveMonotone((d) => pDunnett(d, lambdas, df, false), p, 0.5, 5, true, 1e-9);
  }
  function dunnett(groups, control, alpha = 0.05) {
    const k = groups.length;
    if (k < 2) throw new Error(T('Dunnett test requires at least 2 groups.'));
    const c = groups.findIndex((g) => String(g.label) === String(control));
    if (c < 0) throw new Error(T('Control level "{0}" not found.', control));
    const ns = groups.map((g) => g.values.length);
    const means = groups.map((g) => L.mean(g.values));
    const N = L.sum(ns), dfE = N - k;
    if (!(dfE > 0)) throw new Error(T('At least one group must have more than 1 observation.'));
    let sse = 0;
    groups.forEach((g, i) => g.values.forEach((v) => { sse += (v - means[i]) ** 2; }));
    const mse = sse / dfE;
    const lambdas = [];
    for (let i = 0; i < k; i++) if (i !== c) lambdas.push(Math.sqrt(ns[i] / (ns[i] + ns[c])));
    const dCrit = mse > 0 ? qDunnett(1 - alpha, lambdas, dfE) : 0;
    const eqTol = (a, b) => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));
    const comparisons = [];
    for (let i = 0; i < k; i++) {
      if (i === c) continue;
      const diff = means[i] - means[c];
      const se = Math.sqrt(mse * (1 / ns[i] + 1 / ns[c]));
      let t, pAdj, significant;
      if (mse === 0) {
        const same = eqTol(means[i], means[c]);
        t = same ? 0 : Math.sign(diff) * Infinity;
        pAdj = same ? 1 : 0;
        significant = !same;
      } else {
        t = diff / se;
        pAdj = pDunnett(Math.abs(t), lambdas, dfE, true);
        significant = pAdj < alpha;
      }
      comparisons.push({
        label: groups[i].label, n: ns[i], mean: means[i], diff, se, t, pAdj,
        ciLow: diff - dCrit * se, ciHigh: diff + dCrit * se, significant,
      });
    }
    return { control: groups[c].label, controlMean: means[c], controlN: ns[c], mse, dfE, alpha, dCrit, comparisons };
  }

  // ---------------- Kruskal–Wallis + Dunn post-hoc ----------------
  function kruskalWallis(groups, alpha = 0.05) {
    const k = groups.length;
    if (k < 2) throw new Error(T('Kruskal–Wallis test requires at least 2 groups.'));
    if (groups.some((g) => !g.values.length)) throw new Error(T('Each group must contain at least one observation.'));
    const all = [], gid = [];
    groups.forEach((g, i) => g.values.forEach((v) => { all.push(v); gid.push(i); }));
    const N = all.length;
    const { ranks, tieSum } = ranksWithTies(all);
    const rankSums = new Float64Array(k);
    for (let i = 0; i < N; i++) rankSums[gid[i]] += ranks[i];
    const tieCorr = N > 1 ? 1 - tieSum / (N * N * N - N) : 0;
    let H = 0;
    for (let i = 0; i < k; i++) H += (rankSums[i] * rankSums[i]) / groups[i].values.length;
    H = tieCorr > 0 ? ((12 / (N * (N + 1))) * H - 3 * (N + 1)) / tieCorr : 0;
    if (H < 0) H = 0;
    const df = k - 1;
    const p = tieCorr > 0 ? D.pchisq(H, df, true) : 1;
    const groupRows = groups.map((g, i) => ({
      label: g.label, n: g.values.length, median: medianOf(g.values), meanRank: rankSums[i] / g.values.length,
    }));
    const varBase = N > 1 ? (N * (N + 1)) / 12 - tieSum / (12 * (N - 1)) : 0;
    const m = (k * (k - 1)) / 2;
    const pairs = [];
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
      const diffRank = groupRows[i].meanRank - groupRows[j].meanRank;
      const se = Math.sqrt(Math.max(0, varBase) * (1 / groups[i].values.length + 1 / groups[j].values.length));
      const z = se > 0 ? diffRank / se : (diffRank === 0 ? 0 : Math.sign(diffRank) * Infinity);
      const pv = se > 0 ? 2 * D.pnorm(-Math.abs(z)) : (diffRank === 0 ? 1 : 0);
      const pAdj = Math.min(1, pv * m);
      pairs.push({ a: groups[i].label, b: groups[j].label, diffRank, z, p: pv, pAdj, significant: pAdj < alpha });
    }
    return { k, N, df, H, tieCorr, p, alpha, groups: groupRows, pairs };
  }

  // ---------------- Friedman + pairwise rank post-hoc (tie-adjusted Bonferroni) ----------------
  function friedman(trts, matrix, alpha = 0.05) {
    const k = trts.length;
    if (k < 2) throw new Error(T('Friedman test requires at least 2 treatments.'));
    const complete = matrix.filter((row) => row.length === k && row.every((v) => typeof v === 'number' && isFinite(v)));
    const dropped = matrix.length - complete.length;
    const b = complete.length;
    if (b < 2) throw new Error(T('Friedman test requires at least 2 complete blocks.'));
    const rankSums = new Float64Array(k);
    let tieSumTotal = 0;
    for (const row of complete) {
      const { ranks, tieSum } = ranksWithTies(row);
      for (let j = 0; j < k; j++) rankSums[j] += ranks[j];
      tieSumTotal += tieSum;
    }
    const tieCorr = 1 - tieSumTotal / (b * k * (k * k - 1));
    const sumR2 = Array.from(rankSums).reduce((s, v) => s + v * v, 0);
    let chi2 = tieCorr > 0 ? ((12 / (b * k * (k + 1))) * sumR2 - 3 * b * (k + 1)) / tieCorr : 0;
    if (chi2 < 0) chi2 = 0;
    const df = k - 1;
    const p = tieCorr > 0 ? D.pchisq(chi2, df, true) : 1;
    const trtRows = trts.map((label, j) => ({
      label, rankSum: rankSums[j], meanRank: rankSums[j] / b, median: medianOf(complete.map((r) => r[j])),
    }));
    const se = Math.sqrt(((k * (k + 1)) / (6 * b)) * Math.max(0, tieCorr));
    const m = (k * (k - 1)) / 2;
    const pairs = [];
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
      const diffMeanRank = trtRows[i].meanRank - trtRows[j].meanRank;
      const z = se > 0 ? diffMeanRank / se : (diffMeanRank === 0 ? 0 : Math.sign(diffMeanRank) * Infinity);
      const pv = se > 0 ? 2 * D.pnorm(-Math.abs(z)) : (diffMeanRank === 0 ? 1 : 0);
      const pAdj = Math.min(1, pv * m);
      pairs.push({ a: trts[i], b: trts[j], diffMeanRank, z, p: pv, pAdj, significant: pAdj < alpha });
    }
    return { b, k, df, chi2, tieCorr, p, dropped, alpha, trts: trtRows, pairs };
  }

  // ---------------- Correlation matrix (Pearson / Spearman) ----------------
  function pearsonPair(x, y) {
    const n = x.length;
    if (n < 2) return { n, r: NaN, t: NaN, p: NaN };
    const mx = L.mean(x), my = L.mean(y);
    let sxx = 0, syy = 0, sxy = 0;
    for (let i = 0; i < n; i++) {
      const dx = x[i] - mx, dy = y[i] - my;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
    }
    if (sxx === 0 || syy === 0) return { n, r: NaN, t: NaN, p: NaN };
    const r = Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy)));
    if (n < 3) return { n, r, t: NaN, p: NaN };
    if (Math.abs(r) >= 1 - 1e-15) return { n, r: Math.sign(r), t: Math.sign(r) * Infinity, p: 0 };
    const t = r * Math.sqrt((n - 2) / (1 - r * r));
    return { n, r, t, p: 2 * D.pt(-Math.abs(t), n - 2) };
  }
  function correlation(cols, method = 'pearson') {
    const names = cols.map((c) => c.name);
    const k = cols.length;
    if (k < 2) throw new Error(T('Select at least two numeric variables.'));
    const matrix = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j ? 1 : NaN)));
    const pairs = [];
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) {
      const x = [], y = [];
      const len = Math.max(cols[i].values.length, cols[j].values.length);
      for (let r = 0; r < len; r++) {
        const a = cols[i].values[r], b = cols[j].values[r];
        if (typeof a === 'number' && isFinite(a) && typeof b === 'number' && isFinite(b)) { x.push(a); y.push(b); }
      }
      const res = method === 'spearman'
        ? pearsonPair(Array.from(ranksWithTies(x).ranks), Array.from(ranksWithTies(y).ranks))
        : pearsonPair(x, y);
      matrix[i][j] = matrix[j][i] = res.r;
      pairs.push({ a: names[i], b: names[j], ...res });
    }
    return { method, names, matrix, pairs };
  }

  // ---------------- Means chart summary ----------------
  function meansSummary(groups, bar = 'se', alpha = 0.05) {
    const points = groups.map((g) => {
      const n = g.values.length, mean = n ? L.mean(g.values) : NaN;
      let sd = NaN, se = NaN, lo = NaN, hi = NaN;
      if (n > 1) {
        let ss = 0; for (const v of g.values) ss += (v - mean) ** 2;
        sd = Math.sqrt(ss / (n - 1)); se = sd / Math.sqrt(n);
        const half = bar === 'sd' ? sd : bar === 'ci' ? D.qt(1 - alpha / 2, n - 1) * se : se;
        lo = mean - half; hi = mean + half;
      }
      return { label: g.label, n, mean, sd, se, lo, hi };
    });
    return { points, bar, alpha };
  }

  // ---------------- Report builders ----------------
  const col = (ds, name) => ds.columns.find((c) => c.name === name);
  const pctLabel = (alpha) => +(100 * (1 - alpha)).toFixed(2);
  const barLabelOf = (bar, alpha) => bar === 'sd' ? T('Mean ± SD') : bar === 'ci' ? T('Mean ± {0}% CI', pctLabel(alpha)) : T('Mean ± SE');
  function groupsOf(ds, classVar, yVar) {
    const cv = col(ds, classVar), yc = col(ds, yVar);
    return A.levelsOf(cv.values).map((l) => ({
      label: String(l),
      values: yc.values.filter((v, i) => typeof v === 'number' && isFinite(v) && String(cv.values[i]) === String(l)),
    })).filter((g) => g.values.length);
  }
  function meansChartBlock(title, xLabel, yLabel, ms) {
    const xs = ms.points.map((_, i) => i + 1);
    const barLabel = barLabelOf(ms.bar, ms.alpha);
    return {
      type: 'chart',
      spec: {
        title, xLabel, yLabel, yNoZero: true,
        xDomain: [0.4, ms.points.length + 0.6],
        xLabels: ms.points.map((p, i) => [i + 1, p.label]),
        layers: [
          { type: 'errorbars', x: xs, lo: ms.points.map((p) => p.lo), hi: ms.points.map((p) => p.hi) },
          { type: 'points', x: xs, y: ms.points.map((p) => p.mean), color: 'var(--accent)' },
        ],
        legend: [{ label: barLabel, color: 'var(--accent)' }],
      },
    };
  }
  function dunnettReport(ds, classVar, responses, control, alpha = 0.05) {
    const blocks = [];
    const cl = pctLabel(alpha);
    for (const y of responses) {
      const groups = groupsOf(ds, classVar, y);
      const r = dunnett(groups, control, alpha);
      blocks.push({ type: 'heading', level: 2, text: T('{0} by {1}', y, classVar) });
      blocks.push({ type: 'kv', rows: [[T('Control'), r.control], [T('Control mean'), r.controlMean], [T('Control n'), r.controlN], [T('Error mean square'), r.mse], [T('Error DF'), r.dfE], [T('Critical |t| (Dunnett)'), r.dCrit], [T('Significance level'), r.alpha]] });
      blocks.push({ type: 'table', alpha, sigCols: [8], columns: [T('Treatment'), 'n', T('Mean'), T('Difference from control'), T('Std. error'), 't', T('Lower {0}% CI', cl), T('Upper {0}% CI', cl), T('Adjusted p'), T('Significant')],
        kinds: ['text', 'int', 'num', 'num', 'num', 'num', 'num', 'num', 'p', 'text'],
        rows: r.comparisons.map((c) => [c.label, c.n, c.mean, c.diff, c.se, c.t, c.ciLow, c.ciHigh, c.pAdj, c.significant ? T('yes') : T('no')]) });
      blocks.push(meansChartBlock(T('Means — {0}', y), classVar, y, meansSummary(groups, 'se', alpha)));
    }
    return blocks;
  }
  function kruskalReport(ds, classVar, responses, alpha = 0.05) {
    const blocks = [];
    for (const y of responses) {
      const r = kruskalWallis(groupsOf(ds, classVar, y), alpha);
      blocks.push({ type: 'heading', level: 2, text: T('{0} by {1}', y, classVar) });
      blocks.push({ type: 'kv', rows: [[T('H (tie-corrected)'), r.H], [T('DF'), r.df], [T('p-value'), r.p, 'p'], [T('Tie correction'), r.tieCorr], [T('Conclusion at α = {0}', alpha), r.p < alpha ? T('Reject H0 (groups differ)') : T('Do not reject H0')]] });
      blocks.push({ type: 'table', title: T('Group ranks'), columns: [T('Level'), 'n', T('Median'), T('Mean rank')], kinds: ['text', 'int', 'num', 'num'], rows: r.groups.map((g) => [g.label, g.n, g.median, g.meanRank]) });
      if (r.pairs.length) blocks.push({ type: 'table', alpha, noSigCols: [3], sigCols: [4], title: T('Dunn pairwise comparisons (Bonferroni)'), columns: [T('Pair'), T('Rank difference'), 'Z', T('p-value'), T('Adjusted p'), T('Significant')], kinds: ['text', 'num', 'num', 'p', 'p', 'text'], rows: r.pairs.map((p) => [`${p.a} − ${p.b}`, p.diffRank, p.z, p.p, p.pAdj, p.significant ? T('yes') : T('no')]) });
    }
    return blocks;
  }
  function friedmanReport(ds, blockVar, trtVar, responses, alpha = 0.05) {
    const blocks = [];
    const bc = col(ds, blockVar), tc = col(ds, trtVar);
    const blvs = A.levelsOf(bc.values), tlvs = A.levelsOf(tc.values).map(String);
    for (const y of responses) {
      const yc = col(ds, y);
      let dupCells = 0;
      const matrix = blvs.map((bl) => {
        const row = new Array(tlvs.length).fill(NaN);
        const counts = new Array(tlvs.length).fill(0);
        for (let i = 0; i < yc.values.length; i++) {
          if (String(bc.values[i]) !== String(bl)) continue;
          const tj = tlvs.indexOf(String(tc.values[i]));
          const v = yc.values[i];
          if (tj >= 0 && typeof v === 'number' && isFinite(v)) { row[tj] = (counts[tj] ? row[tj] : 0) + v; counts[tj]++; }
        }
        if (counts.every((c) => c > 0)) for (const c of counts) if (c > 1) dupCells++;
        return row.map((s, j) => (counts[j] ? s / counts[j] : NaN));
      });
      const r = friedman(tlvs, matrix, alpha);
      blocks.push({ type: 'heading', level: 2, text: T('{0} by {1} (blocks: {2})', y, trtVar, blockVar) });
      const kv = [[T('χ² (tie-corrected)'), r.chi2], [T('DF'), r.df], [T('Complete blocks'), r.b], [T('p-value'), r.p, 'p'], [T('Conclusion at α = {0}', alpha), r.p < alpha ? T('Reject H0 (treatments differ)') : T('Do not reject H0')]];
      if (r.dropped) kv.push([T('Incomplete blocks left out'), r.dropped]);
      blocks.push({ type: 'kv', rows: kv });
      if (dupCells) blocks.push({ type: 'note', text: T('{0} block × treatment cell(s) had duplicate observations and were averaged.', dupCells) });
      blocks.push({ type: 'table', title: T('Treatment ranks'), columns: [T('Level'), T('Rank sum'), T('Mean rank'), T('Median')], kinds: ['text', 'num', 'num', 'num'], rows: r.trts.map((t) => [t.label, t.rankSum, t.meanRank, t.median]) });
      if (r.pairs.length) blocks.push({ type: 'table', alpha, noSigCols: [3], sigCols: [4], title: T('Pairwise rank comparisons (Bonferroni)'), columns: [T('Pair'), T('Mean rank difference'), 'Z', T('p-value'), T('Adjusted p'), T('Significant')], kinds: ['text', 'num', 'num', 'p', 'p', 'text'], rows: r.pairs.map((p) => [`${p.a} − ${p.b}`, p.diffMeanRank, p.z, p.p, p.pAdj, p.significant ? T('yes') : T('no')]) });
    }
    return blocks;
  }
  function correlationReport(ds, varNames, method = 'pearson') {
    const cols = varNames.map((n) => col(ds, n)).filter(Boolean);
    const r = correlation(cols, method);
    const label = method === 'spearman' ? T('Spearman rank correlation (ρ)') : T('Pearson correlation (r)');
    return [
      { type: 'heading', level: 2, text: label },
      { type: 'table', title: T('Correlation matrix'), columns: ['', ...r.names], kinds: ['text', ...r.names.map(() => 'num')], rows: r.names.map((n, i) => [n, ...r.matrix[i]]) },
      { type: 'table', title: T('Pairwise tests'), columns: [T('Pair'), 'n', method === 'spearman' ? 'ρ' : 'r', 't', T('Pr > |t|')], kinds: ['text', 'int', 'num', 'num', 'p'], rows: r.pairs.map((p) => [`${p.a} × ${p.b}`, p.n, p.r, p.t, p.p]) },
    ];
  }
  function meansChartReport(ds, classVar, responses, bar = 'se', alpha = 0.05) {
    const blocks = [];
    const cl = pctLabel(alpha), barLabel = barLabelOf(bar, alpha);
    const [loLbl, hiLbl] = bar === 'sd' ? [T('Lower (±SD)'), T('Upper (±SD)')] : bar === 'ci' ? [T('Lower {0}% CI', cl), T('Upper {0}% CI', cl)] : [T('Lower (±SE)'), T('Upper (±SE)')];
    for (const y of responses) {
      const ms = meansSummary(groupsOf(ds, classVar, y), bar, alpha);
      blocks.push({ type: 'heading', level: 2, text: T('{0} by {1}', y, classVar) });
      blocks.push({ type: 'table', title: barLabel, columns: [T('Level'), 'n', T('Mean'), T('Std. dev.'), T('Std. error'), loLbl, hiLbl], kinds: ['text', 'int', 'num', 'num', 'num', 'num', 'num'], rows: ms.points.map((p) => [p.label, p.n, p.mean, p.sd, p.se, p.lo, p.hi]) });
      blocks.push(meansChartBlock(T('Means — {0}', y), classVar, y, ms));
    }
    return blocks;
  }

  const Extra = { ranksWithTies, pDunnett, qDunnett, dunnett, kruskalWallis, friedman, correlation, meansSummary, dunnettReport, kruskalReport, friedmanReport, correlationReport, meansChartReport };
  root.Extra = Extra;
  if (typeof module !== 'undefined' && module.exports) module.exports = Extra;
})(typeof globalThis !== 'undefined' ? globalThis : this);
