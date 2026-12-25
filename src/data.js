/* VarStat — dataset model, delimited-text import/export, FireDAC (.fdt) reader. */
(function (root) {
  'use strict';

  const T = (s, ...a) => (root.I18N ? root.I18N.t(s, ...a) : s.replace(/\{(\d+)\}/g, (m, i) => a[i]));
  const isMissingToken = (v) => {
    if (v === null || v === undefined) return true;
    if (typeof v === 'number' && Number.isNaN(v)) return true;
    const s = String(v).trim();
    return s === '' || s === '.' || s.toUpperCase() === 'NA';
  };
  // Written for "no value" in numeric columns only; in a column of labels they stay as they are
  const isDash = (v) => typeof v === 'string' && /^(-|–|—|n\/a|#n\/a|nan|null)$/i.test(v.trim());
  // Number formats. A lone separator followed by three digits ("1.234", "1,250") is ambiguous, so it is read as a
  // decimal separator unless something else in the same text or column shows that it groups thousands.
  const RX_DOT = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;          // 1.5  .5  1e-3
  const RX_COMMA = /^[-+]?(\d+,\d*|,\d+)([eE][-+]?\d+)?$/;            // 1,5  ,5  5,
  const RX_DOT_GROUPS = /^[-+]?[1-9]\d{0,2}(\.\d{3})+(,\d+([eE][-+]?\d+)?|[eE][-+]?\d+)?$/;   // 1.234  1.234.567  1.234,5  1.234,5e2
  const RX_COMMA_GROUPS = /^[-+]?[1-9]\d{0,2}(,\d{3})+(\.\d+([eE][-+]?\d+)?|[eE][-+]?\d+)?$/; // 1,234  1,234,567  1,234.5  1,234.5e2
  const dotsGroup = (t) => RX_DOT_GROUPS.test(t) && (t.includes(',') || t.split('.').length > 2);
  const commasGroup = (t) => RX_COMMA_GROUPS.test(t) && (t.includes('.') || t.split(',').length > 2);
  // Texts that show which character is their decimal separator
  const commaDecimal = (t) => dotsGroup(t) || (RX_COMMA.test(t) && !RX_COMMA_GROUPS.test(t));
  const pointDecimal = (t) => commasGroup(t) || (t.includes('.') && RX_DOT.test(t) && !RX_DOT_GROUPS.test(t));
  // thousands: '.' or ',' when that character is known to group thousands
  function parseNumber(s, thousands) {
    if (typeof s === 'number') return s;
    if (s === null || s === undefined) return NaN;
    const t = String(s).trim();
    if (thousands === '.' ? RX_DOT_GROUPS.test(t) : thousands !== ',' && dotsGroup(t)) return Number(t.replace(/\./g, '').replace(',', '.'));
    if (thousands === ',' ? RX_COMMA_GROUPS.test(t) : thousands !== '.' && commasGroup(t)) return Number(t.replace(/,/g, ''));
    if (RX_DOT.test(t) && (thousands !== '.' || !t.includes('.'))) return Number(t);
    if (thousands !== ',' && RX_COMMA.test(t)) return Number(t.replace(',', '.'));
    return NaN;
  }
  // One value typed by the user. The app always displays a decimal point, so "0.125" means 0.125 in every language;
  // "1,500" is 1500 unless the interface language writes decimals with a comma.
  function parseCellNumber(s, preferDecimalComma = false) {
    return parseNumber(s, !preferDecimalComma && typeof s === 'string' && RX_COMMA_GROUPS.test(s.trim()) ? ',' : undefined);
  }
  // Which character groups thousands in these texts: '.', ',', undefined when nothing shows it, null when they disagree.
  // "980,5" next to "1.250" shows it too: the comma is the decimal separator, so the point is not.
  function groupingOf(texts) {
    const decimalComma = texts.some((t) => RX_COMMA.test(t) && !RX_COMMA_GROUPS.test(t));
    const decimalDot = texts.some((t) => t.includes('.') && RX_DOT.test(t) && !RX_DOT_GROUPS.test(t));
    const only = (ch, rx) => { const w = texts.filter((t) => t.includes(ch)); return w.length > 0 && w.every((t) => rx.test(t)); };
    const dots = texts.some(dotsGroup) || (decimalComma && only('.', RX_DOT_GROUPS));
    const commas = texts.some(commasGroup) || (decimalDot && only(',', RX_COMMA_GROUPS));
    return dots && commas ? null : dots ? '.' : commas ? ',' : undefined;
  }
  // "1.234" and "1,250" can be read in two ways; "1.234,5" and "1.234.567" cannot
  const ambiguous = (v) => { const t = String(v).trim(); return (RX_DOT_GROUPS.test(t) && !dotsGroup(t)) || (RX_COMMA_GROUPS.test(t) && !commasGroup(t)); };
  const noValue = (v) => isMissingToken(v) || isDash(v);
  // Parse a whole column with one format; returns null when some value is not a number
  function parseNumericColumn(raw, explicitThousands) {
    const texts = raw.filter((v) => !noValue(v) && typeof v !== 'number').map((v) => String(v).trim());
    const thousands = explicitThousands === undefined ? groupingOf(texts) : explicitThousands;
    if (thousands === null) return null;
    const values = raw.map((v) => (noValue(v) ? null : parseNumber(v, thousands)));
    return values.some((v) => v !== null) && values.every((v) => v === null || isFinite(v)) ? values : null;
  }
  // Turn a text column into numbers with one format for the whole column, as when a file is opened. Entries that are not
  // numbers become missing and are counted in "lost". When nothing in the column shows whether "1,250" groups thousands,
  // the interface language decides, as for typed values.
  function textToNumbers(raw, preferDecimalComma = false) {
    const texts = raw.filter((v) => !noValue(v)).map((v) => String(v).trim()).filter((t) => isFinite(parseNumber(t)));
    const found = groupingOf(texts), clash = found === null; // two formats: only entries that show their own format are safe to read
    let thousands = found || undefined;
    const withComma = texts.filter((t) => t.includes(','));
    if (!clash && !thousands && !preferDecimalComma && withComma.length && withComma.every((t) => RX_COMMA_GROUPS.test(t))) thousands = ',';
    let lost = 0;
    const values = raw.map((v) => { if (noValue(v)) return null; const x = clash && ambiguous(v) ? NaN : parseNumber(v, thousands); if (isFinite(x)) return x; lost++; return null; });
    return { values, lost, texts: keptTexts(raw, values) };
  }
  // The original texts of a numeric column, kept only when the numbers lose something that may be a code: 1.1 and 1.10
  // become the same number, and 01 loses its zero. Changing the variable to text brings them back.
  function keptTexts(raw, values) {
    const texts = raw.map((v, i) => (values[i] === null ? null : String(v).trim()));
    const seen = new Map();
    const loses = texts.some((t, i) => {
      if (t === null) return false;
      if (/^0\d/.test(t)) return true;
      const first = seen.get(values[i]);
      if (first === undefined) { seen.set(values[i], t); return false; }
      return first !== t;
    });
    return loses ? texts : undefined;
  }
  // A cell of a column as text, in its original spelling when that was kept and still belongs to the value
  function cellText(c, i) {
    const v = c.values[i], t = c.texts && c.texts[i];
    if (v === null || v === undefined) return null;
    return typeof t === 'string' && [undefined, '.', ','].some((g) => parseNumber(t, g) === v) ? t : String(v);
  }

  /* Split delimited text into records of fields. A quote opens a quoted field only at the start of the field, and only if a
     matching quote ends it, so marks inside a cell (1/2" drip) are plain characters and cannot swallow the rows below. */
  function readRecords(text, delim, limit = Infinity) {
    const n = text.length, space = delim === ' ';
    const isBlank = (ch) => ch === ' ' || ch === '\t' || ch === '\u00a0';
    const isDelim = (ch) => (space ? isBlank(ch) : ch === delim);
    const isBreak = (ch) => ch === '\n' || ch === '\r';
    // position of the quote that closes the one at i, or -1
    const closing = (i) => {
      let crossed = false;
      for (let j = i + 1; j < n; j++) {
        if (isBreak(text[j])) crossed = true;
        if (text[j] !== '"') continue;
        if (text[j + 1] === '"') { j++; continue; }
        let e = j + 1; while (e < n && !isDelim(text[e]) && isBlank(text[e])) e++;
        if (e >= n || isDelim(text[e]) || isBreak(text[e])) return j;
        if (crossed) return -1;
      }
      return -1;
    };
    const recs = [];
    let rec = [], cur = '', quoted = false, filled = false;
    const endField = () => { if (!space || cur !== '' || quoted) rec.push(cur); cur = ''; quoted = false; };
    const endRecord = () => { endField(); if (filled) recs.push(rec); rec = []; filled = false; };
    for (let i = 0; i < n && recs.length < limit; i++) {
      const ch = text[i];
      if (isBreak(ch)) { if (ch === '\r' && text[i + 1] === '\n') i++; endRecord(); continue; }
      if (ch === '"' && !quoted && cur.trim() === '') {
        const end = closing(i);
        if (end >= 0) { cur += text.slice(i + 1, end).replace(/""/g, '"'); quoted = filled = true; i = end; continue; }
      }
      if (isDelim(ch)) { if (!space) filled = filled || ch.trim() !== ''; endField(); continue; }
      cur += ch;
      if (!filled && ch.trim() !== '') filled = true;
    }
    if (recs.length < limit && (rec.length || cur !== '' || quoted)) endRecord();
    return recs;
  }

  function sniffDelimiter(text) {
    let best = null, bestScore = 0;
    for (const d of ['\t', ';', ',']) {
      const counts = readRecords(text, d, 20).map((r) => r.length);
      const c0 = counts[0];
      if (c0 < 2) continue;
      const consistent = counts.filter((c) => c === c0).length / counts.length;
      const score = consistent * 10 + c0;
      if (consistent > 0.8 && score > bestScore) { best = d; bestScore = score; }
    }
    if (best) return best;
    // whitespace-separated?
    const counts = readRecords(text, ' ', 20).map((r) => r.length);
    if (counts[0] > 1 && counts.every((c) => c === counts[0])) return ' ';
    // single column file (possibly with decimal commas)
    const none = (d) => readRecords(text, d, 20).every((r) => r.length < 2);
    if (readRecords(text, ',', 20).every((r) => r.length <= 2) && none(';') && none('\t')) return '\u0000';
    return ',';
  }

  function buildColumns(header, rows, explicitThousands) {
    return header.map((h, j) => makeColumn(h, rows.map((r) => (r[j] === undefined ? '' : r[j])), explicitThousands));
  }
  function makeColumn(name, raw, explicitThousands) {
    const nums = parseNumericColumn(raw, explicitThousands);
    const col = { name: String(name).trim() || 'V', type: nums ? 'numeric' : 'text', values: nums || raw.map((v) => (isMissingToken(v) ? null : String(v).trim())) };
    const texts = nums && keptTexts(raw, nums);
    if (texts) col.texts = texts;
    return col;
  }
  // Text columns that are numbers except for a few entries, or that mix two number formats: [{ name, entries }]
  function nearlyNumeric(columns) {
    const out = [];
    for (const c of columns) {
      if (c.type !== 'text') continue;
      const vals = c.values.filter((v) => v !== null && !isDash(v));
      const labels = vals.filter((v) => !isFinite(parseNumber(v)));
      if (vals.length - labels.length < 2 || labels.length * 2 >= vals.length) continue;
      const nums = vals.filter((v) => isFinite(parseNumber(v))).map((v) => String(v).trim()), format = groupingOf(nums);
      const odd = format === null ? [nums.find(commaDecimal), nums.find(pointDecimal)] : nums.filter((t) => !isFinite(parseNumber(t, format)));
      const entries = [...new Set([...labels, ...odd])];
      if (entries.length) out.push({ name: c.name, entries });
    }
    return out;
  }

  function uniqueNames(cols) {
    const seen = new Map();
    cols.forEach((c, i) => {
      let n = c.name || 'V' + (i + 1);
      const base = n; let k = 2;
      while (seen.has(n)) n = base + '_' + k++;
      seen.set(n, 1); c.name = n;
    });
    return cols;
  }

  function parseDelimited(text, opts = {}) {
    text = text.replace(/^﻿/, '');
    if (!text.trim()) throw new Error(T('The file is empty.'));
    const delim = opts.delimiter || sniffDelimiter(text);
    const records = readRecords(text, delim);
    const header = records[0].map((h) => h.trim());
    const rows = records.slice(1);
    const explicitThousands = opts.decimalComma === true ? '.' : opts.decimalComma === false ? ',' : undefined;
    let decimalComma = opts.decimalComma;
    if (decimalComma === undefined) {
      // decimal comma if delimiter isn't comma and comma-decimals appear
      decimalComma = delim !== ',' && rows.some((r) => r.some((v) => /^\s*[-+]?\d+,\d+\s*$/.test(v)));
    }
    const width = Math.max(header.length, ...rows.map((r) => r.length));
    while (header.length < width) header.push('V' + (header.length + 1));
    return { columns: uniqueNames(buildColumns(header, rows, explicitThousands)), meta: { delimiter: delim, decimalComma } };
  }

  // rows of arrays (e.g. from a spreadsheet): first row = names
  function fromMatrix(matrix) {
    const m = matrix.filter((r) => r && r.some((v) => v !== null && v !== undefined && String(v).trim() !== ''));
    if (!m.length) throw new Error(T('The sheet is empty.'));
    const header = m[0].map((h, i) => (h === null || h === undefined || h === '' ? 'V' + (i + 1) : String(h)));
    const width = Math.max(header.length, ...m.map((r) => r.length));
    while (header.length < width) header.push('V' + (header.length + 1));
    const cols = header.map((h, j) => {
      return { ...makeColumn(h, m.slice(1).map((r) => r[j])), name: h.trim() };
    });
    return { columns: uniqueNames(cols) };
  }
  /* A worksheet with its merged cells filled. toMatrix turns the sheet into rows of arrays. Each column keeps the values
     copied into it, so that a response with copies can be reported: they look like replicates but are not. */
  function fromSheet(sheet, toMatrix) {
    // Dates stay the numbers that the workbook stores: with its date format, which only some files keep (.ods), a number would become a Date
    for (const a of Object.keys(sheet)) if (a[0] !== '!' && sheet[a].t === 'n') delete sheet[a].z;
    const before = toMatrix(sheet), filledCells = fillMergedCells(sheet), after = toMatrix(sheet);
    const empty = (v) => v === null || v === undefined || String(v).trim() === '';
    const ds = fromMatrix(after), rows = after.map((r, i) => i).filter((i) => after[i].some((v) => !empty(v))).slice(1);
    ds.columns.forEach((c, j) => {
      const copied = rows.map((i, k) => (empty(before[i] && before[i][j]) && !empty(after[i][j]) ? c.values[k] : null));
      if (copied.some((v) => v !== null)) c.copied = copied;
    });
    return { ...ds, filledCells };
  }
  /* A merged cell holds its value only in the first cell, so the other rows of a merged treatment or block would load empty
     and be left out. Copy the value down its rows; merges in the header row are left alone. Returns the cells filled. */
  function fillMergedCells(sheet) {
    const addr = (r, c) => { let s = ''; for (let k = c + 1; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + (k - 1) % 26) + s; return s + (r + 1); };
    const has = (a) => sheet[a] && sheet[a].v !== undefined && sheet[a].v !== null && String(sheet[a].v).trim() !== '';
    let first = Infinity, filled = 0;
    for (const a of Object.keys(sheet)) if (a[0] !== '!' && has(a)) first = Math.min(first, +a.replace(/^[A-Z]+/, '') - 1);
    for (const m of sheet['!merges'] || []) {
      if (m.s.r <= first || !has(addr(m.s.r, m.s.c))) continue;
      for (let r = m.s.r + 1; r <= m.e.r; r++) if (!has(addr(r, m.s.c))) { sheet[addr(r, m.s.c)] = { ...sheet[addr(m.s.r, m.s.c)] }; filled++; }
    }
    return filled;
  }

  function toCSV(ds, { delimiter = ',', decimalComma = false } = {}) {
    const esc = (v) => {
      if (v === null || v === undefined) return '';
      let s = typeof v === 'number' ? String(v) : String(v);
      if (typeof v === 'number' && decimalComma) s = s.replace('.', ',');
      if (s.includes(delimiter) || s.includes('"') || /[\r\n]/.test(s) || (typeof v !== 'number' && /^\s|\s$/.test(s))) s = '"' + s.replace(/"/g, '""') + '"';
      return s;
    };
    const n = nRows(ds);
    const lines = [ds.columns.map((c) => esc(c.name)).join(delimiter)];
    // codes such as 1.10 keep their spelling, so that they are still there when the file is opened again
    // (with a decimal point, and only when that spelling still gives the same number: 1.250 may stand for 1250)
    const cell = (c, i) => {
      const t = c.texts && !decimalComma ? cellText(c, i) : null, s = t !== null && RX_COMMA.test(t) ? t.replace(',', '.') : t;
      return s !== null && RX_DOT.test(s) && Number(s) === c.values[i] ? s : esc(c.values[i]);
    };
    for (let i = 0; i < n; i++) lines.push(ds.columns.map((c) => cell(c, i)).join(delimiter));
    return lines.join('\r\n') + '\r\n';
  }
  const nRows = (ds) => Math.max(0, ...ds.columns.map((c) => c.values.length));

  /* ---------- FireDAC binary dataset (.fdt, "ADBS" signature) ----------
     Structure (from Sisvar's files): a tagged stream whose tag numbers and type
     codes are assigned per file. Column definitions appear as FF <tag> 04 00
     followed by a byte-length-prefixed UTF-16 name. Each row is
     FF <a> <b> 00 <u32 row number> FF <c>, then (u16 column, value) pairs ending
     with FE FE. A value is an 8-byte double or a u32-length-prefixed string
     (ANSI or UTF-16). Missing cells are simply absent. Value kinds are inferred
     from the row bytes because type codes differ between files. */
  function parseFDT(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const n = u8.length;
    if (String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== 'ADBS') throw new Error(T('Not a FireDAC binary file (.fdt).'));
    const u16 = (i) => (i + 1 < n ? dv.getUint16(i, true) : -1), u32 = (i) => (i + 3 < n ? dv.getUint32(i, true) : -1);
    const utf16 = (at, bytes) => { let s = ''; for (let k = 0; k + 1 < bytes; k += 2) s += String.fromCharCode(u16(at + k)); return s; };
    // 1) column definitions
    const found = [];
    for (let p = 8; p < n - 8; p++) {
      if (u8[p] !== 0xFF || (u8[p + 2] !== 0x04 && u8[p + 2] !== 0x05) || u8[p + 3] !== 0x00) continue; // name or display-name attribute
      const L = u32(p + 4);
      if (!(L > 0 && L < 1024 && L % 2 === 0 && p + 8 + L <= n)) continue;
      const name = utf16(p + 8, L);
      if (!/^[^\u0000-\u001f]+$/.test(name)) continue;
      found.push({ tag: u8[p + 1], name, end: p + 8 + L });
    }
    const counts = {}; found.forEach((f) => (counts[f.tag] = (counts[f.tag] || 0) + 1));
    const colTag = +Object.keys(counts).sort((x, y) => counts[y] - counts[x] || (found.find((f) => f.tag == x).name === '_FD_TAB') - (found.find((f) => f.tag == y).name === '_FD_TAB'))[0];
    const cols = found.filter((f) => f.tag === colTag && f.name !== '_FD_TAB');
    if (!cols.length) throw new Error(T('No columns found in .fdt file.'));
    const ncol = cols.length;
    // 2) locate the first row: FF a b 00 00000000 FF c   (row number 0)
    let start = -1, a = 0, b = 0, c = 0;
    for (let p = cols[ncol - 1].end; p < n - 10; p++) {
      if (u8[p] === 0xFF && u8[p + 3] === 0 && u32(p + 4) === 0 && u8[p + 8] === 0xFF) { start = p; a = u8[p + 1]; b = u8[p + 2]; c = u8[p + 9]; break; }
    }
    const rows = [];
    if (start < 0) return { columns: cols.map((col) => ({ name: col.name, type: 'numeric', values: [] })) };
    const kind = new Array(ncol).fill(null); // 'num' | 'ansi' | 'wide'
    const validNext = (i) => i >= n || u8[i] === 0xFE || (u16(i) >= 0 && u16(i) < ncol);
    const tryStr = (i) => {
      const L = u32(i);
      if (!(L >= 0 && L < 100000 && i + 4 + L <= n)) return null;
      const bytes = u8.subarray(i + 4, i + 4 + L);
      if (!validNext(i + 4 + L)) return null;
      const wide = L % 2 === 0 && L > 0 && bytes.every((v, k) => (k % 2 ? v === 0 : v !== 0));
      if (!wide && !bytes.every((v) => v >= 0x20 || v === 9)) return null;
      return { kind: wide ? 'wide' : 'ansi', len: 4 + L, value: wide ? utf16(i + 4, L) : decodeAnsi(bytes) };
    };
    let p = start;
    while (p < n - 9 && u8[p] === 0xFF && u8[p + 1] === a && u8[p + 2] === b) {
      p += 8;
      if (u8[p] !== 0xFF || u8[p + 1] !== c) break;
      p += 2;
      const row = new Array(ncol).fill(null);
      while (p < n && u8[p] !== 0xFE) {
        const ci = u16(p); p += 2;
        if (!(ci >= 0 && ci < ncol)) { p = n; break; }
        let k = kind[ci], took = false;
        if (k !== 'num') {
          const st = tryStr(p);
          if (st && (k || ((!validNext(p + 8) || /[A-Za-z]/.test(st.value)) && st.len > 4))) { row[ci] = st.value; p += st.len; kind[ci] = st.kind; took = true; }
        }
        if (!took) { if (p + 8 > n) throw new Error(T('Truncated FireDAC binary file (.fdt).')); row[ci] = dv.getFloat64(p, true); p += 8; kind[ci] = 'num'; }
      }
      rows.push(row);
      while (p < n && u8[p] === 0xFE) p++;
    }
    const columns = cols.map((col, j) => {
      const text = kind[j] === 'ansi' || kind[j] === 'wide';
      return { name: col.name, type: text ? 'text' : 'numeric', values: rows.map((r) => (r[j] === null || r[j] === undefined ? null : text ? String(r[j]) : r[j])) };
    });
    return { columns: uniqueNames(columns) };
  }
  const CP1252 = { 0x80: 0x20AC, 0x82: 0x201A, 0x83: 0x0192, 0x84: 0x201E, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x02C6, 0x89: 0x2030, 0x8A: 0x0160, 0x8B: 0x2039, 0x8C: 0x0152, 0x8E: 0x017D, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201C, 0x94: 0x201D, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x02DC, 0x99: 0x2122, 0x9A: 0x0161, 0x9B: 0x203A, 0x9C: 0x0153, 0x9E: 0x017E, 0x9F: 0x0178 };
  const decodeAnsi = (bytes) => { let s = ''; for (const v of bytes) s += String.fromCharCode(CP1252[v] || v); return s; };

  function numericValues(col) { return col.values.filter((v) => typeof v === 'number' && isFinite(v)); }

  const Data = { parseDelimited, fromMatrix, toCSV, parseFDT, parseNumber, parseCellNumber, nRows, makeColumn, numericValues, uniqueNames, textToNumbers, cellText, nearlyNumeric, fillMergedCells, fromSheet };
  root.Data = Data;
  if (typeof module !== 'undefined' && module.exports) module.exports = Data;
})(typeof globalThis !== 'undefined' ? globalThis : this);
