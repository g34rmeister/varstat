/* Checks VarStat's adjusted means against R: emmeans on lm() for one error, and on lmer() with Satterthwaite's method for several.
   Compares every mean, standard error, difference, DF, Tukey p-value and F test on designs with lost plots.
   node test/adjusted_R.js [data sets per design]   (needs Rscript with emmeans, lmerTest and jsonlite) */
require('../src/dist.js'); require('../src/linalg.js');
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const M = require('../src/adjusted.js'), A = require('../src/anova.js'), D = globalThis.Dist, L = globalThis.LinAlg;
const REPS = Number(process.argv[2]) || 4;

// ---------------- simulated designs ----------------
let rnd = L.rng(20261223);
const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const grid = (o) => Object.entries(o).reduce((rows, [f, k]) => rows.flatMap((r) => Array.from({ length: k }, (_, i) => ({ ...r, [f]: f.slice(0, 1).toLowerCase() + (i + 1) }))), [{}]);
const lose = (rows, k) => { rows = rows.slice(); for (let i = 0; i < k; i++) rows.splice(Math.floor(rnd() * rows.length), 1); return rows; };
// one random effect per combination of each set of factors, plus the plot error
const respond = (rows, sets, sd = 1) => { const eff = new Map(), e = (k, s) => { if (!eff.has(k)) eff.set(k, s * normal()); return eff.get(k); }; return rows.map((r) => ({ ...r, y: 50 + sets.reduce((s, [fs, sdv]) => s + e(fs.join() + fs.map((f) => r[f]).join(), sdv), 0) + sd * normal() })); };
const latin = (k) => grid({ Row: k, Col: k }).map((r) => ({ ...r, Trt: 't' + ((Number(r.Row.slice(1)) + 2 * Number(r.Col.slice(1))) % k + 1) }));
// lattice for k² treatments: rows, columns and diagonals as blocks
const lattice = (k, reps) => { const out = []; for (let r = 0; r < reps; r++) for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) out.push({ Rep: 'r' + r, Block: 'b' + (r === 0 ? i : r === 1 ? j : (i + (r - 1) * j) % k), Trt: 't' + (i * k + j) }); return out; };
const DESIGNS = [
  { name: 'randomized blocks', rows: () => lose(grid({ Block: 4, Trt: 5 }), 3), sets: [[['Block'], 3], [['Trt'], 1]], model: ['Block', 'Trt'], means: [['Trt']] },
  { name: 'latin square', rows: () => lose(latin(5), 3), sets: [[['Row'], 2], [['Col'], 2], [['Trt'], 1]], model: ['Row', 'Col', 'Trt'], means: [['Trt']] },
  { name: 'factorial in blocks', rows: () => lose(grid({ Block: 3, A: 3, B: 4 }), 5), sets: [[['Block'], 2], [['A'], 1], [['B'], 1], [['A', 'B'], 1]], model: ['Block', 'A', 'B', 'A*B'], means: [['A'], ['B'], ['A', 'B']] },
  { name: 'factorial, empty cells', rows: () => lose(grid({ Block: 2, A: 3, B: 3 }).filter((r) => !(r.A === 'a3' && r.B === 'b2')), 2), sets: [[['Block'], 2], [['A', 'B'], 1]], model: ['Block', 'A', 'B', 'A*B'], means: [['A'], ['B'], ['A', 'B']] },
  { name: 'three factors, two interactions', rows: () => lose(grid({ Rep: 3, A: 2, B: 3, C: 3 }), 12), sets: [[['A'], 1], [['B', 'C'], 1], [['A', 'B'], 1]], model: ['A', 'B', 'C', 'A*B', 'B*C'], means: [['A'], ['B'], ['C'], ['B', 'C']] },
  { name: 'triple lattice', rows: () => lose(lattice(4, 3), 2), sets: [[['Rep'], 1], [['Rep', 'Block'], 2], [['Trt'], 1]], model: ['Rep', 'Block(Rep)', 'Trt'], means: [['Trt']] },
  { name: 'blocks numbered through, unequal per rep', rows: () => lose(grid({ Block: 5, Trt: 4 }), 3).map((r) => ({ ...r, Rep: r.Block < 'b3' ? 'r1' : 'r2' })), sets: [[['Block'], 2], [['Trt'], 1]], model: ['Rep', 'Block', 'Trt'], means: [['Trt']] },
  { name: 'nested entries', rows: () => lose(grid({ Rep: 4, Type: 2, Entry: 4 }).filter((r) => !(r.Type === 't1' && r.Entry > 'e2')), 4), sets: [[['Rep'], 2], [['Type', 'Entry'], 1]], model: ['Rep', 'Type', 'Entry(Type)'], means: [['Type'], ['Entry', 'Type']] },
  { name: 'locations and years, one missing', shift: true, rows: () => lose(grid({ Loc: 3, Year: 3, Trt: 4 }).filter((r) => !(r.Loc === 'l3' && r.Year === 'y1')), 5), sets: [[['Loc', 'Year'], 3], [['Trt'], 1]], model: ['Loc', 'Year', 'Loc*Year', 'Trt'], means: [['Trt']] },
  { name: 'split plot', rows: () => lose(grid({ Block: 5, A: 3, B: 4 }), 5), sets: [[['Block'], 2], [['Block', 'A'], 2], [['A', 'B'], 1]], model: ['Block', 'A', 'error=Block*A', 'B', 'A*B'], means: [['A'], ['B'], ['A', 'B']] },
  { name: 'split plot, a whole plot lost', rows: () => lose(grid({ Block: 5, A: 4, B: 3 }).filter((r) => !(r.Block === 'b2' && r.A === 'a3')), 2), sets: [[['Block'], 2], [['Block', 'A'], 2], [['B'], 1]], model: ['Block', 'A', 'error=Block*A', 'B', 'A*B'], means: [['A'], ['B'], ['A', 'B']] },
  { name: 'split plot, completely randomized', rows: () => lose(grid({ A: 3, Rep: 5, B: 3 }), 5), sets: [[['A', 'Rep'], 2], [['A', 'B'], 1]], model: ['A', 'error=Rep(A)', 'B', 'A*B'], means: [['A'], ['B'], ['A', 'B']] },
  { name: 'split plot in time', rows: () => lose(grid({ Block: 5, A: 4, Time: 5 }), 6), sets: [[['Block'], 2], [['Block', 'A'], 2], [['Block', 'Time'], 2], [['A', 'Time'], 1]], model: ['Block', 'A', 'error=Block*A', 'Time', 'error=Block*Time', 'A*Time'], means: [['A'], ['Time'], ['A', 'Time']] },
  { name: 'split-split plot', rows: () => lose(grid({ Block: 5, A: 3, B: 3, C: 2 }), 6), sets: [[['Block'], 2], [['Block', 'A'], 3], [['Block', 'A', 'B'], 2], [['A', 'B', 'C'], 1]], model: ['Block', 'A', 'error=Block*A', 'B', 'A*B', 'error=Block*A*B', 'C', 'A*C', 'B*C', 'A*B*C'], means: [['A'], ['B'], ['C'], ['A', 'B'], ['A', 'B', 'C']] },
  { name: 'incomplete blocks as an error', rows: () => lose(lattice(4, 3), 1), sets: [[['Rep', 'Block'], 2], [['Trt'], 1]], model: ['Rep', 'error=Block(Rep)', 'Trt'], means: [['Trt']] },
];

