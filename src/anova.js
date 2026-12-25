/* VarStat — analysis of variance for fixed-effects linear models.
   Model language (compatible with the Sisvar conventions):
     A            main effect
     A*B          interaction
     A(B)  A(B*C) nested effect (one level of parentheses)
     error=TERM   an intermediate error term; effects listed before it (and after
                  the previous error) are tested against it. The last error is
                  always obtained by difference (residual).
   Column names containing spaces/operators can be written in [square brackets]. */
(function (root) {
  'use strict';
  const D = root.Dist || require('./dist.js');
  const T = (s, ...a) => (root.I18N ? root.I18N.t(s, ...a) : s.replace(/\{(\d+)\}/g, (m, i) => a[i]));
  const L = root.LinAlg || require('./linalg.js');
  const M = root.Adjusted || require('./adjusted.js');

  // ---------------- helpers ----------------
  const isMissing = (v) => v === null || v === undefined || (typeof v === 'string' ? v.trim() === '' : typeof v === 'number' && !isFinite(v));
  function naturalCompare(a, b) {
    const na = Number(a), nb = Number(b);
    const aNum = typeof a === 'number' || (String(a).trim() !== '' && !isNaN(na)), bNum = typeof b === 'number' || (String(b).trim() !== '' && !isNaN(nb));
    if (aNum && bNum) return na - nb;
    if (aNum) return -1; if (bNum) return 1;
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  }
  function levelsOf(values) {
    const seen = new Map();
    for (const v of values) if (!isMissing(v)) { const k = String(v); if (!seen.has(k)) seen.set(k, v); }
    return [...seen.values()].sort(naturalCompare);
  }

  const TRANSFORMS = {
    none: { label: 'None', f: (x) => x, ok: () => true },
    sqrt: { label: 'X^0.5', f: (x) => Math.sqrt(x), ok: (x) => x >= 0 },
    sqrt05: { label: '(X + 0.5)^0.5', f: (x) => Math.sqrt(x + 0.5), ok: (x) => x >= -0.5 },
    sqrt1: { label: '(X + 1)^0.5', f: (x) => Math.sqrt(x + 1), ok: (x) => x >= -1 },
    log10: { label: 'Log10(X)', f: (x) => Math.log10(x), ok: (x) => x > 0 },
    ln: { label: 'Ln(X)', f: (x) => Math.log(x), ok: (x) => x > 0 },
  };

  // ---------------- model parsing ----------------
  function tokenizeFactorList(s) {
    // split by '*' outside brackets
    const out = []; let cur = '', br = 0;
    for (const ch of s) {
      if (ch === '[') br++;
      if (ch === ']') br--;
      if (ch === '*' && br === 0) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur);
    return out.map((x) => x.trim().replace(/^\[(.*)\]$/, '$1').trim()).filter((x) => x.length);
  }
  function parseTerm(text, columnNames) {
    let s = text.trim();
    let type = 'effect';
    const m = /^(erro|error)\s*=\s*(.*)$/i.exec(s);
    if (m) { type = 'error'; s = m[2]; }
    // find nesting parentheses outside brackets
    let depth = 0, br = 0, open = -1, close = -1;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (ch === '[') br++; else if (ch === ']') br--;
      else if (br === 0 && ch === '(') { if (depth === 0 && open < 0) open = i; depth++; if (depth > 1) throw new Error(T('Only one level of parentheses is allowed: {0}', text)); }
      else if (br === 0 && ch === ')') { depth--; if (depth === 0) close = i; }
    }
    if (depth !== 0) throw new Error(T('Unbalanced parentheses in: {0}', text));
    let main = s, within = '';
    if (open >= 0) {
      main = s.slice(0, open); within = s.slice(open + 1, close);
      if (main.trim().endsWith('*')) throw new Error(T('Unexpected "*" before "(" in: {0}', text));
      if (s.slice(close + 1).trim()) throw new Error(T('Unexpected text after ")" in: {0}', text));
    }
    const factors = tokenizeFactorList(main), win = within ? tokenizeFactorList(within) : [];
    if (!factors.length) throw new Error(T('Empty source of variation: {0}', text));
    for (const f of [...factors, ...win]) {
      if (columnNames && !columnNames.includes(f)) {
        const ci = columnNames.find((c) => c.toLowerCase() === f.toLowerCase());
        if (!ci) throw new Error(T('Unknown variable "{0}" in: {1}', f, text));
      }
    }
    const fix = (f) => columnNames ? (columnNames.includes(f) ? f : columnNames.find((c) => c.toLowerCase() === f.toLowerCase())) : f;
    return makeTerm(type, factors.map(fix), win.map(fix));
  }
  const q = (n) => /[\s*()=\[\]]/.test(n) ? '[' + n + ']' : n;
  function makeTerm(type, factors, within = []) {
    const label = factors.map(q).join('*') + (within.length ? '(' + within.map(q).join('*') + ')' : '');
    const t = { type, factors, within, all: [...factors, ...within], label };
    Object.defineProperty(t, 'display', { enumerable: true, get: () => (type === 'error' ? T('error') + ' = ' : '') + label });
    return t;
  }
  function parseModel(lines, columnNames) {
    return lines.map((l) => l.trim()).filter((l) => l && !/^(fim|end)$/i.test(l)).map((l) => parseTerm(l, columnNames));
  }

  // ---------------- core fit ----------------
  function fitModel(data, terms, yName, transform = 'none') {
    const col = (n) => { const c = data.columns.find((c) => c.name === n); if (!c) throw new Error(T('Variable not found: {0}', n)); return c.values; };
    const Y = col(yName);
    const facNames = [...new Set(terms.flatMap((t) => t.all))];
    if (facNames.includes(yName)) throw new Error(T('The response "{0}" is also used as a source of variation.', yName));
    const F = Object.fromEntries(facNames.map((n) => [n, col(n)]));
    const tf = TRANSFORMS[transform] || TRANSFORMS.none;
    const idx = [], leftOut = { rows: 0, factors: [] };
    for (let i = 0; i < Y.length; i++) {
      const v = typeof Y[i] === 'number' ? Y[i] : (isMissing(Y[i]) ? NaN : Number(Y[i]));
      if (!isFinite(v)) continue;
      const noLevel = facNames.filter((n) => isMissing(F[n][i]));
      if (noLevel.length) { leftOut.rows++; for (const nm of noLevel) if (!leftOut.factors.includes(nm)) leftOut.factors.push(nm); continue; }
      if (!tf.ok(v)) throw new Error(T('Transformation {0} cannot be applied: "{1}" has value {2} (row {3}).', tf.label, yName, v, i + 1));
      idx.push(i);
    }
    const n = idx.length;
    if (n < 2) throw new Error(T('Not enough valid observations for "{0}".', yName));
    const yOrig = Float64Array.from(idx, (i) => Number(Y[i]));
    const y = Float64Array.from(yOrig, tf.f);
    const ybar = L.mean(y);
    const yc = Float64Array.from(y, (v) => v - ybar);
    const sst = L.dot(yc, yc);
    const basis = new L.SeqBasis(n);
    basis.add([new Float64Array(n).fill(1)], yc);
    const keyOf = (i, names) => names.map((nm) => String(F[nm][idx[i]])).join('\u0001');
    const rows = [];
    // Sums of squares this small are only the rounding of y in double precision. Left as they are, data with no
    // error variation give F = ∞ (Pr > F = 0) for a source that has no effect at all.
    let yMax = 0; for (const v of y) yMax = Math.max(yMax, Math.abs(v));
    const ssNoise = n * (16 * Number.EPSILON * yMax) ** 2;
    const clean = (ss) => (ss > ssNoise ? ss : 0);
    for (const t of terms) {
      const map = new Map();
      for (let i = 0; i < n; i++) { const k = keyOf(i, t.all); let v = map.get(k); if (!v) { v = new Float64Array(n); map.set(k, v); } v[i] = 1; }
      const r = basis.add([...map.values()], yc);
      rows.push({ term: t, label: t.display, df: r.df, ss: clean(r.ss) });
    }
    const dfRes = n - basis.Q.length;
    const ssRes = clean(basis.residualSS(yc));
    // attach error terms
    const errors = [];
    rows.forEach((r, i) => { if (r.term.type === 'error') errors.push(i); });
    const resName = errors.length ? T('Error {0}', errors.length + 1) : T('Error');
    const residual = { label: resName, errorName: resName, df: dfRes, ss: ssRes, ms: dfRes > 0 ? ssRes / dfRes : NaN, isResidual: true };
    const errorObjs = errors.map((ri, k) => { const r = rows[ri]; r.ms = r.df > 0 ? r.ss / r.df : NaN; r.errorName = T('Error {0}', k + 1); return r; });
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      r.ms = r.df > 0 ? r.ss / r.df : NaN;
      if (r.term.type === 'error') continue;
      const nextErr = errors.find((e) => e > i);
      const E = nextErr !== undefined ? rows[nextErr] : residual;
      r.error = E;
      if (r.df > 0 && E.df > 0 && E.ms > 0) { r.F = r.ms / E.ms; r.p = D.pf(r.F, r.df, E.df, true); }
      else if (r.df > 0 && E.df > 0 && E.ms === 0) { r.F = r.ms > 0 ? Infinity : 0; r.p = r.ms > 0 ? 0 : 1; }
    }
    const errorList = [...errorObjs, residual];
    const cv = errorList.map((e) => ({ name: e.errorName || e.label, cv: ybar !== 0 ? 100 * Math.sqrt(e.ms) / Math.abs(ybar) : NaN }));
    return { yName, transform, tfLabel: tf.label, n, idx, y, yOrig, ybar, ybarOrig: L.mean(yOrig), sst, rows, residual, errorList, cv, F, terms, leftOut, basis, clean };
  }

  // Group means for a set of factor names
  function cellStats(fit, names, filter) {
    const map = new Map();
    for (let i = 0; i < fit.n; i++) {
      if (filter && !filter(i)) continue;
      const levels = names.map((nm) => fit.F[nm][fit.idx[i]]);
      const k = levels.map(String).join('\u0001');
      let c = map.get(k);
      if (!c) { c = { levels, n: 0, sum: 0, sumO: 0 }; map.set(k, c); }
      c.n++; c.sum += fit.y[i]; c.sumO += fit.yOrig[i];
    }
    const out = [...map.values()].map((c) => ({ ...c, mean: c.sum / c.n, origMean: c.sumO / c.n }));
    out.sort((a, b) => { for (let j = 0; j < names.length; j++) { const d = naturalCompare(a.levels[j], b.levels[j]); if (d) return d; } return 0; });
    return out;
  }

  // ---------------- model checks ----------------
  const covers = (big, small) => small.every((n) => big.includes(n));

  // Do the cells of a and b cross in proportion (n_ij = n_i·n_j / n)? If not, plain averages over a also carry effects of b.
  // Factors in both sets are held fixed. When every level of one side falls in a single level of the other, the two are
  // nested rather than crossed and there is nothing to adjust.
  function crossBalanced(fit, a, b) {
    const shared = a.filter((n) => b.includes(n)), ra = a.filter((n) => !shared.includes(n)), rb = b.filter((n) => !shared.includes(n));
    const key = (names, i) => names.map((nm) => String(fit.F[nm][fit.idx[i]])).join('\u0001');
    const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
    const strata = new Map();
    for (let i = 0; i < fit.n; i++) {
      const ks = key(shared, i), ka = key(ra, i), kb = key(rb, i);
      let st = strata.get(ks);
      if (!st) { st = { n: 0, a: new Map(), b: new Map(), ab: new Map() }; strata.set(ks, st); }
      st.n++; inc(st.a, ka); inc(st.b, kb);
      let row = st.ab.get(ka); if (!row) { row = new Map(); st.ab.set(ka, row); }
      inc(row, kb);
    }
    for (const st of strata.values()) {
      let cells = 0; for (const row of st.ab.values()) cells += row.size;
      if (cells === st.a.size || cells === st.b.size) continue;
      if (cells !== st.a.size * st.b.size) return false;
      for (const [ka, row] of st.ab) for (const [kb, nij] of row) if (nij * st.n !== st.a.get(ka) * st.b.get(kb)) return false;
    }
    return true;
  }
  // Sources whose effects are mixed into the plain averages of the given factors
  function notAdjustedFor(fit, names) {
    return fit.rows.filter((r) => !covers(r.term.all, names) && !covers(names, r.term.all) && !crossBalanced(fit, names, r.term.all)).map((r) => r.term.label);
  }
  // Pairs of effects whose sequential sums of squares depend on which one is listed first
  function unbalancedPairs(fit) {
    const eff = fit.rows.filter((r) => r.term.type === 'effect').map((r) => r.term), out = [];
    for (let i = 0; i < eff.length; i++) for (let j = i + 1; j < eff.length; j++) {
      const a = eff[i].all, b = eff[j].all;
      if (a.some((n) => b.includes(n))) continue; // seen in the pairs of simpler effects
      if (!crossBalanced(fit, a, b)) out.push(`${eff[i].label} × ${eff[j].label}`);
    }
    return out;
  }
  // Simpler effects of a crossed term that no earlier term removes, so they end up in the sum of squares of this one
  function pooledEffects(terms, i) {
    const t = terms[i], k = t.factors.length, out = [];
    if (k < 2) return out;
    for (let size = 1; size < k && !out.length; size++) {
      for (let mask = 1; mask < (1 << k) - 1; mask++) {
        const sub = t.factors.filter((_, j) => mask & (1 << j));
        if (sub.length !== size) continue;
        const need = [...sub, ...t.within];
        if (!terms.slice(0, i).some((e) => covers(e.all, need))) out.push(makeTerm('effect', sub, t.within).label);
      }
    }
    return out;
  }
  /* Comparing U within levels of the other factors of terms[ti] needs a combined variance when U and the interaction are
     tested by different errors: [MS(error of U) + (k − 1)·MS(error of the interaction)] / k, with k levels of the other
     factors. Returns null when one error is enough, and no k when more than two errors are involved. */
  function unfoldRule(terms, ti, U, nLevels) {
    const t = terms[ti];
    if (!t || t.within.includes(U) || t.all.length < 2) return null;
    const nErr = terms.filter((x) => x.type === 'error').length + 1;
    const errOf = (i) => { let e = 0; for (let j = 0; j < terms.length; j++) if (terms[j].type === 'error') { e++; if (j > i) return e; } return nErr; };
    const errOfFactor = (f) => { const i = terms.findIndex((x) => x.type === 'effect' && x.all.length === 1 && x.all[0] === f); return i < 0 ? errOf(ti) : errOf(i); };
    const ea = errOfFactor(U), eb = errOf(ti);
    if (ea === eb) return null;
    const others = t.all.filter((f) => f !== U);
    // Factors inside the error of U are the same on both sides of the comparison, so their own errors cancel
    const own = terms.filter((x) => x.type === 'error')[ea - 1];
    const sub = others.length === 1 ? others : others.filter((f) => errOfFactor(f) !== ea && !(own && own.all.includes(f)));
    if (!sub.length || (others.length > 1 && sub.some((f) => errOfFactor(f) !== eb))) return { ea, eb };
    const k = sub.reduce((p, f) => p * nLevels(f), 1);
    return k > 1 ? { ea, eb, b: k - 1, k } : null;
  }
  // Different texts of one column that were read as the same number, such as 1.1 and 1.10
  function mergedCodes(column) {
    if (!column || column.type !== 'numeric' || !column.texts) return [];
    const by = new Map();
    column.values.forEach((v, i) => { const t = column.texts[i]; if (typeof v === 'number' && typeof t === 'string') { if (!by.has(v)) by.set(v, new Set()); by.get(v).add(t); } });
    return [...by.values()].filter((x) => x.size > 1).flatMap((x) => [...x]);
  }
  const mergedCodesWarning = (column) => {
    const codes = mergedCodes(column);
    return codes.length ? { type: 'warning', text: T('{0}: {1} were read as the same number and count as one level. If they are different codes, change {0} to a text variable.', column.name, listSome(codes, 6)) } : null;
  };
  const listSome = (a, max) => a.slice(0, max).join(', ') + (a.length > max ? ', …' : '');

  // ---------------- multiple comparisons ----------------
  const harmonic = (ns) => ns.length / ns.reduce((s, v) => s + 1 / v, 0);
  function lettersFromIntervals(k, homogeneous) {
    const ivs = [];
    let lastJ = -1;
    for (let i = 0; i < k; i++) {
      let j = i;
      while (j + 1 < k && homogeneous(i, j + 1)) j++;
      if (j > lastJ) { ivs.push([i, j]); lastJ = j; }
    }
    const letters = Array.from({ length: k }, () => []);
    ivs.forEach(([a, b], g) => { for (let x = a; x <= b; x++) letters[x].push(letterName(g)); });
    return letters.map((l) => l.join(' '));
  }
  function letterName(g) { // a..z, then a1.. style beyond 26
    const base = 'abcdefghijklmnopqrstuvwxyz';
    return g < 26 ? base[g] : base[g % 26] + Math.floor(g / 26);
  }

  function scottKnottGroups(means, mse, r, df, alpha) {
    // means: ascending order. returns array of group ids per position.
    const s2y = mse / r; // variance of a mean
    const groups = [];
    const c = Math.PI / (2 * (Math.PI - 2));
    function rec(lo, hi) { // inclusive
      const k = hi - lo + 1;
      if (k === 1) { groups.push([lo, hi]); return; }
      let tot = 0; for (let i = lo; i <= hi; i++) tot += means[i];
      const gm = tot / k;
      let best = -1, bestB = -Infinity, t1 = 0;
      for (let s = lo; s < hi; s++) {
        t1 += means[s];
        const k1 = s - lo + 1, k2 = k - k1, t2 = tot - t1;
        const B = t1 * t1 / k1 + t2 * t2 / k2 - tot * tot / k;
        if (best < 0 || B > bestB + 1e-12 * Math.abs(bestB)) { bestB = B; best = s; }
      }
      let ssm = 0; for (let i = lo; i <= hi; i++) ssm += (means[i] - gm) ** 2;
      if (bestB <= 0 || ssm <= 0) { groups.push([lo, hi]); return; }
      const sigma2 = (ssm + df * s2y) / (k + df);
      const lambda = sigma2 > 0 ? c * bestB / sigma2 : Infinity;
      const v0 = k / (Math.PI - 2);
      const crit = D.qchisq(1 - alpha, v0);
      if (lambda > crit) { rec(lo, best); rec(best + 1, hi); } else groups.push([lo, hi]);
    }
    rec(0, means.length - 1);
    return groups;
  }

  // Waller–Duncan Bayesian k-ratio t: solves ratio of integrals = K
  function wallerT(K, F, qdf, f) {
    const nu = qdf + f;
    const h = (z) => ((nu + z * z) / (nu - 1)) * D.dt(z, nu) + z * D.pt(z, nu);
    const GL = D.gaussLegendre(40), pieces = 24;
    const pts = [];
    for (let p = 0; p < pieces; p++) {
      const a = p / pieces, b = (p + 1) / pieces, c = (a + b) / 2, r = (b - a) / 2;
      for (let i = 0; i < GL.x.length; i++) {
        const w = c + r * GL.x[i];
        const lg = Math.log(2) + 0.5 * Math.log(1 - w * w) + (qdf - 1) * Math.log(w) - ((f + qdf - 1) / 2) * Math.log(f + qdf * F * w * w);
        const bb = Math.sqrt(nu * (1 - w * w) / (f + qdf * F * w * w));
        pts.push({ lw: lg + Math.log(GL.w[i] * r), bb });
      }
    }
    const mx = Math.max(...pts.map((p) => p.lw));
    pts.forEach((p) => { p.w = Math.exp(p.lw - mx); });
    const ratio = (t) => { let N = 0, Dd = 0; for (const p of pts) { N += p.w * h(t * p.bb); Dd += p.w * h(-t * p.bb); } return N / Dd; };
    return D.solveMonotone(ratio, K, 0.0001, 20, true, 1e-10);
  }

  /* items: [{label, mean, n, origMean}] ; returns result object */
  function compareMeans(items, { method, alpha = 0.05, mse, df, F, qdf, kratio, order = 'asc' }) {
    const k = items.length;
    const sorted = items.map((it) => ({ ...it })).sort((a, b) => a.mean - b.mean);
    const means = sorted.map((s) => s.mean);
    const r = harmonic(sorted.map((s) => s.n));
    const se = Math.sqrt(mse / r);
    const res = { method, alpha, k, r, se, mse, df, rows: sorted, info: [] };
    if (k < 2) { sorted.forEach((s) => (s.letters = 'a')); return res; }
    if (!(df > 0) || !isFinite(mse) || mse < 0) throw new Error(T('Mean comparisons require a valid non-negative error mean square and positive error degrees of freedom.'));
    const eqTol = (i, j) => Math.abs(means[j] - means[i]) <= 1e-12 * Math.max(1, Math.abs(means[i]), Math.abs(means[j]));
    let homog;
    if (mse === 0) {
      if (!['tukey', 'snk', 'lsd', 'bonferroni', 'wallerduncan', 'scottknott'].includes(method)) throw new Error('Unknown test: ' + method);
      res.dms = 0;
      res.info.push([T('Minimum significant difference (MSD)'), 0], [T('Note'), T('Error mean square is zero: unequal means are treated as significantly different.')]);
      if (method === 'scottknott') {
        const groups = [];
        let start = 0;
        for (let i = 1; i < k; i++) if (!eqTol(i - 1, i)) { groups.push([start, i - 1]); start = i; }
        groups.push([start, k - 1]);
        groups.forEach(([a, b], g) => { for (let x = a; x <= b; x++) sorted[x].letters = letterName(g); });
        res.groups = groups.length;
        if (order === 'desc') res.rows = sorted.slice().reverse();
        return res;
      }
      if (method === 'wallerduncan' && !(F > 1)) {
        res.info.push([T('k-ratio'), kratio || (alpha <= 0.01 ? 500 : alpha >= 0.1 ? 50 : 100)], [T('Note'), T('F ≤ 1: no differences are declared by the Waller–Duncan test')]);
        homog = () => true;
      } else {
        homog = eqTol;
      }
    } else if (method === 'tukey') {
      const qv = D.qtukey(1 - alpha, k, df), dms = qv * se;
      res.info.push([T('Minimum significant difference (MSD)'), dms], [T('Studentized range q'), qv]);
      res.dms = dms; homog = (i, j) => means[j] - means[i] <= dms * (1 + 1e-12);
    } else if (method === 'snk') {
      const dmsP = [0, 0];
      for (let p = 2; p <= k; p++) { dmsP[p] = D.qtukey(1 - alpha, p, df) * se; res.info.push([T('MSD for {0} means', p), dmsP[p]]); }
      const H = Array.from({ length: k }, () => new Array(k).fill(false));
      for (let len = k; len >= 1; len--) for (let i = 0; i + len - 1 < k; i++) {
        const j = i + len - 1;
        H[i][j] = len === 1 || (means[j] - means[i] <= dmsP[len] * (1 + 1e-12)) || (i > 0 && H[i - 1][j]) || (j < k - 1 && H[i][j + 1]);
      }
      homog = (i, j) => H[i][j];
    } else if (method === 'lsd' || method === 'bonferroni') {
      const a = method === 'bonferroni' ? alpha / (k * (k - 1) / 2) : alpha;
      const tv = D.qt(1 - a / 2, df), dms = tv * Math.sqrt(2) * se;
      if (method === 'bonferroni') res.info.push([T('Per-comparison significance level'), a]);
      res.info.push([T('Minimum significant difference (MSD)'), dms], [T('Critical t'), tv]);
      res.dms = dms; homog = (i, j) => means[j] - means[i] <= dms * (1 + 1e-12);
    } else if (method === 'wallerduncan') {
      const K = kratio || (alpha <= 0.01 ? 500 : alpha >= 0.1 ? 50 : 100);
      if (!(F > 1)) {
        res.info.push([T('k-ratio'), K], [T('Note'), T('F ≤ 1: no differences are declared by the Waller–Duncan test')]);
        homog = () => true;
      } else if (!isFinite(F)) {
        res.info.push([T('k-ratio'), K], [T('F value'), F], [T('Minimum significant difference (MSD)'), 0]);
        res.dms = 0; homog = eqTol;
      } else {
        const tb = wallerT(K, F, qdf || k - 1, df), dms = tb * Math.sqrt(2) * se;
        res.info.push([T('k-ratio'), K], [T('F value'), F], [T('Critical value of t (Waller–Duncan)'), tb], [T('Minimum significant difference (MSD)'), dms]);
        res.dms = dms; homog = (i, j) => means[j] - means[i] <= dms * (1 + 1e-12);
      }
    } else if (method === 'scottknott') {
      const groups = scottKnottGroups(means, mse, r, df, alpha);
      groups.forEach(([a, b], g) => { for (let x = a; x <= b; x++) sorted[x].letters = letterName(g); });
      res.groups = groups.length;
      if (order === 'desc') res.rows = sorted.slice().reverse();
      return res;
    } else throw new Error('Unknown test: ' + method);
    const letters = lettersFromIntervals(k, homog);
    sorted.forEach((s, i) => (s.letters = letters[i]));
    if (order === 'desc') res.rows = sorted.slice().reverse();
    return res;
  }

  /* Dunnett's test: every mean against the control, at position c of items: [{ label, mean, n }]. Each comparison uses its own
     numbers of replicates. */
  function dunnett(items, c, { mse, df, alpha }) {
    if (!(df > 0) || !isFinite(mse) || mse < 0) throw new Error(T('Mean comparisons require a valid non-negative error mean square and positive error degrees of freedom.'));
    const control = items[c], others = items.filter((_, i) => i !== c), lambdas = others.map((x) => Math.sqrt(x.n / (x.n + control.n)));
    const crit = mse > 0 ? D.qdunnett(1 - alpha, lambdas, df) : 0;
    const rows = others.map((x) => {
      const d = x.mean - control.mean, diff = Math.abs(d) <= 1e-12 * Math.max(1, Math.abs(x.mean), Math.abs(control.mean)) ? 0 : d;
      const se = Math.sqrt(mse * (1 / x.n + 1 / control.n)), t = diff === 0 ? 0 : diff / se, p = D.pdunnett(Math.abs(t), lambdas, df, true);
      return { ...x, diff, se, df, t, p, crit, lo: diff - crit * se, hi: diff + crit * se, significant: p < alpha };
    });
    return { control, rows };
  }

  // ---------------- contrasts ----------------
  function contrasts(items, coefSets, { mse, df }) {
    const kq = items.length;
    return coefSets.map((cs) => {
      const c = cs.coefs;
      let est = 0, v = 0, sumc = 0;
      items.forEach((it, i) => { const ci = c[i] || 0; est += ci * it.mean; v += ci * ci / it.n; sumc += ci; });
      if (v === 0) return { name: cs.name, coefs: c, estimate: est, variance: 0, se: 0, t: NaN, pT: NaN, F: NaN, pF: NaN, ss: NaN, scheffeF: NaN, pScheffe: NaN, sumc };
      if (!(mse >= 0) || !isFinite(mse)) return { name: cs.name, coefs: c, estimate: est, variance: NaN, se: NaN, t: NaN, pT: NaN, F: NaN, pF: NaN, ss: est * est / v, scheffeF: NaN, pScheffe: NaN, sumc };
      const varC = mse * v, se = Math.sqrt(varC);
      const t = se > 0 ? est / se : (est === 0 ? 0 : Math.sign(est) * Infinity);
      const pT = df > 0 ? (se > 0 ? 2 * D.pt(-Math.abs(t), df) : (est === 0 ? 1 : 0)) : NaN;
      const Fv = t * t, ss = est * est / v;
      const scheffeF = kq > 1 ? Fv / (kq - 1) : NaN, pS = kq > 1 && df > 0 ? D.pf(scheffeF, kq - 1, df, true) : NaN;
      return { name: cs.name, coefs: c, estimate: est, variance: varC, se, t, pT, F: Fv, pF: pT, ss, scheffeF, pScheffe: pS, sumc };
    });
  }

  // ---------------- regression on quantitative levels ----------------
  const REG_TERMS = [
    null,
    { label: 'X', f: (x) => x }, { label: 'X^2', f: (x) => x ** 2 }, { label: 'X^3', f: (x) => x ** 3 },
    { label: 'X^4', f: (x) => x ** 4 }, { label: 'X^5', f: (x) => x ** 5 }, { label: 'X^6', f: (x) => x ** 6 },
    { label: 'SQRT(X)', f: Math.sqrt }, { label: 'X^(1/3)', f: Math.cbrt }, { label: '1/X', f: (x) => 1 / x },
    { label: 'Log(X)', f: Math.log10 }, { label: 'Ln(X)', f: Math.log }, { label: 'Sin(X)', f: Math.sin },
    { label: 'Cos(X)', f: Math.cos }, { label: 'Tan(X)', f: Math.tan }, { label: '1/(X + 0.5)', f: (x) => 1 / (x + 0.5) },
    { label: 'Exp(X)', f: Math.exp }, { label: 'Exp[-(X^2)/2]', f: (x) => Math.exp(-x * x / 2) }, { label: 'Log2(X)', f: Math.log2 },
    { label: 'Sinh(X)', f: Math.sinh }, { label: 'Cosh(X)', f: Math.cosh }, { label: 'Tanh(X)', f: Math.tanh },
    { label: 'Cot(X)', f: (x) => 1 / Math.tan(x) }, { label: 'Ln(X)*Tan(X)', f: (x) => Math.log(x) * Math.tan(x) },
    { label: 'Exp(X)*Sinh(X)', f: (x) => Math.exp(x) * Math.sinh(x) },
  ];
  function regressionOnLevels(items, termIds, { mse, df }) {
    // items: [{x, mean, n}]
    const X0 = items.map((it) => Number(it.x));
    if (X0.some((v) => !isFinite(v))) throw new Error(T('Regression requires a numeric (quantitative) factor.'));
    const w = items.map((it) => it.n), ym = items.map((it) => it.mean);
    const W = L.sum(w), gm = L.sum(items.map((it) => it.n * it.mean)) / W;
    const ssFactor = L.sum(items.map((it) => it.n * (it.mean - gm) ** 2));
    const dfFactor = items.length - 1;
    const cols = termIds.map((id) => { const T = REG_TERMS[id]; return { id, label: T.label, v: X0.map(T.f) }; });
    for (const c of cols) if (c.v.some((v) => !isFinite(v))) throw new Error(T('Term {0} is undefined for some level of X (e.g. log or 1/X of 0).', c.label));
    // sequential SS
    const seq = [];
    let prevSSR = 0;
    const models = [];
    const usable = [];
    for (let m = 1; m <= cols.length; m++) {
      const X = items.map((_, i) => [1, ...cols.slice(0, m).map((c) => c.v[i])]);
      const fit = L.lstsq(X, ym, w);
      const fitted = X.map((row) => L.dot(row, fit.b));
      const ssr = L.sum(items.map((it, i) => it.n * (fitted[i] - gm) ** 2));
      const dSS = Math.max(0, ssr - prevSSR);
      const aliased = fit.aliased[m];
      seq.push({ label: cols[m - 1].label, df: aliased ? 0 : 1, ss: aliased ? 0 : dSS });
      if (!aliased) {
        prevSSR = ssr;
        usable.push(m - 1);
        const yScale = Math.max(...ym.map(Math.abs)) || 1;
        const coefs = Array.from(fit.b).map((b, j) => {
          if (fit.aliased[j]) return { name: j === 0 ? 'b0' : 'b' + j, term: j === 0 ? T('Intercept') : cols[j - 1].label, estimate: b, se: NaN, t: NaN, p: NaN, aliased: true };
          const se = mse >= 0 && isFinite(mse) ? Math.sqrt(mse * fit.ginv[j][j]) : NaN;
          let t = NaN, p = NaN;
          if (se > 0) { t = b / se; p = df > 0 ? 2 * D.pt(-Math.abs(t), df) : NaN; }
          else if (se === 0) {
            const isZeroB = Math.abs(b) * Math.sqrt(fit.XtX[j][j] / W) <= 1e-12 * yScale;
            t = isZeroB ? 0 : Math.sign(b) * Infinity;
            p = df > 0 ? (isZeroB ? 1 : 0) : NaN;
          }
          return { name: j === 0 ? 'b0' : 'b' + j, term: j === 0 ? T('Intercept') : cols[j - 1].label, estimate: b, se, t, p, aliased: false };
        });
        const nTermsUsed = 1 + fit.aliased.slice(1).filter((a) => !a).length;
        const lackDf = dfFactor - (nTermsUsed - 1);
        models.push({ terms: cols.slice(0, m).map((c) => c.label), termIds: termIds.slice(0, m), coefs, r2: ssFactor > 0 ? ssr / ssFactor : NaN, ssr, fitted, lackDf, lackSS: Math.max(0, ssFactor - ssr), b: Array.from(fit.b) });
      }
    }
    const dfReg = seq.reduce((s, r) => s + r.df, 0);
    const devDf = dfFactor - dfReg, devSS = Math.max(0, ssFactor - prevSSR);
    const table = [...seq.map((r) => ({ ...r })), { label: T('Deviation from regression'), df: devDf, ss: devSS }];
    table.forEach((r) => {
      r.ms = r.df > 0 ? r.ss / r.df : NaN;
      if (r.df > 0 && df > 0) {
        if (mse > 0) { r.F = r.ms / mse; r.p = D.pf(r.F, r.df, df, true); }
        else if (mse === 0) { r.F = r.ms > 0 ? Infinity : 0; r.p = r.ms > 0 ? 0 : 1; }
      }
    });
    table.push({ label: T('Error'), df, ss: mse * df, ms: mse });
    return { ssFactor, dfFactor, table, models, x: X0, means: ym, ns: w };
  }

  // ---------------- complex variance (Satterthwaite) ----------------
  function complexVariance(fit, { b, k, ea, eb }) {
    const E = fit.errorList;
    const A = E[ea - 1], B = E[eb - 1];
    if (!A || !B) throw new Error(T('Complex variance: error number out of range (the analysis has {0} errors).', E.length));
    if (!(k > 0) || !isFinite(b)) throw new Error(T('Complex variance: k must be positive and b must be finite.'));
    if (!(A.df > 0 && B.df > 0)) throw new Error(T('Complex variance: both error terms must have positive degrees of freedom.'));
    const num = A.ms + b * B.ms;
    if (!(num >= 0)) throw new Error(T('Complex variance: resulting variance is negative.'));
    const vc = num / k;
    const den = A.ms * A.ms / A.df + (b * B.ms) ** 2 / B.df;
    const dfv = den > 0 ? num * num / den : NaN;
    // Sisvar convention: Satterthwaite DF rounded to the nearest integer
    return { mse: vc, df: isFinite(dfv) ? Math.max(1, Math.round(dfv)) : NaN, dfExact: dfv, A, B, b, k };
  }

  // Which error tests a given factor name (its main effect term), else fallback
  function errorForFactor(fit, name, fallbackRow) {
    const r = fit.rows.find((r) => r.term.type === 'effect' && r.term.all.length === 1 && r.term.all[0] === name);
    return (r && r.error) || (fallbackRow && fallbackRow.error) || fit.residual;
  }

  const fmtLevel = (v) => String(v);

  /* Build the report blocks for one response/transform. plan.options: { [termIndex]: [ {test, alpha, unfold, contrasts, regTerms, complex, kratio} ] } */
  function analyze(data, terms, yName, transform, plan, settings = {}) {
    const fit = fitModel(data, terms, yName, transform);
    const blocks = [];
    const tlabel = transform && transform !== 'none' ? ' — ' + T('transformation: {0}', fit.tfLabel) : '';
    blocks.push({ type: 'heading', level: 2, text: T('Response variable: {0}', yName) + tlabel });
    // ANOVA table
    const trows = [];
    for (const r of fit.rows) {
      trows.push([r.term.type === 'error' ? `${r.errorName} (${r.term.label})` : r.label, r.df, r.ss, r.ms, r.term.type === 'error' ? '' : r.F, r.term.type === 'error' ? '' : r.p]);
    }
    trows.push([fit.residual.label, fit.residual.df, fit.residual.ss, fit.residual.ms, '', '']);
    trows.push([T('Corrected total'), fit.n - 1, fit.sst, '', '', '']);
    blocks.push({ type: 'table', title: T('Analysis of variance'), columns: [T('Source of variation'), T('DF'), T('SS'), T('MS'), T('F'), T('Pr > F')], kinds: ['text', 'int', 'num', 'num', 'num', 'p'], rows: trows, emphasizeLast: true });
    const notes = fit.cv.map((c) => [fit.cv.length > 1 ? T('CV {0} (%)', '(' + c.name + ')') : T('CV (%)'), c.cv]);
    notes.push([T('Overall mean'), fit.ybar], [T('Number of observations'), fit.n]);
    if (transform && transform !== 'none') notes.push([T('Overall mean (original scale)'), fit.ybarOrig]);
    blocks.push({ type: 'kv', rows: notes });
    blocks.push(...modelWarnings(data, fit));
    if (fit.errorList.length === 1 && fit.residual.df > 0 && unbalancedPairs(fit).length) {
      const t3 = type3SS(fit);
      if (t3.aliased) {
        const red = redundantTerms(fit);
        blocks.push({ type: 'note', text: red.length
          ? T('Type III sums of squares are not shown because the model contains duplicate or redundant terms ({0}).', listSome(red, 4))
          : T('Type III sums of squares are not shown because some factor combinations have no data (aliased effects).') });
      }
      else {
        const rows3 = t3.rows.map((r) => [r.label, r.df, r.ss, r.ms, r.F, r.p]);
        rows3.push([fit.residual.label, fit.residual.df, fit.residual.ss, fit.residual.ms, '', '']);
        rows3.push([T('Corrected total'), fit.n - 1, fit.sst, '', '', '']);
        blocks.push({ type: 'table', title: T('Type III sums of squares (each source adjusted for all others)'), columns: [T('Source of variation'), T('DF'), T('SS'), T('MS'), T('F'), T('Pr > F')], kinds: ['text', 'int', 'num', 'num', 'num', 'p'], rows: rows3, emphasizeLast: true });
      }
    }
    for (const r of fit.rows) if (r.term.type === 'error' && r.df === 0) blocks.push({ type: 'warning', text: T('{0} ({1}) has zero degrees of freedom — check the model.', r.errorName, r.term.label) });
    if (settings.check) blocks.push(...(root.Assumptions || require('./assumptions.js')).blocks(fit));

    // options per source
    const opts = plan || {};
    fit.rows.forEach((row, ti) => {
      const list = opts[ti] || [];
      for (const op of list) {
        if (!op || op.test === 'none') continue;
        try { blocks.push(...runOption(fit, row, op, settings)); }
        catch (e) { blocks.push({ type: 'warning', text: `${row.label}: ${e.message}` }); }
      }
    });
    return { fit, blocks };
  }

  // What a reader should know before trusting the table: rows that were not used, and models that do not test what they seem to
  function modelWarnings(data, fit) {
    const out = [], warn = (text) => out.push({ type: 'warning', text });
    if (fit.leftOut.rows) warn(T('Rows with {2} left out for having no value in {3}: {0} of {1}.', fit.leftOut.rows, fit.leftOut.rows + fit.n, fit.yName, fit.leftOut.factors.join(', ')));
    const { values, copied = [] } = data.columns.find((c) => c.name === fit.yName);
    const copies = fit.idx.filter((i) => typeof copied[i] === 'number' && copied[i] === values[i]).length; // an edited cell is no longer a copy
    if (copies) warn(T('{0} of the {1} values of {2} were copied from merged cells when the file was opened, and each counts as a separate observation. If a merged cell holds a single measurement, delete the copies, or the tests may find differences that are not real.', copies, fit.n, fit.yName));
    for (const nm of Object.keys(fit.F)) { const w = mergedCodesWarning(data.columns.find((c) => c.name === nm)); if (w) out.push(w); }
    const terms = fit.rows.map((r) => r.term);
    fit.rows.forEach((r, i) => {
      const pooled = pooledEffects(terms, i);
      if (pooled.length) warn(r.term.type === 'error'
        ? T('{0} ({1}) also contains the effect of {2}, which is not listed before it. List {2} first, or the tests that use this error will be wrong.', r.errorName, r.term.label, pooled.join(', '))
        : T('{0} also contains the effect of {1}, which is not listed before it, so its F test is not a test of the interaction alone.', r.label, pooled.join(', ')));
      if (r.term.type === 'effect' && r.df === 0) warn(cellStats(fit, r.term.all).length < 2
        ? T('{0} has a single level in the rows used, so it cannot be tested.', r.label)
        : T('{0} has zero degrees of freedom, because the sources listed before it already contain it. Check the order of the sources.', r.label));
    });
    const pairs = unbalancedPairs(fit);
    if (pairs.length) warn(T('The data are unbalanced ({0}). Sums of squares are sequential (type I): each source is adjusted only for the sources listed before it, so the order matters.', listSome(pairs, 4)));
    return out;
  }
  /* Unbalanced data: adjusted means of a term when the model allows them, otherwise the warning that plain averages are compared.
     Balanced data return nothing and keep the plain averages. */
  function adjustment(fit, term) {
    const mixed = notAdjustedFor(fit, term.all);
    if (!mixed.length) return { blocks: [], res: null };
    const res = M.adjustedMeans(fit, term.all, cellStats(fit, term.all));
    if (res.reason) return { res: null, blocks: [{ type: 'warning', text: T('These are plain averages of {0}, not adjusted for {1}. Because the data are unbalanced, the differences below can come from {1} instead of {0}.', term.label, mixed.join(', ')) + ' ' + T('Adjusted means could not be calculated: {0}.', res.reason) }] };
    const blocks = [{ type: 'note', text: T('Adjusted means: the data are unbalanced, so the means of {0} are adjusted for {1}. Each one is what the model predicts when every level of the other sources has the same weight.', term.label, mixed.join(', ')) }];
    if (res.variances) blocks.push({ type: 'note', text: T('The model has {0} errors. Their variances are estimated together by REML, and the degrees of freedom of each comparison by Satterthwaite’s method.', fit.errorList.length) + (res.atZero.length ? ' ' + T('The variance of {0} came out negative and was set to zero.', res.atZero.join(', ')) : '') });
    if (res.onlyObserved) blocks.push({ type: 'note', text: T('Some combinations of the other sources have no data, so the adjusted means are averages over the combinations that do. This changes the level of all the means, not their differences.') });
    const lost = res.cells.filter((c) => !isFinite(c.adj)).map((c) => c.levels.map(fmtLevel).join(' × '));
    if (lost.length) blocks.push({ type: 'warning', text: T('No adjusted mean can be calculated for {0}: {1}, because some combinations with the other sources have no data. These levels are left out of the comparisons.', term.label, listSome(lost, 8)) });
    return { res, blocks };
  }
  // F tests of adjusted means: [name, F test] per family
  const adjustedF = (list) => ({ type: 'table', title: T('F test of the adjusted means'), columns: [T('Source of variation'), T('DF'), T('Error DF'), T('F'), T('Pr > F')], kinds: ['text', 'int', list.every(([, f]) => !f || Number.isInteger(f.df2)) ? 'int' : 'num', 'num', 'p'],
    rows: list.map(([name, f]) => (f ? [name, f.df1, f.df2, f.F, f.p] : [name, 0, '', '', ''])) });

  const TEST_NAMES = { tukey: 'Tukey test', snk: 'Student–Newman–Keuls (SNK) test', bonferroni: 'Bonferroni t test', lsd: 't test (LSD)', scottknott: 'Scott–Knott test', wallerduncan: 'Waller–Duncan k-ratio t test', dunnett: 'Dunnett test (comparisons with a control)', contrasts: 'Contrasts', regression: 'Regression analysis' };

  function runOption(fit, row, op, settings) {
    const blocks = [];
    const transformed = fit.transform && fit.transform !== 'none';
    const term = row.term;
    const alpha = op.alpha > 0 && op.alpha < 1 ? op.alpha : 0.05;
    if (term.all.length === 1) {
      const E = row.error || fit.residual;
      const cs = cellStats(fit, term.all);
      const items = cs.map((c) => ({ label: fmtLevel(c.levels[0]), x: c.levels[0], mean: c.mean, n: c.n, origMean: c.origMean }));
      blocks.push({ type: 'heading', level: 3, text: T('{0} for source {1}', T(TEST_NAMES[op.test]), row.label) + (op.test === 'regression' || op.test === 'contrasts' ? '' : ' — ' + T('significance level {0}', alpha)) });
      const adj = adjustment(fit, term);
      blocks.push(...adj.blocks);
      const fam = adj.res && M.family(adj.res, cs.map((_, i) => i));
      if (fam) blocks.push(adjustedF([[row.label, fam.F]]));
      blocks.push(...applyTest(items, op, { fam, mse: E.ms, df: E.df, F: row.F, qdf: row.df, alpha, factor: term.all[0], transformed, errLabel: E.errorName || E.label }, settings));
      return blocks;
    }
    // interaction / nested: unfold
    const U = op.unfold && term.all.includes(op.unfold) ? op.unfold : term.factors[0];
    const others = term.all.filter((n) => n !== U);
    const rule = unfoldRule(fit.rows.map((r) => r.term), fit.rows.indexOf(row), U, (f) => cellStats(fit, [f]).length);
    const adj = adjustment(fit, term);
    if (adj.res) return [...blocks, ...unfoldAdjusted(fit, row, op, settings, U, others, adj)];
    // Values filled in by the dialog count the levels of the whole file; the rows used can have fewer
    const cx = op.complex && op.complex.use && op.complex.auto ? { ...op.complex, ...rule, use: !!(rule && rule.k) } : op.complex;
    let mse, df, errLabel;
    if (cx && cx.use) {
      const cv = complexVariance(fit, cx);
      mse = cv.mse; df = cv.df; errLabel = T('Complex variance');
      blocks.push({ type: 'heading', level: 3, text: T('Unfolding {0} within each level of {1} (source {2})', U, others.join('*'), row.label) });
      blocks.push({ type: 'kv', rows: [
        [T('Complex variance VC = [MS({0}) + b·MS({1})] / k', cv.A.errorName, cv.B.errorName), cv.mse],
        ['b', cv.b], ['k', cv.k],
        [T('MS {0} (DF {1})', cv.A.errorName || cv.A.label, cv.A.df), cv.A.ms], [T('MS {0} (DF {1})', cv.B.errorName || cv.B.label, cv.B.df), cv.B.ms],
        [T('Satterthwaite degrees of freedom (exact)'), cv.dfExact], [T('Degrees of freedom used (rounded)'), cv.df]] });
      if (rule && rule.k && ['ea', 'eb', 'b', 'k'].some((x) => rule[x] !== cx[x])) blocks.push({ type: 'warning', text: T('To compare {0} within {1}, this model calls for error a = {2}, error b = {3}, b = {4} and k = {5}. Other values were used.', U, others.join('*'), rule.ea, rule.eb, rule.b, rule.k) });
    } else {
      const E = errorForFactor(fit, U, row);
      mse = E.ms; df = E.df; errLabel = E.errorName || E.label;
      blocks.push({ type: 'heading', level: 3, text: T('Unfolding {0} within each level of {1} (source {2})', U, others.join('*'), row.label) });
      if (rule) blocks.push({ type: 'warning', text: rule.k
        ? T('Comparing {0} within {1} mixes two errors, but only {2} was used, so the results below can be wrong. Use the complex variance with error a = {3}, error b = {4}, b = {5} and k = {6}.', U, others.join('*'), errLabel, rule.ea, rule.eb, rule.b, rule.k)
        : T('Comparing {0} within {1} mixes several errors, but only {2} was used, so the results below can be wrong. Consider a complex variance.', U, others.join('*'), errLabel) });
    }
    blocks.push(...adj.blocks);
    const combos = cellStats(fit, others);
    const slices = combos.map((c) => {
      const filt = (i) => others.every((nm, j) => String(fit.F[nm][fit.idx[i]]) === String(c.levels[j]));
      const cells = cellStats(fit, [U], filt);
      const tot = L.sum(cells.map((x) => x.sum)), nn = L.sum(cells.map((x) => x.n)), m = tot / nn;
      const ss = L.sum(cells.map((x) => x.n * (x.mean - m) ** 2));
      const dfS = cells.length - 1;
      const ms = dfS > 0 ? ss / dfS : NaN;
      const F = mse > 0 ? ms / mse : (mse === 0 && dfS > 0 ? (ms > 0 ? Infinity : 0) : NaN);
      const p = dfS > 0 && df > 0 && isFinite(ms) ? D.pf(F, dfS, df, true) : NaN;
      return { name: others.map((nm, j) => `${nm} = ${c.levels[j]}`).join(', '), cells, ss, df: dfS, ms, F, p };
    });
    const arows = slices.map((s) => [T('{0} within {1}', U, s.name), s.df, s.ss, s.ms, s.F, s.p]);
    arows.push([errLabel, df, mse * df, mse, '', '']);
    blocks.push({ type: 'table', title: T('Analysis of variance of the unfolding of {0}', U), columns: [T('Source of variation'), T('DF'), T('SS'), T('MS'), T('F'), T('Pr > F')], kinds: ['text', 'num', 'num', 'num', 'num', 'p'], rows: arows });
    for (const s of slices) {
      if (s.cells.length < 2) continue;
      blocks.push({ type: 'heading', level: 4, text: T(TEST_NAMES[op.test]) + ' — ' + T('{0} within {1}', U, s.name) + (op.test === 'regression' || op.test === 'contrasts' ? '' : ' (' + T('significance level {0}', alpha) + ')') });
      const items = s.cells.map((c) => ({ label: fmtLevel(c.levels[0]), x: c.levels[0], mean: c.mean, n: c.n, origMean: c.origMean }));
      blocks.push(...applyTest(items, op, { mse, df, F: s.F, qdf: s.df, alpha, factor: U, transformed, errLabel, slice: s.name }, settings));
    }
    return blocks;
  }

  // Unfolding with adjusted means. Every comparison has its own error, so no complex variance has to be chosen.
  function unfoldAdjusted(fit, row, op, settings, U, others, adj) {
    const term = row.term, transformed = fit.transform && fit.transform !== 'none', alpha = op.alpha > 0 && op.alpha < 1 ? op.alpha : 0.05;
    const blocks = [{ type: 'heading', level: 3, text: T('Unfolding {0} within each level of {1} (source {2})', U, others.join('*'), row.label) }, ...adj.blocks];
    const at = (c, f) => c.levels[term.all.indexOf(f)];
    const slices = cellStats(fit, others).map((c) => {
      const idx = adj.res.cells.flatMap((x, i) => (others.every((f, j) => String(at(x, f)) === String(c.levels[j])) ? [i] : []));
      return { name: others.map((nm, j) => `${nm} = ${c.levels[j]}`).join(', '), n: idx.length, fam: M.family(adj.res, idx) };
    });
    blocks.push(adjustedF(slices.map((s) => [T('{0} within {1}', U, s.name), s.fam.F])));
    for (const s of slices) {
      if (s.n < 2) continue;
      blocks.push({ type: 'heading', level: 4, text: T(TEST_NAMES[op.test]) + ' — ' + T('{0} within {1}', U, s.name) + (op.test === 'regression' || op.test === 'contrasts' ? '' : ' (' + T('significance level {0}', alpha) + ')') });
      const items = s.fam.all.map((c) => ({ label: fmtLevel(at(c, U)), x: at(c, U), n: c.n }));
      blocks.push(...applyTest(items, op, { fam: s.fam, alpha, factor: U, transformed, errLabel: fit.residual.errorName, slice: s.name }, settings));
    }
    return blocks;
  }
  function applyTest(items, op, ctx, settings) {
    const blocks = [];
    const { mse, df, alpha, transformed, fam } = ctx;
    if (fam) items = items.map((it, i) => ({ ...it, mean: fam.all[i].adj }));
    const meanLabel = fam ? T('Adjusted mean') : T('Mean');
    if (op.test === 'contrasts') {
      if (fam && fam.k < 2) return [{ type: 'warning', text: T('Fewer than two adjusted means can be compared here.') }];
      const sets = (op.contrasts || []).map((c) => ({ name: c.name, coefs: items.map((it) => Number(c.coefs[String(it.x)] ?? c.coefs[it.label] ?? 0)) }));
      const res = fam ? M.contrasts(fam, sets) : contrasts(items, sets, { mse, df }), ownDf = fam && fam.mse === null;
      blocks.push({ type: 'table', title: T('Contrast coefficients'), columns: [T('Level'), meanLabel, 'n', ...sets.map((s) => s.name)], kinds: ['text', 'num', 'int', ...sets.map(() => 'num')], rows: items.map((it, i) => [it.label, it.mean, it.n, ...sets.map((s) => s.coefs[i])]) });
      blocks.push({ type: 'table', title: T('Contrast estimates and tests'), columns: [T('Contrast'), T('Estimate'), T('Variance'), T('Std. error'), ...(ownDf ? [T('DF')] : []), 't', T('Pr > |t|'), 'F', T('Pr > F'), T('Scheffé F'), T('Pr (Scheffé)')], kinds: ['text', 'num', 'num', 'num', ...(ownDf ? ['num'] : []), 'num', 'p', 'num', 'p', 'num', 'p'],
        rows: res.map((r) => [r.name, r.estimate, r.variance, r.se, ...(ownDf ? [r.df] : []), r.t, r.pT, r.F, r.pF, r.scheffeF, r.pScheffe]) });
      res.forEach((r) => { if (Math.abs(r.sumc) > 1e-9) blocks.push({ type: 'warning', text: T('Coefficients of {0} do not sum to zero.', r.name) }); });
      if (!ownDf) blocks.push({ type: 'kv', rows: [[T('Error mean square'), fam ? fam.mse : mse], [T('Error degrees of freedom'), fam ? fam.dfE : df]] });
      return blocks;
    }
    if (op.test === 'regression') {
      if (fam && fam.k < 2) return [{ type: 'warning', text: T('Fewer than two adjusted means can be compared here.') }];
      const ids = op.regTerms && op.regTerms.length ? op.regTerms : [1, 2], level = fam && new Map(fam.all.map((c, i) => [c, items[i].x]));
      if (fam) items = items.filter((it) => isFinite(it.mean));
      const reg = fam ? M.regression(fam, ids.map((id) => ({ id, ...REG_TERMS[id] })), (c) => level.get(c)) : regressionOnLevels(items, ids, { mse, df });
      blocks.push({ type: 'table', title: T('Regression analysis of variance (sequential sums of squares)'), columns: [T('Source of variation'), T('DF'), T('SS'), T('MS'), T('F'), T('Pr > F')], kinds: ['text', 'num', 'num', 'num', 'num', 'p'],
        rows: reg.table.map((r) => [r.label, r.df, r.ss ?? '', r.ms ?? '', r.F ?? '', r.p ?? '']) });
      reg.models.forEach((m, mi) => {
        blocks.push({ type: 'heading', level: 5, text: T('Model {0}', mi + 1) + `: Y = b0 + ${m.terms.map((t, j) => 'b' + (j + 1) + '·' + t).join(' + ')}` });
        blocks.push({ type: 'table', columns: [T('Parameter'), T('Term'), T('Estimate'), T('Std. error'), 't', T('Pr > |t|')], kinds: ['text', 'text', 'num', 'num', 'num', 'p'],
          rows: m.coefs.map((c) => [c.name, c.term, c.aliased ? T('aliased') : c.estimate, c.aliased ? '' : c.se, c.aliased ? '' : c.t, c.aliased ? '' : c.p]) });
        const kv = [[T('R² (%)'), 100 * m.r2], ...(m.ssr === undefined ? [] : [[T('Sum of squares of the model'), m.ssr]])];
        if (m.lackDf > 0) { const msl = m.lackSS / m.lackDf, Fl = mse > 0 ? msl / mse : (msl > 0 ? Infinity : 0); kv.push([T('Lack of fit (deviation): DF'), m.lackDf], [T('Lack of fit F'), fam ? m.lackF : Fl], [T('Lack of fit Pr > F'), fam ? m.lackP : df > 0 ? D.pf(Fl, m.lackDf, df, true) : NaN, 'p']); }
        blocks.push({ type: 'kv', rows: kv });
      });
      blocks.push({ type: 'table', title: T('Observed and fitted means'), columns: ['X', 'n', fam ? meanLabel : T('Observed mean'), ...reg.models.map((_, i) => T('Fitted (model {0})', i + 1))], kinds: ['text', 'int', 'num', ...reg.models.map(() => 'num')],
        rows: items.map((it, i) => [it.label, it.n, it.mean, ...reg.models.map((m) => m.fitted[i])]) });
      const last = reg.models[reg.models.length - 1];
      if (last) blocks.push({ type: 'chart', kind: 'regression', title: ctx.slice ? T('{0} within {1}', ctx.factor, ctx.slice) : ctx.factor, xLabel: ctx.factor, yLabel: T('Mean'), x: reg.x, y: reg.means, termIds: last.termIds, b: last.b });
      return blocks;
    }
    if (op.test === 'dunnett') return comparisonWithControl(items, op, ctx);
    if (fam) return comparisonOfAdjusted(items, op, ctx, settings);
    const res = compareMeans(items, { method: op.test, alpha, mse, df, F: ctx.F, qdf: ctx.qdf, kratio: op.kratio, order: settings.order });
    const head = [[T('Error mean square ({0})', ctx.errLabel), mse], [T('Error degrees of freedom'), df], [T('Harmonic mean of the number of replicates (r)'), res.r], [T('Standard error of a mean'), res.se], ...res.info];
    if (res.groups) head.push([T('Number of groups'), res.groups]);
    blocks.push({ type: 'kv', rows: head });
    const cols = [T('Level'), 'n', transformed ? T('Mean (transformed)') : T('Mean'), ...(transformed ? [T('Original mean')] : []), T('Groups')];
    const kinds = ['text', 'int', 'num', ...(transformed ? ['num'] : []), 'text'];
    blocks.push({ type: 'table', columns: cols, kinds, rows: res.rows.map((r) => [r.label, r.n, r.mean, ...(transformed ? [r.origMean] : []), r.letters]), groupsCol: cols.length - 1 });
    blocks.push({ type: 'note', text: T('Means followed by the same letter do not differ significantly.') });
    return blocks;
  }

  // One line when two values are the same, otherwise the smallest and the largest
  const span = (label, [a, b]) => (Math.abs(b - a) <= 1e-9 * Math.abs(b) ? [[label, b]] : [[label + ' — ' + T('smallest'), a], [label + ' — ' + T('largest'), b]]);
  const rangeOf = (v) => [Math.min(...v), Math.max(...v)];

  // Table of Dunnett's test, for plain averages or adjusted means. The control comes first, without a comparison.
  function comparisonWithControl(items, op, ctx) {
    const { fam, alpha, transformed } = ctx, c = items.findIndex((x) => String(x.x) === String(op.control)), stop = (text) => [{ type: 'warning', text }];
    if (c < 0) return stop(T('Control level "{0}" not found.', op.control ?? ''));
    if (items.length < 2) return stop(T('Dunnett test requires at least 2 groups.'));
    if (fam && !isFinite(items[c].mean)) return stop(T('No adjusted mean can be calculated for the control ({0}), so the other levels cannot be compared with it.', items[c].label));
    if (fam && fam.k < 2) return stop(T('Fewer than two adjusted means can be compared here.'));
    const { control, rows } = fam ? M.dunnett(fam, fam.cells.indexOf(fam.all[c]), alpha) : dunnett(items, c, ctx);
    const mse = fam ? fam.mse : ctx.mse, ownDf = mse === null, crit = rangeOf(rows.map((r) => r.crit)); // null: several errors, so each comparison has its own DF
    const head = [[T('Control'), items[c].label], ...(ownDf ? [] : [[T('Error mean square ({0})', ctx.errLabel), mse]]), ...span(T('Error degrees of freedom'), rangeOf(rows.map((r) => r.df)))];
    if (mse === 0) head.push([T('Note'), T('Error mean square is zero: unequal means are treated as significantly different.')]);
    else if (crit[1] - crit[0] <= 1e-9) head.push([T('Critical |t| (Dunnett)'), crit[1]], ...span(T('Minimum significant difference (MSD)'), rangeOf(rows.map((r) => r.crit * r.se))));
    const names = fam && new Map(fam.all.map((x, i) => [x.levels, items[i].label])), pct = +(100 * (1 - alpha)).toFixed(2);
    const versus = (f) => (r) => (r === control ? '' : f(r));
    const cols = [[T('Level'), 'text', (r) => (fam ? names.get(r.levels) : r.label)], ['n', 'int', (r) => r.n]];
    if (fam) cols.push([T('Plain average'), 'num', (r) => r.mean], [T('Adjusted mean'), 'num', (r) => r.adj], ...(transformed ? [[T('Adjusted mean (original scale)'), 'num', (r) => r.adjOrig]] : []));
    else cols.push([transformed ? T('Mean (transformed)') : T('Mean'), 'num', (r) => r.mean], ...(transformed ? [[T('Original mean'), 'num', (r) => r.origMean]] : []));
    cols.push([T('Difference from control'), 'num', versus((r) => r.diff)], [T('Std. error'), 'num', versus((r) => r.se)], ...(ownDf ? [[T('DF'), 'num', versus((r) => r.df)]] : []), ['t', 'num', versus((r) => r.t)],
      [T('Adjusted p'), 'p', versus((r) => r.p)], [T('Significant'), 'text', versus((r) => (r.significant ? T('yes') : T('no')))], [T('Lower {0}% CI', pct), 'num', versus((r) => r.lo)], [T('Upper {0}% CI', pct), 'num', versus((r) => r.hi)]);
    return [{ type: 'kv', rows: head }, { type: 'table', alpha, columns: cols.map((x) => x[0]), kinds: cols.map((x) => x[1]), rows: [control, ...rows].map((r) => cols.map((x) => x[2](r))) }];
  }

  // Table of a multiple comparison of adjusted means
  function comparisonOfAdjusted(items, op, ctx, settings) {
    const { fam, alpha, transformed } = ctx, blocks = [];
    if (fam.k < 2) return [{ type: 'warning', text: T('Fewer than two adjusted means can be compared here.') }];
    const res = M.compare(fam, { method: op.test, alpha, kratio: op.kratio, order: settings.order }, { letterName, scottKnottGroups, wallerT });
    const head = fam.mse === null ? span(T('Error degrees of freedom'), res.dfRange) : [[T('Error mean square ({0})', ctx.errLabel), fam.mse], [T('Error degrees of freedom'), fam.dfE]];
    head.push(...span(T('Standard error of a difference'), res.sed), ...res.info);
    if (res.dms) head.push(...span(T('Minimum significant difference (MSD)'), res.dms));
    if (res.groups) head.push([T('Number of groups'), res.groups]);
    blocks.push({ type: 'kv', rows: head });
    const label = new Map(fam.all.map((c, i) => [c.levels, items[i].label])), lost = fam.all.filter((c) => !isFinite(c.adj)).map((c) => ({ ...c, letters: '' }));
    const cols = [T('Level'), 'n', T('Plain average'), T('Adjusted mean'), T('Std. error'), ...(transformed ? [T('Adjusted mean (original scale)')] : []), T('Groups')];
    blocks.push({ type: 'table', columns: cols, kinds: ['text', 'int', 'num', 'num', 'num', ...(transformed ? ['num'] : []), 'text'], groupsCol: cols.length - 1,
      rows: [...res.rows, ...lost].map((r) => [label.get(r.levels), r.n, r.mean, r.adj, r.se, ...(transformed ? [r.adjOrig] : []), r.letters]) });
    blocks.push({ type: 'note', text: T('Means followed by the same letter do not differ significantly.') + ' ' + (op.test === 'scottknott' ? T('This test needs one standard error for all the means, so it uses the average one.') : T('Each pair is compared with its own standard error.')) });
    return blocks;
  }

  // Sources with the same factors as an earlier one, which only repeat its combinations: the second "A" of "A, A", or A(B) after A*B
  function redundantTerms(fit) {
    const seen = new Set(), repeats = ({ term }) => { const k = [...new Set(term.all)].sort().join('\u0001'); return seen.has(k) || !seen.add(k); };
    return [...new Set(fit.rows.filter(repeats).map((r) => r.label))];
  }
  /* Type III sums of squares: each source adjusted for all the others, whatever the order they are listed in.
     A source is given what its cells hold beyond the simpler sources of the model, with the same weight for every cell. That is
     the interaction alone in "A, B, A*B", and A, B and their interaction in "Block, A*B". Together the sources then span
     exactly the fitted model, so its error is the one of the table. These are SAS's type III sums of squares.
     aliased: two sources are the same, or combinations without data keep the sources from being told apart. */
  function type3SS(fit) {
    const n = fit.n, E = fit.residual, notShown = { aliased: true, rows: [] };
    const id = (names) => names.slice().sort().join('\u0001');
    const cellsOf = (names) => { // the cell of each observation, and one observation of each cell
      const seen = new Map(), first = [], of = new Int32Array(n);
      for (let i = 0; i < n; i++) {
        const k = names.map((nm) => String(fit.F[nm][fit.idx[i]])).join('\u0001');
        if (!seen.has(k)) { seen.set(k, first.length); first.push(i); }
        of[i] = seen.get(k);
      }
      return { of, first };
    };
    // Factors of every source, plus the ones that two sources share (A in "A*B, A*C"), down to the general mean
    const sets = new Map(), ids = fit.rows.map((r) => { const s = [...new Set(r.term.all)]; sets.set(id(s), s); return id(s); });
    if (sets.size < ids.length) return notShown;
    sets.set('', []);
    for (const a of sets.values()) for (const b of sets.values()) { const s = a.filter((f) => b.includes(f)); if (!sets.has(id(s))) sets.set(id(s), s); }

    const X = Array.from({ length: n }, () => []), columns = new Map();
    for (const [key, s] of sets) {
      const inside = [...sets.values()].filter((m) => m.length < s.length && covers(s, m));
      const margins = inside.filter((m) => !inside.some((o) => o.length > m.length && covers(o, m)));
      for (const a of margins) for (const b of margins) {
        if (a === b) break;
        const { first } = cellsOf([...new Set([...a, ...b])]);
        if (!crossBalanced({ F: fit.F, idx: first.map((i) => fit.idx[i]), n: first.length }, a, b)) return notShown;
      }
      const { of, first } = cellsOf(s), nc = first.length, basis = new L.SeqBasis(nc), y0 = new Float64Array(nc);
      const indicators = (group) => { const c = Array.from({ length: Math.max(...group) + 1 }, () => new Float64Array(nc)); group.forEach((g, j) => { c[g][j] = 1; }); return c; };
      for (const m of margins) { const g = cellsOf(m).of; basis.add(indicators(first.map((i) => g[i])), y0); }
      const known = basis.Q.length, from = X[0].length;
      basis.add(indicators(first.map((_, j) => j)), y0);
      for (const q of basis.Q.slice(known)) for (let i = 0; i < n; i++) X[i].push(q[of[i]]);
      columns.set(key, Array.from({ length: X[0].length - from }, (_, j) => from + j));
    }
    const full = L.lstsq(X, Float64Array.from(fit.y, (v) => v - fit.ybar), null, L.SEQ_TOL);
    if (full.rank < X[0].length) return notShown;

    const rows = fit.rows.map((r, i) => {
      const c = columns.get(ids[i]), df = c.length;
      if (!df) return { label: r.label, df, ss: 0, ms: NaN, F: NaN, p: NaN };
      const b = c.map((j) => full.b[j]), G = c.map((j) => c.map((m) => full.ginv[j][m]));
      const ss = fit.clean(L.dot(b, L.matVec(L.inverse(G), b))), ms = ss / df;
      if (!(E.df > 0)) return { label: r.label, df, ss, ms, F: NaN, p: NaN };
      const F = E.ms > 0 ? ms / E.ms : ms > 0 ? Infinity : 0;
      return { label: r.label, df, ss, ms, F, p: isFinite(F) ? D.pf(F, df, E.df, true) : 0 };
    });
    return { aliased: false, rows };
  }

  const Anova = { parseModel, parseTerm, makeTerm, fitModel, cellStats, compareMeans, scottKnottGroups, wallerT, dunnett, contrasts, regressionOnLevels, complexVariance, unfoldRule, mergedCodes, mergedCodesWarning, redundantTerms, type3SS, analyze, levelsOf, naturalCompare, isMissing, TRANSFORMS, REG_TERMS, TEST_NAMES };
  root.Anova = Anova;
  if (typeof module !== 'undefined' && module.exports) module.exports = Anova;
})(typeof globalThis !== 'undefined' ? globalThis : this);
