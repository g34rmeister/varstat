import json, os, re

keys = []
def add(k):
    if k not in keys:
        keys.append(k)

files = [
    'src/anova.js', 'src/reports.js', 'src/desc.js', 'src/assumptions.js', 'src/extra.js', 'src/inference.js',
    'src/linalg.js', 'src/regress.js', 'src/data.js', 'src/design.js',
    'src/ui/charts.js', 'src/ui/app.js', 'src/ui/dialogs.js',
    'src/adjusted.js',
]
for f in files:
    s = open(f, encoding='utf-8').read()
    for m in re.finditer(r"T\('((?:[^'\\]|\\.)*)'", s):
        add(m.group(1).replace("\\'", "'"))
    for m in re.finditer(r'T\("((?:[^"\\]|\\.)*)"', s):
        add(m.group(1).replace('\\"', '"'))
# TEST_NAMES values
s = open('src/anova.js', encoding='utf-8').read()
tn_start = s.index('const TEST_NAMES')
tn_end = s.index('};', tn_start)
for m in re.finditer(r"(\w+): '([^']+)'", s[tn_start:tn_end]):
    add(m.group(2))
# kernel labels
s = open('src/desc.js', encoding='utf-8').read()
for m in re.finditer(r"label: '([^']+)'", s):
    add(m.group(1))
for m in re.finditer(r'data-i18n(?:-(?:aria|title))?="([^"]+)"', open('src/ui/index.template.html', encoding='utf-8').read()):
    add(m.group(1))
b = open('build.js', encoding='utf-8').read()
for m in re.finditer(r"'[\w.]+\.csv': \['([^']+)', ['\"](.+?)['\"]\]", b):
    add(m.group(1))
    add(m.group(2))
for k in ['backward', 'forward', 'stepwise', 'Language', 'None', 'Estimation', 'Multiple comparisons (bootstrap)', 'Plot', 'Rep', 'Block', 'Subplot', 'Treatment', 'Friedman test', 'Kruskal–Wallis test']:
    add(k)
extra_keys = {'F', 'R² (%)'}
keys = [k for k in keys if (re.search(r'[A-Za-z]{2}|[A-Za-z]\.[A-Za-z]\.', k) or k in extra_keys) and k not in ('help.models', 'help.about')]
os.makedirs('i18n_src', exist_ok=True)
with open('i18n_src/keys.json', 'w', encoding='utf-8') as out:
    json.dump(keys, out, ensure_ascii=False, indent=0)
print(len(keys))