const cases = [];
for (const d of DESIGNS) for (let i = 0; i < REPS; i++) {
  const rows = respond(d.rows(), d.sets), names = Object.keys(rows[0]).filter((f) => f !== 'y');
  const ds = { columns: [...names, 'y'].map((n) => ({ name: n, type: n === 'y' ? 'numeric' : 'text', values: rows.map((r) => r[n]) })) };
  const fit = A.fitModel(ds, A.parseModel(d.model, names), 'y');
  const term = (t, sep) => [...t.within, ...t.factors].join(sep), fixed = fit.terms.filter((t) => t.type === 'effect').map((t) => term(t, ':')), random = fit.terms.filter((t) => t.type === 'error').map((t) => term(t, ':'));
  const out = { design: d.name, shift: !!d.shift, columns: Object.fromEntries(ds.columns.map((c) => [c.name, c.values])), factors: names, formula: 'y ~ ' + [...fixed, ...random.map((r) => `(1|${r})`)].join(' + '), several: random.length > 0, sets: [] };
  for (const by of d.means) {
    const cells = A.cellStats(fit, by), res = M.adjustedMeans(fit, by, cells);
    if (res.reason) { out.sets.push({ by, levels: cells.map((c) => c.levels), reason: res.reason }); continue; }
    const fam = M.family(res, cells.map((_, j) => j)), pairs = [];
    for (let a = 0; a < fam.k; a++) for (let b = a + 1; b < fam.k; b++) { const c = fam.contrast(fam.unit(a, b)), t = Math.abs(c.est) / Math.sqrt(c.variance); pairs.push({ est: c.est, se: Math.sqrt(c.variance), df: c.df, p: pairs.length < 3 ? D.ptukey(t * Math.SQRT2, fam.k, c.df, true) : null }); }
    out.sets.push({ by, levels: res.cells.map((c) => c.levels), mean: res.cells.map((c) => c.adj), se: res.cells.map((c) => c.se), pairs, F: fam.F, variances: res.variances && Array.from(res.variances) });
  }
  cases.push(out);
}

