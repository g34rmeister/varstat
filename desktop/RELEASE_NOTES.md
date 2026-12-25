VarStat 1.2.0 — cross-platform statistics for designed experiments, following the methods of Sisvar, in English, Português, Español and Tagalog.

## What's new in 1.2.0

### Results that can differ from 1.1.0
Run an analysis again if it was made with an earlier version and one of these applies to it.

- **Lost plots, incomplete blocks or an unbalanced factorial:** the tests compared plain averages, which also carry the effect of the blocks that each treatment was in. They now compare adjusted means, and the report says so. With 4 treatments in 4 blocks and one plot lost, Tukey's test at 5% found a difference that did not exist in about 15% of simulated trials before, and in about 5% now. [How it works](https://github.com/g34rmeister/varstat/blob/v1.2.0/docs/adjusted-means.md).
- **Split plots:** comparing the main plots within one level of the subplots now uses a complex variance, made of both errors, by default. Before, it used error 1 alone unless you ticked "Use a complex variance".
- **Numbers with a thousands separator:** in a column such as `1,250`, `980.5`, `870.2`, the first number was read as 1.25. It is now 1250.
- **Merged cells in Excel files:** only the first row beside a merged cell got its value, and the other rows were left out of the analysis without a message. Now every row gets it.
- **Dates in `.ods` files** could be off by some hours, depending on the time zone of the computer.
- **X² and X³ on years**, or on other large numbers that lie close together, such as altitudes: the term was dropped as "aliased", so the curve was not fitted, both in regression and in the analysis of variance. X² is now fitted, and X³ in most cases.
- **Data without any error variation**, such as identical replicates or points exactly on a line: rounding could make an effect that does not exist look significant. It no longer does.
- **A source left in the model box:** if you typed a source and pressed Next without adding it, it was left out of the analysis without a message. It is now added.
- **Negative means:** the CV in descriptive statistics and regression came out negative. It is now positive, as in the analysis of variance.

Everything else gives the same results as 1.1.0. More than 2,600 calculations, covering every kind of report, were run in both versions to check this. The analysis of variance, adjusted means, regression, correlation and rank tests were also compared with R 4.5.2 and agree with it.

### New
- **Type III sums of squares** for unbalanced data in models with one error, below the sequential (type I) table.
- **Dunnett's test** against a control, in the analysis of variance and on its own.
- **Kruskal–Wallis and Friedman tests**, with comparisons between pairs.
- **Correlation matrix** (Pearson and Spearman).
- **Chart of means** with error bars (standard error, standard deviation or confidence interval).
- **Checks of the assumptions** of the analysis of variance: normal residuals, equal variances and outliers. Tick the box in the last step of its window.
- **Undo and redo** for changes to the data (File menu, or Ctrl+Z and Ctrl+Shift+Z; on a Mac ⌘Z and ⇧⌘Z).
- **More warnings** where a result could mislead: when the order of the sources matters, when a model leaves out an effect that another source contains, when rows are left out, and when codes such as 1.1 and 1.10 were read as the same number.
- `-` and `N/A` in a column of numbers are now missing values. Before, a single one turned the whole column into text.
- A quote mark inside a cell, such as `1/2" drip`, no longer swallows the rows below it.

### Apps
- **The Mac app now needs macOS 13 (Ventura) or later.** On an older Mac, use `VarStat.html`. All apps moved from Electron 31 to Electron 45.
- Spreadsheets are read with SheetJS 0.20.3, which closes known security holes in the version used before.
- The apps and `VarStat.html` no longer show a margin and a second scrollbar around the window.
- `SHA256SUMS.txt` has the checksums of the downloads.

## What's new in 1.1.0
- New sample datasets made for VarStat (File → Open example…): 13 designs from completely randomized to augmented blocks, each checked against R.
- VarStat is now open source under the MIT License. See `VarStat-LICENSE.txt` and `VarStat-NOTICE.md` in the download.

## What's new in 1.0.2
- Fixed: a bootstrap multiple-comparisons result in the report no longer breaks when you switch the language.
- The web page, the offline HTML file, and the Windows and Linux apps were checked against each other with one automated test (`test/parity.js`): same results for every file type, analysis, language and save option.

## What's new in 1.0.1
- Sisvar data files (`.fdt`) now open correctly: all ten Sisvar example files load identically to their CSV versions (text columns, accents and numeric columns).
- Results checked side by side against Sisvar 6.6 on six example analyses; see the README.

## Downloads
| System | File |
|---|---|
| Mac with Apple Silicon (M1–M4), macOS 13 or later | `VarStat-mac-apple-silicon.zip` |
| Mac with Intel processor, macOS 13 or later | `VarStat-mac-intel.zip` |
| Windows 10/11 (64-bit) | `VarStat-windows-x64.zip` |
| Linux (x64) | `VarStat-linux-x64.tar.gz` |
| Any browser, no install (works offline; also for older Macs) | `VarStat.html` |

**Mac:** unzip, drag VarStat.app to Applications, then the first time right-click it and choose **Open** (on macOS 15+: System Settings → Privacy & Security → **Open Anyway**). The app is not signed with an Apple developer certificate, so macOS asks once.
**Windows:** extract the zip and run `VarStat.exe`; if SmartScreen appears, click **More info → Run anyway**.

Methods follow Sisvar by Prof. Daniel Furtado Ferreira (DES/UFLA). VarStat is an independent program, not affiliated with or endorsed by its author or UFLA.
