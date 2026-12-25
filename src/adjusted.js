/* VarStat — adjusted means (estimated marginal means) for unbalanced data. The method is described in docs/adjusted-means.md.
   A mean is the model's prediction averaged over the other sources, with the same weight for each of their levels.
   One error: least squares, with the residual mean square and its DF.
   Several errors: every error=TERM is a random effect. Variances by REML, means by generalized least squares, DF by Satterthwaite's
   method for each comparison. Variances may be negative, so on balanced data all of this gives the mean squares of the ANOVA table. */
(function (root) {
  'use strict';
  const D = root.Dist || require('./dist.js');
  const L = root.LinAlg || require('./linalg.js');
  const T = (s, ...a) => (root.I18N ? root.I18N.t(s, ...a) : s.replace(/\{(\d+)\}/g, (m, i) => a[i]));
  const SEP = '\u0001';
  const dot = L.dot;

  // ---------------- small matrix helpers ----------------
  // Cholesky factor of a symmetric matrix, or null when it is not positive definite
  function cholesky(A) {
    const n = A.length, G = L.zeros(n, n);
    for (let j = 0; j < n; j++) for (let i = j; i < n; i++) {
      let s = A[i][j]; const Gi = G[i], Gj = G[j];
      for (let k = 0; k < j; k++) s -= Gi[k] * Gj[k];
      if (i === j) { if (!(s > 1e-14 * Math.abs(A[j][j]))) return null; Gi[j] = Math.sqrt(s); } else Gi[j] = s / Gj[j];
    }
    return G;
  }
  const forward = (G, b) => { const x = Float64Array.from(b); for (let i = 0; i < x.length; i++) { let s = x[i]; const Gi = G[i]; for (let k = 0; k < i; k++) s -= Gi[k] * x[k]; x[i] = s / Gi[i]; } return x; };
  const backward = (G, b) => { const x = Float64Array.from(b); for (let i = x.length - 1; i >= 0; i--) { let s = x[i]; for (let k = i + 1; k < x.length; k++) s -= G[k][i] * x[k]; x[i] = s / G[i][i]; } return x; };
  const cholSolve = (G, b) => backward(G, forward(G, b));
  const quad = (a, M, b) => { let s = 0; for (let i = 0; i < a.length; i++) if (a[i] !== 0) s += a[i] * dot(M[i], b); return s; };
  // Eigenvalues and eigenvectors (rows of V) of a symmetric matrix, by Jacobi rotations
  function eigenSym(A0) {
    const n = A0.length, A = A0.map((r) => Float64Array.from(r)), V = L.zeros(n, n);
    for (let i = 0; i < n; i++) V[i][i] = 1;
    for (let sweep = 0; sweep < 60; sweep++) {
      let off = 0, diag = 0;
      for (let i = 0; i < n; i++) { diag += A[i][i] ** 2; for (let j = i + 1; j < n; j++) off += A[i][j] ** 2; }
      if (off <= 1e-30 * diag || off === 0) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        if (A[p][q] === 0) continue;
        const th = (A[q][q] - A[p][p]) / (2 * A[p][q]), t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const x = A[k][p], y = A[k][q]; A[k][p] = c * x - s * y; A[k][q] = s * x + c * y; }
        for (let k = 0; k < n; k++) { const x = A[p][k], y = A[q][k]; A[p][k] = c * x - s * y; A[q][k] = s * x + c * y; }
        for (let k = 0; k < n; k++) { const x = V[p][k], y = V[q][k]; V[p][k] = c * x - s * y; V[q][k] = s * x + c * y; }
      }
    }
    return { values: A.map((r, i) => r[i]), vectors: V };
  }

  // ---------------- the fitted model ----------------
  // Orthonormal basis that keeps the coordinates of every column added to it
  class Basis {
    constructor(n) { this.n = n; this.Q = []; }
    add(col) {
      const v = Float64Array.from(col), n0 = Math.sqrt(dot(v, v)), r = new Float64Array(this.Q.length + 1);
      for (let pass = 0; pass < 2; pass++) this.Q.forEach((q, k) => { const d = dot(q, v); r[k] += d; if (d !== 0) for (let i = 0; i < v.length; i++) v[i] -= d * q[i]; });
      const nv = Math.sqrt(dot(v, v)), active = nv > L.SEQ_TOL * n0; // the rank rule of the sums of squares
      if (active) { for (let i = 0; i < v.length; i++) v[i] /= nv; r[this.Q.length] = nv; this.Q.push(v); }
      return { r, active };
    }
    coords(y) { return Float64Array.from(this.Q, (q) => dot(q, y)); }
  }

  const cache = new WeakMap();
  function modelOf(fit) { let m = cache.get(fit); if (!m) { m = buildModel(fit); cache.set(fit, m); } return m; }

  function buildModel(fit) {
    const n = fit.n, val = (f, i) => String(fit.F[f][fit.idx[i]]);
    const effects = fit.terms.filter((t) => t.type === 'effect'), errors = fit.terms.filter((t) => t.type === 'error');
    const columnsOf = (t) => {
      const map = new Map();
      for (let i = 0; i < n; i++) { const k = t.all.map((f) => val(f, i)).join(SEP); let c = map.get(k); if (!c) map.set(k, c = new Float64Array(n)); c[i] = 1; }
      return map;
    };
    const B = new Basis(n), cols = [];
    const put = (c) => { const j = cols.length; cols.push(B.add(c)); return j; };
    put(new Float64Array(n).fill(1));
    const terms = effects.map((t) => { const at = new Map(); for (const [k, c] of columnsOf(t)) at.set(k, put(c)); return { all: t.all, at }; });
    const rankX = B.Q.length;
    const m = { n, val, effects, terms, cols, rankX, parents: nesting(fit, effects, val), dfE: fit.residual.df, mse: fit.residual.ms };
    if (errors.length) {
      const Z = errors.map((t) => { const from = B.Q.length, r = [...columnsOf(t).values()].map((c) => B.add(c).r); return { r, from, to: B.Q.length }; });
      const dim = B.Q.length;
      m.G = Z.map(({ r }) => { const G = L.zeros(dim, dim); for (const c of r) for (let i = 0; i < c.length; i++) if (c[i] !== 0) for (let j = 0; j < c.length; j++) G[i][j] += c[i] * c[j]; return G; });
      m.blocks = Z;
    }
    const centred = (y, mean) => B.coords(Float64Array.from(y, (v) => v - mean));
    m.z = centred(fit.y, fit.ybar); m.zOrig = centred(fit.yOrig, fit.ybarOrig);
    if (errors.length) {
      if (!(m.dfE > 0) || !(fit.residual.ss > 0) || m.blocks.some((b) => b.to === b.from)) m.failed = true;
      else if (!estimateVariances(m, fit)) {
        // Units of unequal size can make a negative variance impossible: hold such a variance at zero, as R's lmer does
        const negative = m.v ? Array.from(m.v.subarray(0, -1), (v) => v < 0) : [];
        m.atZero = errors.flatMap((t, k) => (negative[k] ? [t.label] : []));
        for (const x of ['G', 'blocks']) m[x] = m[x].filter((_, k) => !negative[k]);
        m.failed = !m.atZero.length || !estimateVariances(m, fit);
      }
    }
    return m;
  }

  /* Factors that hold each factor: those written in parentheses, as in Block(Rep), and those the data show, when every level of
     a factor occurs in a single level of another. */
  function nesting(fit, effects, val) {
    const facs = [...new Set(effects.flatMap((t) => t.all))], parents = new Map(), nLev = new Map(facs.map((f) => { const s = new Set(); for (let i = 0; i < fit.n; i++) s.add(val(f, i)); return [f, s.size]; }));
    for (const f of facs) {
      const own = effects.filter((t) => t.factors.includes(f)).map((t) => t.within);
      const p = new Set(own.length ? own[0].filter((g) => own.every((w) => w.includes(g))) : []);
      for (const g of facs) {
        if (g === f || nLev.get(g) < 2 || nLev.get(g) > nLev.get(f) || (nLev.get(g) === nLev.get(f) && facs.indexOf(g) > facs.indexOf(f))) continue;
        const map = new Map(); let one = true;
        for (let i = 0; one && i < fit.n; i++) { const k = val(f, i), v = val(g, i); if (!map.has(k)) map.set(k, v); else one = map.get(k) === v; }
        if (one) p.add(g);
      }
      parents.set(f, p);
    }
    return parents;
  }
  function ancestors(parents, names) {
    const out = new Set(), todo = [...names];
    while (todo.length) for (const g of parents.get(todo.pop()) || []) if (!out.has(g) && !names.includes(g)) { out.add(g); todo.push(g); }
    return out;
  }

  /* Weights of the model columns in the mean of one combination of levels of `names`; null when it needs a cell with no data.
     onlyObserved averages the sources that do not involve `names` over the combinations present in the data. That moves all the
     means by the same amount, and allows them when, say, a year is missing at one location. */
  function weightsFor(m, names, levels, onlyObserved) {
    const target = new Map(names.map((f, j) => [f, String(levels[j])]));
    const rows = []; for (let i = 0; i < m.n; i++) if (names.every((f) => m.val(f, i) === target.get(f))) rows.push(i);
    const fixed = new Map(target); // what holds a compared level is known: the rep of a block, the type of an entry
    for (const g of ancestors(m.parents, names)) if (rows.length && rows.every((i) => m.val(g, i) === m.val(g, rows[0]))) fixed.set(g, m.val(g, rows[0]));
    const w = new Float64Array(m.cols.length); w[0] = 1;
    const free = (t) => [...new Set([...t.all, ...ancestors(m.parents, t.all)])].filter((f) => !fixed.has(f));
    let common = null;
    for (const t of m.terms) {
      if (onlyObserved && !t.all.some((f) => fixed.has(f))) {
        if (!common) {
          const nuis = [...new Set(m.terms.filter((x) => !x.all.some((f) => fixed.has(f))).flatMap((x) => x.all))], seen = new Map();
          for (let i = 0; i < m.n; i++) { const k = nuis.map((f) => m.val(f, i)).join(SEP); if (!seen.has(k)) seen.set(k, i); }
          common = [...seen.values()];
        }
        for (const i of common) w[t.at.get(t.all.map((f) => m.val(f, i)).join(SEP))] += 1 / common.length;
        continue;
      }
      // spread the weight over the free factors, holders first
      const order = [], left = free(t);
      while (left.length) { const i = left.findIndex((f) => ![...m.parents.get(f)].some((g) => left.includes(g))); order.push(...left.splice(i < 0 ? 0 : i, 1)); }
      let combos = [{ at: fixed, w: 1 }];
      for (const f of order) {
        const held = [...m.parents.get(f)], next = [], memo = new Map();
        for (const c of combos) {
          const by = held.filter((g) => c.at.has(g)), k = by.map((g) => c.at.get(g)).join(SEP);
          let lev = memo.get(k);
          if (!lev) { lev = new Set(); for (let i = 0; i < m.n; i++) if (by.every((g) => m.val(g, i) === c.at.get(g))) lev.add(m.val(f, i)); memo.set(k, lev); }
          for (const v of lev) next.push({ at: new Map(c.at).set(f, v), w: c.w / lev.size });
        }
        combos = next;
      }
      for (const c of combos) { const j = t.at.get(t.all.map((f) => c.at.get(f)).join(SEP)); if (j === undefined) return null; w[j] += c.w; }
    }
    return w;
  }
  // Coordinates c of an estimable function (c'·Q'X = weights), or null when the data cannot estimate it
  function estimable(m, w) {
    if (!w) return null;
    const c = new Float64Array(m.rankX); let k = 0;
    const at = (col) => { let s = 0; for (let i = 0; i < Math.min(col.r.length, k); i++) s += c[i] * col.r[i]; return s; };
    for (let j = 0; j < m.cols.length; j++) {
      const col = m.cols[j], s = at(col);
      if (col.active) { c[k] = (w[j] - s) / col.r[k]; k++; } else if (Math.abs(w[j] - s) > 1e-7) return null;
    }
    return c;
  }

  // ---------------- several errors: variances by REML ----------------
  // Sets m.v (one variance per error term, then the residual one). False when they do not give every comparison a variance.
  function estimateVariances(m, fit) {
    const a = m.rankX, dim = m.z.length, q = dim - a, K = m.G.length, dfE = m.dfE, ssE = fit.residual.ss;
    const z2 = m.z.subarray(a), G2 = m.G.map((G) => G.slice(a).map((r) => r.subarray(a)));
    // Starting values: mean squares of each error after all the effects, and their expectations
    let v = new Float64Array(K + 1); v[K] = ssE / dfE;
    for (let k = K - 1; k >= 0; k--) {
      const lo = m.blocks[k].from - a, hi = m.blocks[k].to - a; let ss = 0; const tr = new Float64Array(K);
      for (let i = lo; i < hi; i++) { ss += z2[i] ** 2; for (let l = 0; l < K; l++) tr[l] += G2[l][i][i]; }
      let e = ss - (hi - lo) * v[K]; for (let l = k + 1; l < K; l++) e -= tr[l] * v[l];
      v[k] = e / tr[k];
    }
    const evaluate = (v, full) => {
      if (!(v[K] > 0)) return null;
      const S = L.zeros(q, q);
      for (let i = 0; i < q; i++) { for (let k = 0; k < K; k++) for (let j = 0; j < q; j++) S[i][j] += v[k] * G2[k][i][j]; S[i][i] += v[K]; }
      const C = cholesky(S); if (!C) return null;
      const u = cholSolve(C, z2); let ld = 0; for (let i = 0; i < q; i++) ld += 2 * Math.log(C[i][i]);
      const out = { C, ll: -0.5 * (ld + dot(z2, u) + dfE * Math.log(v[K]) + ssE / v[K]) };
      if (!full) return out;
      // S⁻¹·dS/dv for each variance, then gradient, expected and observed information
      const id = L.zeros(q, q); for (let i = 0; i < q; i++) id[i][i] = 1;
      const M = [...G2, id].map((G) => L.transpose(L.transpose(G).map((c) => cholSolve(C, c)))), Gu = [...G2.map((G) => L.matVec(G, u)), u], SGu = Gu.map((x) => cholSolve(C, Float64Array.from(x)));
      out.grad = new Float64Array(K + 1); out.exp = L.zeros(K + 1, K + 1); out.obs = L.zeros(K + 1, K + 1);
      for (let k = 0; k <= K; k++) {
        let tr = 0; for (let i = 0; i < q; i++) tr += M[k][i][i];
        out.grad[k] = -0.5 * (tr - dot(u, Gu[k]));
        for (let l = 0; l <= K; l++) { let t = 0; for (let i = 0; i < q; i++) for (let j = 0; j < q; j++) t += M[k][i][j] * M[l][j][i]; out.exp[k][l] = t / 2; out.obs[k][l] = dot(Gu[k], SGu[l]) - t / 2; }
      }
      out.grad[K] -= 0.5 * (dfE / v[K] - ssE / v[K] ** 2);
      out.exp[K][K] += dfE / (2 * v[K] ** 2); out.obs[K][K] += ssE / v[K] ** 3 - dfE / (2 * v[K] ** 2);
      return out;
    };
    let cur = evaluate(v, true);
    if (!cur) { for (let k = 0; k < K; k++) v[k] = Math.max(0, v[k]); cur = evaluate(v, true); }
    let done = false;
    for (let it = 0; cur && it < 200 && !done; it++) {
      const C = cholesky(cur.obs) || cholesky(cur.exp); if (!C) break;
      const step = cholSolve(C, cur.grad), decrement = dot(step, cur.grad);
      if (decrement < 1e-18) { done = true; break; }
      let h = 1, nxt = null;
      for (; h > 1e-12; h /= 2) { const w = v.map((x, i) => x + h * step[i]), e = evaluate(w); if (e && e.ll >= cur.ll - 1e-12 * Math.abs(cur.ll)) { nxt = w; break; } }
      if (!nxt) { done = decrement < 1e-8; break; }
      v = nxt; cur = evaluate(v, true);
    }
    if (!done || !cur) { m.v = null; return false; }
    const info = cholesky(cur.obs) || cholesky(cur.exp);
    m.v = v; m.C22 = cur.C;
    m.vcov = L.zeros(K + 1, K + 1); for (let k = 0; k <= K; k++) { const e = new Float64Array(K + 1); e[k] = 1; cholSolve(info, e).forEach((x, l) => { m.vcov[l][k] = x; }); }
    const all = L.zeros(dim, dim); for (let i = 0; i < dim; i++) { for (let k = 0; k < K; k++) for (let j = 0; j < dim; j++) all[i][j] += v[k] * m.G[k][i][j]; all[i][i] += v[K]; }
    return cholesky(all) !== null;
  }

  // ---------------- adjusted means ----------------
  /* Adjusted means of the combinations of `names` found in `cells` (from cellStats). Returns { cells, reason }: every cell gets
     adj, se and adjOrig (NaN when not estimable); reason says why nothing could be calculated. */
  function adjustedMeans(fit, names, cells) {
    const m = modelOf(fit);
    if (m.failed) return { reason: T('the variances of the errors cannot be estimated from these data') };
    if (!(m.dfE > 0)) return { reason: T('there are no degrees of freedom for the error') };
    const found = (x) => x.filter(Boolean).length;
    let c = cells.map((x) => estimable(m, weightsFor(m, names, x.levels, false))), onlyObserved = false;
    if (found(c) < cells.length) { const alt = cells.map((x) => estimable(m, weightsFor(m, names, x.levels, true))); if (found(alt) > found(c)) { c = alt; onlyObserved = true; } }
    if (found(c) < 2) return { reason: T('the levels share too few combinations of the other sources, or some combinations have no data') };
    const several = !!m.v, K = several ? m.G.length : 0, a = m.rankX, dim = m.z.length;
    // a mean is ybar + A[i]·z, with variance A[i]'·S·A[i]
    const A = c.map((ci) => {
      if (!ci) return null;
      const out = new Float64Array(dim); out.set(ci);
      if (several) { const s = new Float64Array(dim - a); for (let k = 0; k < K; k++) for (let i = 0; i < a; i++) if (ci[i] !== 0) for (let j = 0; j < s.length; j++) s[j] += m.v[k] * ci[i] * m.G[k][i][a + j]; cholSolve(m.C22, s).forEach((x, j) => { out[a + j] = -x; }); }
      return out;
    });
    const k = cells.length, parts = [...(m.G || []), null].map((G) => { const GA = A.map((x) => x && (G ? L.matVec(G, x) : x)); return A.map((x) => Float64Array.from(GA, (y) => (x && y ? dot(x, y) : NaN))); });
    const v = several ? m.v : [m.mse], V = L.zeros(k, k);
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) for (let l = 0; l <= K; l++) V[i][j] += v[l] * parts[l][i][j];
    const out = cells.map((x, i) => ({ ...x, adj: A[i] ? fit.ybar + dot(A[i], m.z) : NaN, adjOrig: A[i] ? fit.ybarOrig + dot(A[i], m.zOrig) : NaN, se: Math.sqrt(Math.max(0, V[i][i])) }));
    // Satterthwaite DF of a variance that is linear in the estimated variances: var = Σ v[l]·g[l]
    const dfOf = (g) => { if (!several) return m.dfE; let s = 0; for (let l = 0; l <= K; l++) s += v[l] * g[l]; return 2 * s * s / quad(g, m.vcov, g); };
    return { cells: out, V, parts, dfOf, onlyObserved, mse: several ? null : m.mse, dfE: m.dfE, variances: m.v || null, atZero: m.atZero || [] };
  }

  /* One set of means to compare: `idx` picks the cells. Everything below takes contrasts h over those cells. */
  function family(res, idx) {
    const all = idx.map((i) => res.cells[i]), keep = idx.filter((i) => isFinite(res.cells[i].adj)), cells = keep.map((i) => res.cells[i]);
    const sub = (M) => keep.map((i) => Float64Array.from(keep, (j) => M[i][j]));
    const V = sub(res.V), parts = res.parts.map(sub), means = cells.map((c) => c.adj), k = keep.length;
    const dfFor = (h) => res.dfOf(parts.map((P) => quad(h, P, h)));
    // Largest rounding error of a mean, so that equal means stay equal when the error variance is zero
    const eps = 1e-12 * Math.max(1e-300, ...means.map(Math.abs));
    const contrast = (h) => { const est = dot(h, means), variance = Math.max(0, quad(h, V, h)); return { est: Math.abs(est) <= eps * dot(h, h) ? 0 : est, variance, df: dfFor(h) }; };
    // Wald F test that all the contrasts in H are zero; denominator DF as in Fai and Cornelius (1996)
    function wald(H) {
      if (res.mse === 0) { const any = H.some((h) => contrast(h).est !== 0); return { F: any ? Infinity : 0, df1: H.length, df2: res.dfE, p: any ? 0 : 1 }; }
      const HV = H.map((h) => L.matVec(V, h)), { values, vectors } = eigenSym(H.map((h) => Float64Array.from(HV, (x) => dot(h, x)))), top = Math.max(...values);
      let q = 0, sum = 0, E = 0; const dfs = [];
      values.forEach((d, i) => {
        if (!(d > 1e-9 * top)) return;
        const h = new Float64Array(k); vectors[i].forEach((x, r) => { for (let j = 0; j < k; j++) h[j] += x * H[r][j]; });
        const c = dot(h, means); q++; sum += c * c / d; dfs.push(dfFor(h));
      });
      const F = sum / q, lo = Math.min(...dfs), hi = Math.max(...dfs);
      for (const x of dfs) if (x > 2) E += x / (x - 2);
      const df2 = hi - lo <= 1e-8 * hi ? hi : lo <= 2 ? 2 : 2 * E / (E - q);
      return { F, df1: q, df2, p: D.pf(F, q, df2, true) };
    }
    const unit = (i, j) => { const h = new Float64Array(k); h[i] = 1; h[j] = -1; return h; };
    const F = k > 1 ? wald(Array.from({ length: k - 1 }, (_, i) => unit(i, k - 1))) : null;
    return { all, cells, V, k, means, eps, contrast, wald, unit, F, mse: res.mse, dfE: res.dfE, variances: res.variances, dfOf: res.dfOf, parts };
  }

  // Letters for any pattern of differences: insert and absorb (Piepho 2004). same(i, j) tells whether i and j do not differ.
  function lettersFor(k, same, letterName) {
    let sets = [new Set(Array.from({ length: k }, (_, i) => i))];
    for (let j = 1; j < k; j++) for (let i = 0; i < j; i++) {
      if (same(i, j)) continue;
      const hit = sets.filter((s) => s.has(i) && s.has(j)); if (!hit.length) continue;
      const kept = sets.filter((s) => !(s.has(i) && s.has(j)));
      for (const s of hit) for (const drop of [j, i]) { const t = new Set(s); t.delete(drop); if (!kept.some((u) => t.size <= u.size && [...t].every((x) => u.has(x)))) kept.push(t); }
      sets = kept;
    }
    const seq = sets.map((s) => [...s].sort((a, b) => a - b)).sort((a, b) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return b.length - a.length; });
    const out = Array.from({ length: k }, () => []);
    seq.forEach((s, g) => s.forEach((i) => out[i].push(letterName(g))));
    return out.map((l) => l.join(' '));
  }

  /* Multiple comparisons of a family. tools: { letterName, scottKnottGroups, wallerT } from anova.js */
  function compare(fam, { method, alpha = 0.05, kratio, order = 'asc' }, tools) {
    const { k, F } = fam, by = fam.means.map((_, i) => i).sort((a, b) => fam.means[a] - fam.means[b]);
    const rows = by.map((i) => ({ ...fam.cells[i], letters: 'a' })), res = { method, alpha, k, rows, info: [] };
    if (k < 2) return res;
    const pairs = new Map(), key = (i, j) => i * k + j;
    for (let j = 1; j < k; j++) for (let i = 0; i < j; i++) { const c = fam.contrast(fam.unit(by[j], by[i])); pairs.set(key(i, j), { d: c.est, sed: Math.sqrt(c.variance), df: c.df }); }
    const list = [...pairs.values()], tight = list.reduce((a, b) => (b.sed < a.sed ? b : a)), wide = list.reduce((a, b) => (b.sed > a.sed ? b : a));
    const dfLo = Math.min(...list.map((p) => p.df)), dfHi = Math.max(...list.map((p) => p.df)), oneDf = dfHi - dfLo <= 1e-8 * dfHi;
    Object.assign(res, { sed: [tight.sed, wide.sed], dfRange: oneDf ? [dfHi, dfHi] : [dfLo, dfHi] });
    const flip = () => { if (order === 'desc') res.rows = rows.slice().reverse(); return res; };
    const exact = fam.mse === 0;
    if (exact) res.info.push([T('Note'), T('Error mean square is zero: unequal means are treated as significantly different.')]);
    if (method === 'scottknott' && !exact) {
      // the test needs one variance for all the means: half the average variance of a difference
      const g = fam.parts.map((P) => { let s = 0; for (let j = 1; j < k; j++) for (let i = 0; i < j; i++) s += P[i][i] + P[j][j] - 2 * P[i][j]; return s / (k * (k - 1)); });
      const v = fam.variances || [fam.mse], s2 = g.reduce((s, x, l) => s + x * v[l], 0);
      const groups = tools.scottKnottGroups(rows.map((r) => r.adj), s2, 1, fam.dfOf(g), alpha);
      groups.forEach(([a, b], i) => { for (let x = a; x <= b; x++) rows[x].letters = tools.letterName(i); });
      res.groups = groups.length;
      res.info.push([T('Average standard error of a difference'), Math.sqrt(2 * s2)]);
      return flip();
    }
    const m = k * (k - 1) / 2, a = method === 'bonferroni' ? alpha / m : alpha, K = kratio || (alpha <= 0.01 ? 500 : alpha >= 0.1 ? 50 : 100), range = method === 'tukey' || method === 'snk';
    const none = method === 'wallerduncan' && !(F.F > 1);
    let tb = NaN;
    if (method === 'wallerduncan') { res.info.push([T('k-ratio'), K]); if (none) res.info.push([T('Note'), T('F ≤ 1: no differences are declared by the Waller–Duncan test')]); else if (isFinite(F.F)) res.info.push([T('Critical value of t (Waller–Duncan)'), tb = tools.wallerT(K, F.F, F.df1, F.df2)]); }
    else if (!range && !['lsd', 'bonferroni', 'scottknott'].includes(method)) throw new Error('Unknown test: ' + method);
    // critical value of |d| / SED for a range of p means
    const memo = new Map();
    const crit = (p, df) => { if (method === 'wallerduncan') return tb; const id = (range ? p : 0) + ':' + (oneDf ? dfHi : df); if (!memo.has(id)) memo.set(id, range ? D.qtukey(1 - alpha, p, oneDf ? dfHi : df) / Math.SQRT2 : D.qt(1 - a / 2, oneDf ? dfHi : df)); return memo.get(id); };
    const differ = (x, p) => {
      if (Math.abs(x.d) <= 2 * fam.eps || none) return false;
      if (exact) return true;
      const t = Math.abs(x.d) / x.sed;
      if (!range || oneDf) return t > crit(p, x.df) * (1 + 1e-12);
      // the critical value falls as the DF grow, so most pairs are settled by the two extremes
      if (t > crit(p, dfLo)) return true; if (t <= crit(p, dfHi)) return false;
      return D.ptukey(t * Math.SQRT2, p, x.df, true) < alpha;
    };
    let same;
    if (method === 'snk') {
      const H = Array.from({ length: k }, () => new Array(k).fill(true));
      for (let len = k; len > 1; len--) for (let i = 0; i + len <= k; i++) { const j = i + len - 1; H[i][j] = (i > 0 && H[i - 1][j]) || (j < k - 1 && H[i][j + 1]) || !differ(pairs.get(key(i, j)), len); }
      same = (i, j) => H[i][j];
    } else same = (i, j) => !differ(pairs.get(key(i, j)), k);
    const names = lettersFor(k, same, tools.letterName);
    rows.forEach((r, i) => { r.letters = names[i]; });
    if (method === 'scottknott') { res.groups = new Set(names).size; return flip(); }
    if (method === 'bonferroni') res.info.push([T('Per-comparison significance level'), a]);
    if (!exact && !none && method !== 'snk' && oneDf) { // with several errors each pair has its own critical value
      const c = crit(k, dfHi);
      if (method !== 'wallerduncan') res.info.push(range ? [T('Studentized range q'), c * Math.SQRT2] : [T('Critical t'), c]);
      res.dms = [c * tight.sed, c * wide.sed];
    }
    return flip();
  }

  // The products λi·λj closest to a correlation matrix, leaving out its diagonal
  function oneFactor(R) {
    const m = R.length, sums = R.map((r) => r.reduce((a, b) => a + b, 0)), total = sums.reduce((a, b) => a + b, 0);
    const l = sums.map((s) => (total > 0 ? s / Math.sqrt(total) : Math.SQRT1_2));
    for (let pass = 0, moved = 1; pass < 500 && moved > 1e-10; pass++) {
      moved = 0;
      for (let i = 0; i < m; i++) {
        let a = 0, b = 0; for (let j = 0; j < m; j++) if (j !== i) { a += R[i][j] * l[j]; b += l[j] * l[j]; }
        const v = b > 0 ? Math.max(-0.999, Math.min(0.999, a / b)) : 0;
        moved = Math.max(moved, Math.abs(v - l[i])); l[i] = v;
      }
    }
    return l;
  }
  /* Dunnett's test: every mean against the control, at position c of fam.cells, in the layout of anova.js. Adjusted means are
     not correlated in the simple way of plain averages, so their correlations are approximated by one factor (Hsu 1992). */
  function dunnett(fam, c, alpha) {
    const { V, cells } = fam, others = cells.map((_, i) => i).filter((i) => i !== c), exact = fam.mse === 0;
    const cov = (i, j) => V[i][j] - V[i][c] - V[c][j] + V[c][c], sd = others.map((i) => Math.sqrt(cov(i, i)));
    const lambdas = exact ? sd : oneFactor(others.map((i, a) => others.map((j, b) => cov(i, j) / (sd[a] * sd[b])))), crit = new Map();
    const rows = others.map((i) => {
      const { est: diff, variance, df } = fam.contrast(fam.unit(i, c)), se = Math.sqrt(variance), t = diff === 0 ? 0 : diff / se, p = D.pdunnett(Math.abs(t), lambdas, df, true);
      if (!crit.has(df)) crit.set(df, exact ? 0 : D.qdunnett(1 - alpha, lambdas, df));
      const half = crit.get(df) * se;
      return { ...cells[i], diff, se, df, t, p, crit: crit.get(df), lo: diff - half, hi: diff + half, significant: p < alpha };
    });
    return { control: cells[c], rows };
  }

  // Contrasts in the layout of anova.js; coefficients in the order of fam.all
  function contrasts(fam, sets) {
    return sets.map((cs) => {
      const c = cs.coefs, sumc = c.reduce((s, x) => s + (x || 0), 0), blank = { name: cs.name, coefs: c, sumc, estimate: NaN, variance: NaN, se: NaN, df: NaN, t: NaN, pT: NaN, F: NaN, pF: NaN, scheffeF: NaN, pScheffe: NaN };
      if (fam.all.some((x, i) => c[i] && !isFinite(x.adj))) return { ...blank, missing: true };
      const h = Float64Array.from(fam.cells, (x) => c[fam.all.indexOf(x)] || 0);
      if (!h.some((x) => x !== 0)) return { ...blank, estimate: 0, variance: 0, se: 0 };
      const r = fam.contrast(h), se = Math.sqrt(r.variance), t = r.est === 0 ? 0 : r.est / se, F = t * t, p = 2 * D.pt(-Math.abs(t), r.df);
      const sF = fam.k > 1 ? F / (fam.k - 1) : NaN;
      return { ...blank, estimate: r.est, variance: r.variance, se, df: r.df, t, pT: p, F, pF: p, scheffeF: sF, pScheffe: fam.k > 1 ? D.pf(sF, fam.k - 1, r.df, true) : NaN };
    });
  }

  /* Regression of the adjusted means on the levels, weighted by their covariances. With one error this equals fitting the terms
     to the plots, with the other sources in the model. terms: [{ id, label, f }] from REG_TERMS. */
  function regression(fam, terms, levelOf) {
    const { k, means } = fam, one = fam.mse !== null, s2 = one ? fam.mse : 1;
    const x = fam.cells.map((c) => Number(levelOf(c)));
    if (x.some((v) => !isFinite(v))) throw new Error(T('Regression requires a numeric (quantitative) factor.'));
    const cols = terms.map((t) => ({ ...t, v: x.map(t.f) }));
    for (const c of cols) if (c.v.some((v) => !isFinite(v))) throw new Error(T('Term {0} is undefined for some level of X (e.g. log or 1/X of 0).', c.label));
    const G = cholesky(one ? fam.parts[0] : fam.V); // one error: sums of squares; several: Wald statistics
    if (!G) throw new Error(T('the variances of the errors cannot be estimated from these data'));
    const white = (v) => forward(G, v), y = white(means), X1 = [new Array(k).fill(1), ...cols.map((c) => c.v)].map(white);
    const design = (m) => Array.from({ length: k }, (_, i) => X1.slice(0, m + 1).map((c) => c[i]));
    const ratio = (est, se) => (est === 0 ? 0 : se > 0 ? est / se : Math.sign(est) * Infinity);
    const line = (label, df, w, F, p) => ({ label, df, ss: one ? w : undefined, ms: one && df > 0 ? w / df : undefined, F, p });
    // F test of what a model leaves out of the differences between the means
    const lackOfFit = (X, df) => {
      const Q = [], span = (v, tol) => { const n0 = Math.sqrt(dot(v, v)); for (let s = 0; s < 2; s++) for (const q of Q) { const d = dot(q, v); for (let i = 0; i < k; i++) v[i] -= d * q[i]; } const nv = Math.sqrt(dot(v, v)); return nv > tol * n0 ? v.map((t) => t / nv) : null; };
      for (let j = 0; j < X[0].length; j++) { const q = span(Float64Array.from(X, (r) => r[j]), 1e-13); if (q) Q.push(q); }
      const rows = []; for (let i = 0; i < k && rows.length < df; i++) { const e = new Float64Array(k); e[i] = 1; const q = span(e, 1e-6); if (q) { Q.push(q); rows.push(backward(G, q)); } }
      return fam.wald(rows);
    };
    const total = L.lstsq(design(0), y).sse, table = [], models = [];
    let left = total, dfReg = 0, last = null;
    for (let m = 1; m <= cols.length; m++) {
      const X = design(m), fit = L.lstsq(X, y);
      if (fit.aliased[m]) { table.push(line(cols[m - 1].label, 0, 0)); continue; }
      const w = Math.max(0, left - fit.sse), lackDf = k - 1 - ++dfReg; left = fit.sse;
      const coefs = Array.from(fit.b).map((b, j) => {
        const o = { name: 'b' + j, term: j ? cols[j - 1].label : T('Intercept'), estimate: b };
        if (fit.aliased[j]) return { ...o, se: NaN, t: NaN, p: NaN, aliased: true };
        const h = backward(G, Float64Array.from(X, (r) => dot(r, fit.ginv[j]))), se = Math.sqrt(s2 * fit.ginv[j][j]), { df } = fam.contrast(h); // b = h'·means
        const t = ratio(Math.abs(b) * Math.sqrt(fit.XtX[j][j]) <= 1e-12 * Math.sqrt(dot(y, y)) ? 0 : b, se);
        return { ...o, se, df, t, p: 2 * D.pt(-Math.abs(t), df), aliased: false };
      });
      table.push(line(cols[m - 1].label, 1, w, coefs[m].t ** 2, coefs[m].p));
      last = lackDf > 0 ? lackOfFit(X, lackDf) : null;
      const fitted = x.map((_, i) => fit.b[0] + cols.slice(0, m).reduce((s, c, j) => s + fit.b[j + 1] * c.v[i], 0));
      models.push({ terms: cols.slice(0, m).map((c) => c.label), termIds: cols.slice(0, m).map((c) => c.id), coefs, r2: total > 0 ? 1 - fit.sse / total : NaN, ssr: one ? total - fit.sse : undefined, fitted, lackDf, lackF: last && last.F, lackP: last && last.p, b: Array.from(fit.b) });
    }
    const dev = models.length ? last : fam.F;
    table.push(line(T('Deviation from regression'), k - 1 - dfReg, k - 1 - dfReg > 0 ? left : 0, dev ? dev.F : undefined, dev ? dev.p : undefined));
    if (one) table.push({ label: T('Error'), df: fam.dfE, ss: fam.mse * fam.dfE, ms: fam.mse });
    return { table, models, x, means };
  }

  const Adjusted = { adjustedMeans, family, compare, dunnett, contrasts, regression, lettersFor, eigenSym };
  root.Adjusted = Adjusted;
  if (typeof module !== 'undefined' && module.exports) module.exports = Adjusted;
})(typeof globalThis !== 'undefined' ? globalThis : this);
