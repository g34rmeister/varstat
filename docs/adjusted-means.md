# Adjusted means for unbalanced data

When a plot is lost, the plain average of a treatment also carries the effect of the blocks it was seen in. For such data
VarStat compares adjusted means, also called estimated marginal means or least-squares means. The code is in
`src/adjusted.js`.

## When they are used

A source gets adjusted means when its levels do not cross another source of the model in proportion (a lost plot,
incomplete blocks, an unbalanced factorial). Otherwise nothing changes: balanced data, and a single factor with unequal
replication, keep the plain averages and Sisvar's harmonic mean of the replicates.

## The means

An adjusted mean is the prediction of the fitted model, averaged over the other sources with the same weight for each of
their levels. Nested sources are averaged within what holds them first, such as blocks within a replicate. This is the
definition of R's `emmeans` with its default weights.

| Model | Means | Error of each comparison | Error DF |
|---|---|---|---|
| One error | Least squares | Residual mean square | Residual DF |
| Several errors (`error=...`) | Generalized least squares, with each `error=` term as a random effect | Variances estimated by REML | Satterthwaite, for each comparison |

With several errors every comparison gets the mix of errors it needs, so no complex variance has to be chosen. A variance
may be negative, as when the main plots vary less than the subplots. On balanced data this gives exactly the mean squares
and the complex variances of the ANOVA. If lost plots make a negative variance impossible, it is held at zero and the
report says so.

## The tests

- **Tukey, SNK, Bonferroni, LSD, Waller–Duncan:** each pair uses its own standard error (Tukey–Kramer; for SNK, Kramer
  1957). Letters come from the insert-and-absorb method (Piepho 2004), because a larger difference can be less precise and
  not significant while a smaller one is.
- **Dunnett:** each level is compared with the control using its own standard error. The correlations between these
  comparisons are approximated by one common factor (Hsu 1992), as SAS does. With one or two comparisons this is exact; in
  eight unbalanced designs, from blocks with lost plots to a split plot, the p-values were within 0.009 of a simulation with
  4 million samples, and the critical values within 0.01.
- **Scott–Knott:** needs one variance for all the means, so it uses the average variance of a difference.
- **Contrasts and regression:** use the covariances of the means. With one error, the regression equals fitting its terms
  to the plots with the other sources in the model.
- **F test:** a Wald test that the adjusted means are equal, with denominator DF as in Fai and Cornelius (1996) when there
  are several errors.

## What is not covered

- **A level with an empty cell**, when the mean needs it: the level is listed in the report and left out of the comparison.
- **Fewer than two means that can be estimated**, for example two groups of treatments that never share a block, **or
  errors that cannot be separated**: the plain averages stay, with the warning that they are not adjusted.
- **The ANOVA table** is still sequential (type I). The F test above the adjusted means is adjusted for every source.

## Difference from Sisvar

Ferreira writes that Sisvar's analysis of variance is for balanced data, except with a single factor (2011, 2019), so there
is no Sisvar result for these designs to match. The report shows the plain averages next to the adjusted means.

## Checks

`node test/adjusted_R.js` compares means, standard errors, differences, DF, Tukey p-values and F tests with R (`emmeans`,
`lme4`, `lmerTest`) on 15 kinds of unbalanced design: to about 13 digits with one error, and to about 6 with several, where
R finds the variances numerically.

Share of simulated trials with **no real difference** in which Tukey at 5% reports one (1,500 trials each; blocks vary three
times as much as plots):

| Design | Plain averages | Adjusted means |
|---|---|---|
| Blocks 4 × 4, nothing lost | 6.1% | the same |
| Blocks 4 × 4, 1 plot lost | 15.3% | 4.4% |
| Blocks 4 × 4, 2 plots lost | 20.9% | 4.3% |
| Factorial 3 × 4 with 3 replicates, 4 of 36 plots lost, B matters: comparing A | 26.9% | 4.9% |
| Triple lattice, 16 treatments | 96.3% | 5.1% |
| Split plot 4 × 4 × 3, 3 of 48 subplots lost: main plots | 5.5% | 4.3% |
| The same: subplots | 13.9% | 5.5% |
| The same: main plots within one subplot level | 9.1% | 4.7% |

## References

- Fai, A. H. T.; Cornelius, P. L. (1996). Approximate F-tests of multiple degree of freedom hypotheses in generalized least
  squares analyses of unbalanced split-plot experiments. *Journal of Statistical Computation and Simulation*, 54, 363–378.
- Ferreira, D. F. (2011). Sisvar: a computer statistical analysis system. *Ciência e Agrotecnologia*, 35(6), 1039–1042.
- Ferreira, D. F. (2019). Sisvar: a computer analysis system to fixed effects split plot type designs. *Revista Brasileira
  de Biometria*, 37(4), 529–535.
- Hsu, J. C. (1992). The factor analytic approach to simultaneous inference in the general linear model. *Journal of
  Computational and Graphical Statistics*, 1, 151–168.
- Kramer, C. Y. (1957). Extension of multiple range tests to group correlated adjusted means. *Biometrics*, 13, 13–18.
- Piepho, H.-P. (2004). An algorithm for a letter-based representation of all-pairwise comparisons. *Journal of
  Computational and Graphical Statistics*, 13, 456–466.