const R = `
suppressMessages({library(emmeans); library(lmerTest); library(jsonlite)}); emm_options(msg.nesting = FALSE, msg.interaction = FALSE, lmer.df = "satterthwaite")
f <- commandArgs(TRUE); cases <- fromJSON(f[1], simplifyVector = FALSE)
num <- function(x) unlist(lapply(x, function(v) if (is.null(v)) NA else v))
out <- lapply(cases, function(k) {
  d <- as.data.frame(lapply(k$columns, unlist)); for (v in unlist(k$factors)) d[[v]] <- factor(d[[v]])
  ctl <- lmerControl(optimizer = "bobyqa", optCtrl = list(rhobeg = 1e-2, rhoend = 1e-12, maxfun = 1e5), calc.derivs = FALSE)
  m <- if (k$several) suppressMessages(lmer(as.formula(k$formula), d, control = ctl)) else lm(as.formula(k$formula), d)
  singular <- k$several && isSingular(m, tol = 1e-3)
  sets <- lapply(k$sets, function(s) {
    by <- unlist(s$by); e <- suppressMessages(emmeans(m, as.formula(paste("~", paste(by, collapse = ":")))))
    key <- function(l) paste(l, collapse = "|"); find <- function(x) match(sapply(s$levels, function(l) key(unlist(l))), apply(as.matrix(x[, by, drop = FALSE]), 1, key))
    g <- as.data.frame(summary(e)); g <- g[find(g), ]; L <- e@linfct[find(e@grid), , drop = FALSE]; ok <- which(!is.na(g$emmean))
    # the level of the means cannot be estimated, but their differences can: VarStat averages over the combinations present
    if (k$shift) { stopifnot(!length(ok), !anyNA(as.data.frame(summary(pairs(e)))$estimate)); ok <- seq_len(nrow(L)) }
    if (length(ok) < 2) return(list(few = TRUE))
    pr <- t(combn(ok, 2)); C <- L[pr[, 1], , drop = FALSE] - L[pr[, 2], , drop = FALSE]
    H <- L[ok[-length(ok)], , drop = FALSE] - L[rep(ok[length(ok)], length(ok) - 1), , drop = FALSE]
    if (k$several) {
      ct <- contest(m, C, joint = FALSE); est <- ct[["Estimate"]]; se <- ct[["Std. Error"]]; df <- ct[["df"]]; j <- contestMD(m, H); Fs <- c(j[["F value"]], j[["NumDF"]], j[["DenDF"]], j[["Pr(>F)"]]); v <- as.data.frame(VarCorr(m)); v <- c(v$vcov[match(sub("^.*[(]1[|](.*)[)]$", "\\\\1", sapply(findbars(formula(m)), function(b) deparse(b[[3]]))), v$grp)], sigma(m)^2)
    } else {
      b <- e@bhat; V <- e@V; use <- !is.na(b); W <- function(X) X[, use, drop = FALSE]; est <- drop(W(C) %*% b[use]); se <- sqrt(diag(W(C) %*% V %*% t(W(C)))); df <- rep(m$df.residual, nrow(C)); h <- W(H) %*% b[use]; ei <- eigen(W(H) %*% V %*% t(W(H)), symmetric = TRUE); on <- ei$values > 1e-9 * max(ei$values); q <- sum(on); Fv <- sum(drop(t(ei$vectors[, on, drop = FALSE]) %*% h)^2 / ei$values[on]) / q; Fs <- c(Fv, q, m$df.residual, pf(Fv, q, m$df.residual, lower.tail = FALSE)); v <- NULL }
    list(mean = g$emmean, se = g$SE, est = est, sed = se, df = df, p = ptukey(abs(est / se) * sqrt(2), length(ok), df, lower.tail = FALSE), F = Fs, v = v) })
  list(singular = singular, sets = sets) })
write_json(out, f[2], digits = NA, na = "null", null = "null")`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'varstat-')), fin = path.join(tmp, 'in.json'), fout = path.join(tmp, 'out.json'), fr = path.join(tmp, 'check.R');
fs.writeFileSync(fin, JSON.stringify(cases)); fs.writeFileSync(fr, R);
execFileSync('Rscript', [fr, fin, fout], { stdio: ['ignore', 'inherit', 'inherit'] });
const ref = JSON.parse(fs.readFileSync(fout, 'utf8'));

