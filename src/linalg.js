/* VarStat — linear algebra and basic numeric helpers. */
(function (root) {
  'use strict';
  const zeros = (r, c) => Array.from({ length: r }, () => new Float64Array(c));
  function transpose(A) { const r = A.length, c = A[0].length, T = zeros(c, r); for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) T[j][i] = A[i][j]; return T; }
  function matMul(A, B) {
    const r = A.length, k = B.length, c = B[0].length, C = zeros(r, c);
    for (let i = 0; i < r; i++) for (let t = 0; t < k; t++) { const a = A[i][t]; if (a === 0) continue; const Bt = B[t], Ci = C[i]; for (let j = 0; j < c; j++) Ci[j] += a * Bt[j]; }
    return C;
  }
  function matVec(A, v) { return A.map((row) => { let s = 0; for (let j = 0; j < v.length; j++) s += row[j] * v[j]; return s; }); }
  function dot(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

  // Sweep operator on a symmetric matrix (in place). Returns pivots used.
  // Columns with relative tolerance below tol are treated as aliased (generalized inverse).
  function sweepAll(A, tol = 1e-10, cols) {
    const n = A.length;
    const diag0 = Array.from({ length: n }, (_, i) => A[i][i]);
    const swept = new Array(n).fill(false);
    const list = cols || Array.from({ length: n }, (_, i) => i);
    for (const k of list) {
      const d = A[k][k];
      if (!(diag0[k] > 0) || !(d > tol * diag0[k])) {
        // aliased (linearly dependent on previously swept columns): drop it
        for (let j = 0; j < n; j++) { A[k][j] = 0; A[j][k] = 0; }
        continue;
      }
      const inv = 1 / d;
      for (let i = 0; i < n; i++) {
        if (i === k) continue;
        const aik = A[i][k];
        if (aik === 0) continue;
        const Ai = A[i], Ak = A[k];
        for (let j = 0; j < n; j++) { if (j !== k) Ai[j] -= aik * Ak[j] * inv; }
      }
      for (let j = 0; j < n; j++) { if (j !== k) { A[k][j] *= inv; A[j][k] *= -inv; } }
      A[k][k] = inv;
      swept[k] = true;
    }
    return swept;
  }

  // The sum of squares that rounding alone can leave in values stored in double precision. When the error is zero, a sum of
  // squares up to this size is zero as well: left as it is, it gives F = ∞ (Pr > F = 0) for a source without any effect.
  // n: the number of observations, when the values are means
  const ROUNDING = 16 * Number.EPSILON;
  function roundingSS(values, n = values.length) { let max = 0; for (const v of values) max = Math.max(max, Math.abs(v)); return n * (ROUNDING * max) ** 2; }

  // Least squares via weighted two-pass modified Gram–Schmidt QR.
  // Avoids squaring the condition number (unlike normal-equation sweep) so
  // high-degree polynomials and large-offset predictors remain well-conditioned.
  // Returns coefficients, generalized inverse, rank, SSE, aliased flags, unscaled X'WX, leverages and the sequential SS.
  // noise: how much of the SSE can be rounding (see roundingSS); seqNoise: the same for each sequential SS.
  // tol: a column is aliased when less than this fraction of its length is independent of the previous ones.
  // The default suits powers computed in full precision; use SEQ_TOL for measured columns, which carry rounding noise.
  const SEQ_TOL = 1e-8;
  function lstsq(X, y, w, tol = 1e-13) {
    const n = X.length, p = X[0] ? X[0].length : 0;
    const XtX = zeros(p, p);
    for (let i = 0; i < n; i++) {
      const rawW = w ? w[i] : 1, wi = rawW > 0 ? rawW : 0, xi = X[i];
      for (let a = 0; a < p; a++) {
        const xa = xi[a] * wi; if (xa === 0) continue;
        for (let b = a; b < p; b++) XtX[a][b] += xa * xi[b];
      }
    }
    for (let a = 0; a < p; a++) for (let b = 0; b < a; b++) XtX[a][b] = XtX[b][a];

    const sw = new Float64Array(n);
    const wy = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const wi = w ? w[i] : 1;
      sw[i] = wi > 0 ? Math.sqrt(wi) : 0;
      wy[i] = sw[i] * y[i];
    }

    const Q = [], act = [], Rrows = [], lost = []; // lost: digits lost in a direction, as a factor
    const aliased = new Array(p).fill(true);
    for (let j = 0; j < p; j++) {
      const v = new Float64Array(n);
      for (let i = 0; i < n; i++) v[i] = sw[i] * X[i][j];
      const n0 = Math.sqrt(dot(v, v));
      if (n0 === 0) continue;
      const rCol = new Float64Array(Q.length);
      for (let pass = 0; pass < 2; pass++) {
        for (let k = 0; k < Q.length; k++) {
          const d = dot(Q[k], v);
          rCol[k] += d;
          if (d !== 0) for (let i = 0; i < n; i++) v[i] -= d * Q[k][i];
        }
      }
      const nv = Math.sqrt(dot(v, v));
      if (nv > tol * n0) {
        for (let i = 0; i < n; i++) v[i] /= nv;
        const idx = Q.length;
        Q.push(v);
        act.push(j);
        lost.push(n0 / nv);
        aliased[j] = false;
        for (let k = 0; k < idx; k++) Rrows[k].push(rCol[k]);
        const newRow = new Array(idx).fill(0);
        newRow.push(nv);
        Rrows.push(newRow);
      }
    }

    const rank = act.length;
    const b = new Float64Array(p);
    const ginv = zeros(p, p);
    const ry = Float64Array.from(wy);
    const qtY = new Float64Array(rank);
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < rank; k++) {
        const d = dot(Q[k], ry);
        qtY[k] += d;
        if (d !== 0) for (let i = 0; i < n; i++) ry[i] -= d * Q[k][i];
      }
    }
    const sse = dot(ry, ry);
    // Rounding of y itself, plus that of each direction taken out: less exact when a column is nearly a combination of the others
    const seqSS = new Float64Array(p), seqNoise = new Float64Array(p);
    let noise = roundingSS(wy);
    for (let k = 0; k < rank; k++) {
      const j = act[k];
      seqSS[j] = qtY[k] * qtY[k]; seqNoise[j] = noise;
      noise += (ROUNDING * lost[k]) ** 2 * seqSS[j];
    }

    // Back-substitute R * bAct = qtY
    const bAct = new Float64Array(rank);
    for (let r = rank - 1; r >= 0; r--) {
      let s = qtY[r];
      for (let c = r + 1; c < rank; c++) s -= Rrows[r][c] * bAct[c];
      bAct[r] = s / Rrows[r][r];
    }
    for (let r = 0; r < rank; r++) b[act[r]] = bAct[r];

    // Compute R^-1 via back-substitution, then ginv = R^-1 (R^-1)'
    const Rinv = Array.from({ length: rank }, () => new Float64Array(rank));
    for (let m = 0; m < rank; m++) {
      for (let r = m; r >= 0; r--) {
        let s = r === m ? 1 : 0;
        for (let c = r + 1; c <= m; c++) s -= Rrows[r][c] * Rinv[c][m];
        Rinv[r][m] = s / Rrows[r][r];
      }
    }
    for (let a = 0; a < rank; a++) {
      const ja = act[a];
      for (let c = a; c < rank; c++) {
        let s = 0;
        for (let m = c; m < rank; m++) s += Rinv[a][m] * Rinv[c][m];
        ginv[ja][act[c]] = s;
        ginv[act[c]][ja] = s;
      }
    }
    // Leverages from the orthonormal basis: x'(X'X)^-1 x loses every digit when X is ill-conditioned
    const leverage = new Float64Array(n);
    for (const q of Q) for (let i = 0; i < n; i++) leverage[i] += q[i] * q[i];
    return { b, ginv, rank, sse, aliased, XtX, leverage, seqSS, seqNoise, noise };
  }

  function inverse(A) {
    const n = A.length, M = A.map((r, i) => { const row = new Float64Array(2 * n); for (let j = 0; j < n; j++) row[j] = r[j]; row[n + i] = 1; return row; });
    for (let c = 0; c < n; c++) {
      let piv = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
      if (Math.abs(M[piv][c]) < 1e-300) throw new Error('Singular matrix');
      [M[c], M[piv]] = [M[piv], M[c]];
      const d = M[c][c]; for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
      for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r][c]; if (f === 0) continue; for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j]; }
    }
    return M.map((r) => Float64Array.from(r.slice(n)));
  }

  // Incremental orthogonal basis for sequential (type I) sums of squares
  class SeqBasis {
    constructor(n) { this.n = n; this.Q = []; }
    // add columns; returns {df, ss} for projection of y on the new directions
    add(cols, y) {
      let df = 0, ss = 0;
      for (const c of cols) {
        const v = Float64Array.from(c);
        const n0 = Math.sqrt(dot(v, v));
        if (n0 === 0) continue;
        for (let pass = 0; pass < 2; pass++) for (const q of this.Q) { const d = dot(q, v); if (d !== 0) for (let i = 0; i < v.length; i++) v[i] -= d * q[i]; }
        const nv = Math.sqrt(dot(v, v));
        if (nv > SEQ_TOL * n0) {
          for (let i = 0; i < v.length; i++) v[i] /= nv;
          this.Q.push(v); df++;
          const t = dot(v, y); ss += t * t;
        }
      }
      return { df, ss };
    }
    // residual sum of squares of y after every direction added so far (no cancellation against the total SS)
    residualSS(y) {
      const r = Float64Array.from(y);
      for (let pass = 0; pass < 2; pass++) for (const q of this.Q) { const d = dot(q, r); if (d !== 0) for (let i = 0; i < r.length; i++) r[i] -= d * q[i]; }
      return dot(r, r);
    }
    fitted(y) { const f = new Float64Array(this.n); for (const q of this.Q) { const d = dot(q, y); for (let i = 0; i < this.n; i++) f[i] += d * q[i]; } return f; }
  }

  // ---- basic stats helpers ----
  const sum = (a) => { let s = 0; for (const v of a) s += v; return s; };
  // The second pass takes out the rounding of the sum, so the mean of equal values is that value and their variance is 0
  const mean = (a) => { const m = sum(a) / a.length; let rest = 0; for (const v of a) rest += v - m; return m + rest / a.length; };
  function variance(a) { const m = mean(a); let s = 0; for (const v of a) s += (v - m) * (v - m); return s / (a.length - 1); }
  const sorted = (a) => Float64Array.from(a).sort();

  // Seeded RNG (Mulberry32) for reproducible bootstrap
  function rng(seed) { let s = seed >>> 0; return function () { s += 0x6D2B79F5; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  const LinAlg = { zeros, transpose, matMul, matVec, dot, sweepAll, lstsq, SEQ_TOL, roundingSS, inverse, SeqBasis, sum, mean, variance, sorted, rng };
  root.LinAlg = LinAlg;
  if (typeof module !== 'undefined' && module.exports) module.exports = LinAlg;
})(typeof globalThis !== 'undefined' ? globalThis : this);
