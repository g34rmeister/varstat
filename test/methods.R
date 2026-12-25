# The R side of methods_R.js: reads the cases it writes, does the same calculations in R and writes the answers.
suppressMessages({ library(jsonlite); library(multcomp) })
set.seed(1)
files <- commandArgs(TRUE)
num <- function(v) sapply(v, function(x) if (is.null(x)) NA else x)
bare <- function(x) as.vector(unname(x))

check <- list(
  regression = function(d) {
    data <- as.data.frame(lapply(d$columns, num)); m <- lm(as.formula(d$formula), data, tol = d$tolerance); s <- summary(m)
    kept <- !is.na(coef(m)); table <- matrix(NA_real_, length(kept), 4); table[kept, ] <- s$coefficients
    ci <- confint(m); band <- suppressWarnings(predict(m, interval = "confidence", se.fit = TRUE)); f <- s$fstatistic
    labels <- attr(terms(m), "term.labels"); a <- anova(m); row <- match(labels, rownames(a)); one <- a[["Sum Sq"]][row]; one[is.na(row)] <- 0
    # type II: what each term adds to all the others
    X <- model.matrix(m); sse <- deviance(m); df <- m$df.residual
    two <- sapply(seq_along(labels), function(j) { r <- lm.fit(X[, -(j + 1), drop = FALSE], data$y, tol = d$tolerance); if (r$rank < m$rank) sum(r$residuals^2) - sse else NA })
    list(dropped = bare(!kept), estimate = bare(coef(m)), se = table[, 2], t = table[, 3], p = table[, 4], low = bare(ci[, 1]), high = bare(ci[, 2]),
         "SS total" = sum((data$y - mean(data$y))^2), "SS error" = sse, F = bare(f[1]), "p of F" = bare(pf(f[1], f[2], f[3], lower.tail = FALSE)),
         R2 = s$r.squared, "adjusted R2" = s$adj.r.squared, "root MSE" = s$sigma,
         "SS type I" = one, "p type I" = a[["Pr(>F)"]][row], "SS type II" = two, "p type II" = pf(two / (sse / df), 1, df, lower.tail = FALSE),
         fitted = bare(fitted(m)), "SE of fitted" = bare(band$se.fit), "band low" = bare(band$fit[, 2]), "band high" = bare(band$fit[, 3]), residual = bare(resid(m)),
         "standardized residual" = bare(rstandard(m)), "deleted residual" = bare(rstudent(m)), leverage = bare(hatvalues(m)), Cook = bare(cooks.distance(m)), DFFITS = bare(dffits(m)), COVRATIO = bare(covratio(m)))
  },
  polynomials = function(d) {
    x <- num(d$x); y <- num(d$y); block <- factor(num(d$B)); m <- mean(x); z <- x - m
    a <- anova(lm(y ~ block + z + I(z^2) + factor(x)))
    level <- sort(unique(z)); b <- bare(coef(lm(tapply(y, x, mean) ~ level + I(level^2))))
    list(SS = a[["Sum Sq"]][2:4], F = a[["F value"]][2:4], p = a[["Pr(>F)"]][2:4], "error MS" = a[["Mean Sq"]][5], "treatment SS" = sum(a[["Sum Sq"]][2:4]), "block SS" = a[["Sum Sq"]][1],
         equation = c(b[1] - b[2] * m + b[3] * m^2, b[2] - 2 * b[3] * m, b[3])) # from x - mean(x) back to x
  },
  "one sample" = function(d) {
    x <- num(d$x); other <- x[x != d$mu]; w <- shapiro.test(x); t <- t.test(x, mu = d$mu)
    v <- suppressWarnings(wilcox.test(x, mu = d$mu, exact = length(other) < 50 && !any(duplicated(abs(x - d$mu)))))
    list("Shapiro-Wilk W" = bare(w$statistic), "p Shapiro-Wilk" = w$p.value, t = bare(t$statistic), "p t" = t$p.value, "Wilcoxon V" = bare(v$statistic), "p Wilcoxon" = v$p.value,
         "p sign test" = binom.test(sum(x > d$mu), length(other))$p.value, mean = mean(x), variance = var(x), low = t$conf.int[1], high = t$conf.int[2])
  },
  "two samples" = function(d) {
    x <- num(d$x); y <- num(d$y); p <- t.test(x, y, var.equal = TRUE); w <- t.test(x, y); v <- var.test(x, y)
    list(t = bare(p$statistic), p = p$p.value, "Welch t" = bare(w$statistic), "Welch DF" = bare(w$parameter), "p Welch" = w$p.value, "F of variances" = bare(v$statistic), "p of variances" = v$p.value)
  },
  correlation = function(d) { x <- num(d$x); y <- num(d$y); r <- cor.test(x, y); list(Pearson = bare(r$estimate), p = r$p.value, Spearman = cor(x, y, method = "spearman")) },
  "Kruskal-Wallis" = function(d) { k <- kruskal.test(num(d$y), factor(num(d$group))); list(H = bare(k$statistic), p = k$p.value) },
  Friedman = function(d) { f <- friedman.test(do.call(rbind, lapply(d$table, num))); list(chi2 = bare(f$statistic), p = f$p.value) },
  Dunnett = function(d) {
    data <- data.frame(y = num(d$y), group = factor(num(d$group)))
    # simulated; the warning says that the accuracy asked for was not reached
    s <- suppressWarnings(summary(glht(aov(y ~ group, data), linfct = mcp(group = "Dunnett")), test = adjusted("single-step", abseps = 1e-6, maxpts = 1e6)))
    list(p = as.numeric(s$test$pvalues))
  },
  distributions = function(d) {
    f <- list(pt = pt, qt = qt, pf = function(...) pf(..., lower.tail = FALSE), qf = qf, pchisq = function(...) pchisq(..., lower.tail = FALSE), qchisq = qchisq, "noncentral pt" = function(...) suppressWarnings(pt(...)), "noncentral pchisq" = pchisq,
              pbinom = pbinom, ppois = ppois, ptukey = function(...) ptukey(..., lower.tail = FALSE), qtukey = qtukey)
    sapply(names(d), function(k) sapply(d[[k]], function(a) do.call(f[[k]], lapply(a, as.numeric))), simplify = FALSE)
  })

cases <- fromJSON(files[1], simplifyVector = FALSE)
write_json(lapply(cases, function(k) check[[k$kind]](k$data)), files[2], digits = NA, auto_unbox = TRUE, na = "null")
cat(R.version.string, "\n")
