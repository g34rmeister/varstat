import json, os, re, sys

keys_path = 'i18n_src/keys.json' if os.path.exists('i18n_src/keys.json') else '/tmp/keys.json'
keys = json.load(open(keys_path, encoding='utf-8'))
for lang in sys.argv[1:]:
    d = {}
    bad = []
    old = {}
    jf = f'i18n_src/{lang}.json'
    if os.path.exists(jf):
        old = json.load(open(jf, encoding='utf-8'))
    tf = f'i18n_src/{lang}.txt'
    if os.path.exists(tf):
        for ln in open(tf, encoding='utf-8').read().splitlines():
            if not ln.strip():
                continue
            i, t = ln.split('|', 1)
            i = int(i)
            k = keys[i]
            if sorted(re.findall(r'\{\d+\}', k)) != sorted(re.findall(r'\{\d+\}', t)):
                bad.append((i, k, t))
            d[k] = t
    d = {**old, **d}
    bad_keys = {(k, d[k]) for _, k, _ in bad}
    for k in keys:
        if k in d and sorted(re.findall(r'\{\d+\}', k)) != sorted(re.findall(r'\{\d+\}', d[k])):
            if (k, d[k]) not in bad_keys:
                bad.append((keys.index(k), k, d[k]))
    with open(jf, 'w', encoding='utf-8') as out:
        json.dump(d, out, ensure_ascii=False, indent=0)
    extra = {}
    hf = f'i18n_src/{lang}.help.json'
    if os.path.exists(hf):
        extra = json.load(open(hf, encoding='utf-8'))
    out_dict = {**d, **extra}
    with open(f'src/i18n/{lang}.js', 'w', encoding='utf-8') as out:
        out.write(f"/* {lang} translations */\nI18N.add('{lang}', " + json.dumps(out_dict, ensure_ascii=False, indent=0) + ");\n")
    missing = [k for k in keys if k not in d]
    print(lang, 'entries', len(d), 'missing', len(missing), 'placeholder mismatches', len(bad))
    for b in bad:
        print('  BAD', b)
    if bad:
        sys.exit(1)