// lmer finds the variances numerically, so its answers carry fewer digits than those of lm
let fails = 0; const worst = {};
cases.forEach((c, i) => {
  const r = ref[i], tol = c.several ? 2e-3 : 1e-8, w = worst[c.design] || (worst[c.design] = { sets: 0, skipped: 0, notEstimable: 0, none: 0, mean: 0, se: 0, est: 0, sed: 0, df: 0, p: 0, F: 0 });
  if (r.singular[0] && c.sets.some((s) => (s.variances || []).some((v) => v < 0))) { w.skipped++; return; } // R holds every variance at zero or above
  c.sets.forEach((s, j) => {
    const q = r.sets[j]; if (s.reason || q.few) { w.none++; if (!s.reason !== !q.few) { fails++; console.log('MISMATCH', c.design, s.by.join('*'), 'VarStat:', s.reason || 'estimable', 'R:', q.few ? 'not estimable' : 'estimable'); } return; }
    const cmp = (what, a, b, t = tol, abs = 1) => { if ((a === null || !isFinite(a)) !== (b === null)) { fails++; console.log('MISMATCH', c.design, s.by.join('*'), what, a, b); return; } if (b === null) { if (what === 'mean') w.notEstimable++; return; } const e = Math.abs(a - b) / Math.max(abs, Math.abs(b)); w[what] = Math.max(w[what], e); if (!(e <= t)) { fails++; if (fails < 20) console.log('MISMATCH', c.design, s.by.join('*'), what, a, b); } };
    w.sets++;
    if (!c.shift) s.mean.forEach((v, a) => { cmp('mean', v, q.mean[a]); cmp('se', s.se[a], q.se[a]); });
    s.pairs.forEach((v, a) => { cmp('est', v.est, q.est[a]); cmp('sed', v.se, q.sed[a]); cmp('df', v.df, q.df[a], c.several ? 2e-2 : tol); if (v.p !== null) cmp('p', v.p, q.p[a], c.several ? 2e-3 : 1e-7); });
    cmp('F', s.F.F, q.F[0]); cmp('df', s.F.df2, q.F[2], c.several ? 2e-2 : tol); if (s.F.df1 !== q.F[1]) { fails++; console.log('MISMATCH', c.design, 'numerator DF', s.F.df1, q.F[1]); }
  });
});
const e1 = (v) => v.toExponential(0).padStart(6);
console.log('largest relative difference'.padEnd(44), ' sets  mean     SE   diff    SED     DF Tukey p     F');
for (const [k, w] of Object.entries(worst)) console.log(k.padEnd(44), String(w.sets).padStart(5), ...['mean', 'se', 'est', 'sed', 'df', 'p', 'F'].map((x) => e1(w[x])), w.notEstimable ? `  ${w.notEstimable} means not estimable in both` : '', w.none ? `  ${w.none} sets with fewer than two estimable means in both` : '', w.skipped ? `  ${w.skipped} data sets skipped: negative variance, held at zero in R` : '');
for (const [k, w] of Object.entries(worst)) if (!w.sets) { fails++; console.log('nothing compared for', k); }
console.log(fails ? fails + ' mismatches' : 'all match R');
process.exit(fails ? 1 : 0);
