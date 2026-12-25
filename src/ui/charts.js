/* VarStat — SVG charts (histogram + polygon + normal curve, density lines, regression fits). */
(function (root) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  let clipSeq = 0;
  const LIGHT_VARS = { '--chart-bg': '#ffffff', '--ink': '#18261f', '--muted': '#56655d', '--grid': '#e3e9e3', '--bar': '#cfe3d6', '--bar-edge': '#6f9a82', '--accent': '#2c6a4c', '--accent-2': '#b5651d' };

  function niceTicks(lo, hi, n = 6) {
    if (!(hi > lo)) { hi = lo + 1; }
    const span = hi - lo, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const err = step0 / mag, step = (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1) * mag;
    const t0 = Math.ceil(lo / step - 1e-9) * step, out = [];
    for (let t = t0; t <= hi + step * 1e-9; t += step) out.push(Math.abs(t) < step * 1e-9 ? 0 : t);
    return { ticks: out, step };
  }
  const tickLabel = (v, step) => { const d = Math.max(0, -Math.floor(Math.log10(step) + 1e-9)); return v.toFixed(Math.min(d, 8)); };

  /* spec: { title, xLabel, yLabel, layers: [{type:'bars', bars:[{x0,x1,y}]}, {type:'line', x:[], y:[], dash, cls}, {type:'points', x:[], y:[]}], xDomain?, yDomain? } */
  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  function truncateLabel(s, max) {
    const str = String(s);
    if (str.length <= max) return str;
    return str.slice(0, max - 1).trimEnd() + '…';
  }
  function render(spec, opts = {}) {
    const W = opts.width || 640, baseH = opts.height || 380;
    const legendCount = spec.legend && spec.legend.length ? spec.legend.length : 0;
    const legendH = legendCount ? legendCount * 18 + 8 : 0;
    const topBase = spec.title ? 40 : 16;
    const m = { l: 64, r: 20, t: topBase + legendH, b: 52 };
    let xMin = Infinity, xMax = -Infinity, yMin = Infinity, yMax = -Infinity;
    let hasDataY = false;
    const updX = (v) => { if (isNum(v)) { if (v < xMin) xMin = v; if (v > xMax) xMax = v; } };
    const updY = (v) => { if (isNum(v)) { hasDataY = true; if (v < yMin) yMin = v; if (v > yMax) yMax = v; } };
    for (const L of spec.layers) {
      if (L.type === 'bars') L.bars.forEach((b) => { updX(b.x0); updX(b.x1); updY(b.y); });
      else if (L.type === 'errorbars') { if (L.lo && L.hi) for (let i = 0; i < L.x.length; i++) if (isNum(L.x[i])) { updX(L.x[i]); updY(L.lo[i]); updY(L.hi[i]); } }
      else { for (let i = 0; i < L.x.length; i++) if (isNum(L.x[i]) && isNum(L.y[i])) { updX(L.x[i]); updY(L.y[i]); } }
    }
    if (!isNum(xMin)) { xMin = 0; xMax = 1; }
    if (!hasDataY) { yMin = 0; yMax = 1; }
    let [x0, x1] = spec.xDomain || [xMin, xMax];
    let [y0, y1] = spec.yDomain || [spec.yNoZero ? yMin : Math.min(0, yMin), spec.yNoZero ? yMax : Math.max(0, yMax)];
    if (x1 === x0) { x0 -= 1; x1 += 1; }
    if (y1 === y0) { y1 = y0 + 1; }
    const padY = (y1 - y0) * 0.06; if (!spec.yDomain) { y1 += padY; if (spec.yNoZero) y0 -= padY; }
    const xt = niceTicks(x0, x1), yt = niceTicks(y0, y1, 5);
    const xTicks = (spec.xLabels || xt.ticks.filter((t) => t >= x0 - 1e-12 && t <= x1 + 1e-12).map((t) => [t, tickLabel(t, xt.step)]))
      .map(([t, lab]) => [t, String(lab)]);
    const cw = 7.4;
    const maxYTickChars = yt.ticks.filter((t) => t >= y0 - 1e-12 && t <= y1 + 1e-12).reduce((mx, t) => Math.max(mx, tickLabel(t, yt.step).length), 0);
    m.l = Math.max(m.l, Math.ceil(maxYTickChars * cw + (spec.yLabel ? 42 : 16)));
    const xAt = (v, ml, mr) => ml + (v - x0) / (x1 - x0) * (W - ml - mr);
    const sortedTicks = xTicks.slice().sort((a, b) => a[0] - b[0]);
    let rotateDeg = 0;
    let maxChars = Infinity;
    let flatFits = true;
    for (let i = 0; i < sortedTicks.length; i++) {
      const [t, lab] = sortedTicks[i];
      const cx = xAt(t, m.l, m.r), w = lab.length * cw;
      if (cx - w / 2 < 4 || cx + w / 2 > W - 4) { flatFits = false; break; }
      if (i > 0) {
        const [pt, plab] = sortedTicks[i - 1];
        const px = xAt(pt, m.l, m.r), pw = plab.length * cw;
        if (px + pw / 2 + 8 > cx - w / 2) { flatFits = false; break; }
      }
    }
    const tickEntries = xTicks.map(([t, full]) => ({ t, full, disp: full }));
    if (!flatFits && sortedTicks.length) {
      maxChars = 22;
      tickEntries.forEach((e) => { e.disp = truncateLabel(e.full, maxChars); });
      const calcMinGap = (ml, mr) => {
        let g = W - ml - mr;
        for (let i = 1; i < sortedTicks.length; i++) {
          const d = xAt(sortedTicks[i][0], ml, mr) - xAt(sortedTicks[i - 1][0], ml, mr);
          if (d < g) g = d;
        }
        return g;
      };
      const minGap0 = calcMinGap(m.l, m.r);
      rotateDeg = minGap0 < 26 ? 60 : minGap0 < 72 ? 45 : 35;
      const rad = rotateDeg * Math.PI / 180;
      const cosA = Math.cos(rad), sinA = Math.sin(rad);
      for (let pass = 0; pass < 2; pass++) {
        let maxLeftOver = 0, maxRightOver = 0;
        for (const e of tickEntries) {
          const cx = xAt(e.t, m.l, m.r);
          const w = e.disp.length * cw;
          const left = cx - (w * cosA + 6 * sinA);
          const right = cx + 6 * sinA;
          if (left < 10) maxLeftOver = Math.max(maxLeftOver, 10 - left);
          if (right > W - 10) maxRightOver = Math.max(maxRightOver, right - (W - 10));
        }
        if (maxLeftOver > 0 && m.l < W * 0.35) m.l = Math.min(Math.round(W * 0.35), Math.ceil(m.l + maxLeftOver));
        if (maxRightOver > 0 && m.r < W * 0.2) m.r = Math.min(Math.round(W * 0.2), Math.ceil(m.r + maxRightOver));
      }
      let maxDrop = 0;
      for (const e of tickEntries) {
        const w = e.disp.length * cw;
        const drop = w * sinA + 12 * cosA;
        if (drop > maxDrop) maxDrop = drop;
      }
      m.b = Math.max(m.b, Math.ceil(14 + maxDrop + (spec.xLabel ? 26 : 12)));
    }
    const H = baseH + legendH + Math.max(0, m.b - 52);
    const X = (v) => xAt(v, m.l, m.r);
    const Y = (v) => H - m.b - (v - y0) / (y1 - y0) * (H - m.t - m.b);
    const parts = [];
    parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="var(--chart-bg)"/>`);
    if (spec.title) parts.push(`<text x="${W / 2}" y="24" text-anchor="middle" class="c-title" fill="var(--ink)">${esc(spec.title)}</text>`);
    yt.ticks.filter((t) => t >= y0 - 1e-12 && t <= y1 + 1e-12).forEach((t) => {
      parts.push(`<line x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}" stroke="var(--grid)" stroke-width="1"/>`);
      parts.push(`<text x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end" class="c-tick" fill="var(--muted)">${tickLabel(t, yt.step)}</text>`);
    });
    tickEntries.forEach(({ t, full, disp }) => {
      const tx = X(t), ty = H - m.b;
      parts.push(`<line x1="${tx}" x2="${tx}" y1="${ty}" y2="${ty + 5}" stroke="var(--muted)"/>`);
      const titleEl = disp !== full ? `<title>${esc(full)}</title>` : '';
      if (rotateDeg) {
        parts.push(`<text transform="translate(${tx} ${ty + 14}) rotate(-${rotateDeg})" text-anchor="end" dy="0.32em" class="c-tick" fill="var(--muted)">${titleEl}${esc(disp)}</text>`);
      } else {
        parts.push(`<text x="${tx}" y="${ty + 19}" text-anchor="middle" class="c-tick" fill="var(--muted)">${titleEl}${esc(disp)}</text>`);
      }
    });
    parts.push(`<line x1="${m.l}" x2="${W - m.r}" y1="${H - m.b}" y2="${H - m.b}" stroke="var(--ink)" stroke-width="1"/>`);
    parts.push(`<line x1="${m.l}" x2="${m.l}" y1="${m.t}" y2="${H - m.b}" stroke="var(--ink)" stroke-width="1"/>`);
    const clip = `vs-clip-${++clipSeq}`;
    parts.push(`<defs><clipPath id="${clip}"><rect x="${m.l}" y="${m.t - 2}" width="${W - m.l - m.r}" height="${H - m.t - m.b + 2}"/></clipPath></defs><g clip-path="url(#${clip})">`);
    for (const L of spec.layers) {
      if (L.type === 'bars') L.bars.forEach((b) => { if (isNum(b.x0) && isNum(b.x1) && isNum(b.y)) parts.push(`<rect x="${X(b.x0) + 0.5}" y="${Y(b.y)}" width="${Math.max(0, X(b.x1) - X(b.x0) - 1)}" height="${Math.max(0, Y(y0 > 0 ? y0 : 0) - Y(b.y))}" fill="var(--bar)" stroke="var(--bar-edge)" stroke-width="1"/>`); });
      if (L.type === 'line') {
        const pts = L.x.map((x, i) => [x, L.y[i]]).filter((p) => isNum(p[0]) && isNum(p[1]));
        if (pts.length) parts.push(`<polyline fill="none" stroke="${L.color || 'var(--accent)'}" stroke-width="${L.width || 2.25}" ${L.dash ? 'stroke-dasharray="6 4"' : ''} stroke-linejoin="round" points="${pts.map((p) => X(p[0]).toFixed(2) + ',' + Y(p[1]).toFixed(2)).join(' ')}"/>`);
      }
      if (L.type === 'errorbars' && L.lo && L.hi) L.x.forEach((x, i) => { if (isNum(x) && isNum(L.lo[i]) && isNum(L.hi[i])) { const cx = X(x), y1 = Y(L.lo[i]), y2 = Y(L.hi[i]), col = L.color || 'var(--accent)'; parts.push(`<line x1="${cx}" x2="${cx}" y1="${y1}" y2="${y2}" stroke="${col}" stroke-width="1.75"/><line x1="${cx - 6}" x2="${cx + 6}" y1="${y1}" y2="${y1}" stroke="${col}" stroke-width="1.75"/><line x1="${cx - 6}" x2="${cx + 6}" y1="${y2}" y2="${y2}" stroke="${col}" stroke-width="1.75"/>`); } });
      if (L.type === 'points') L.x.forEach((x, i) => { if (isNum(x) && isNum(L.y[i])) parts.push(`<circle cx="${X(x)}" cy="${Y(L.y[i])}" r="4.5" fill="var(--chart-bg)" stroke="${L.color || 'var(--ink)'}" stroke-width="2"/>`); });
    }
    parts.push('</g>');
    if (spec.xLabel) parts.push(`<text x="${(m.l + W - m.r) / 2}" y="${H - 12}" text-anchor="middle" class="c-label" fill="var(--ink)">${esc(spec.xLabel)}</text>`);
    if (spec.yLabel) parts.push(`<text transform="translate(16 ${(m.t + H - m.b) / 2}) rotate(-90)" text-anchor="middle" class="c-label" fill="var(--ink)">${esc(spec.yLabel)}</text>`);
    if (legendCount) {
      const lx = W - m.r, ly = topBase + 6;
      parts.push('<g class="c-legend">');
      spec.legend.slice().reverse().forEach((g, i) => {
        parts.push(`<g transform="translate(${lx} ${ly + i * 18})"><text x="-22" y="4" text-anchor="end" class="c-tick" fill="var(--ink)">${esc(g.label)}</text><line x1="-18" x2="0" y1="0" y2="0" stroke="${g.color || 'var(--accent)'}" stroke-width="2.5" ${g.dash ? 'stroke-dasharray="6 4"' : ''}/></g>`);
      });
      parts.push('</g>');
    }
    return `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(spec.title || (typeof T === 'function' ? T('chart') : 'chart'))}" class="chart-svg">${parts.join('')}</svg>`;
  }

  // Export a standalone SVG string with concrete colors (light palette by default for HTML/Word/print)
  function standalone(svgEl, { light = true } = {}) {
    if (!svgEl) return '';
    const cs = light ? null : getComputedStyle(svgEl);
    const vars = Object.keys(LIGHT_VARS);
    let s = svgEl.outerHTML;
    for (const v of vars) s = s.split(`var(${v})`).join(light ? LIGHT_VARS[v] : (cs.getPropertyValue(v).trim() || LIGHT_VARS[v]));
    s = s.replace('<svg ', '<svg style="font-family: Helvetica, Arial, sans-serif" ');
    s = s.replace(/class="c-title"/g, 'font-size="16" font-weight="600"').replace(/class="c-tick"/g, 'font-size="12"').replace(/class="c-label"/g, 'font-size="13"');
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + s;
  }
  function toPNG(svgEl, scale = 2) {
    return new Promise((resolve, reject) => {
      const fail = () => reject(new Error(typeof T === 'function' ? T('PNG export failed') : 'PNG export failed'));
      if (!svgEl) return fail();
      const vb = svgEl.viewBox && svgEl.viewBox.baseVal;
      const w = (vb && vb.width) || svgEl.clientWidth || 640;
      const h = (vb && vb.height) || svgEl.clientHeight || 380;
      if (!(w > 0 && h > 0)) return fail();
      const s = standalone(svgEl);
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
        const ctx = c.getContext('2d');
        if (!ctx) return fail();
        ctx.scale(scale, scale); ctx.drawImage(img, 0, 0, w, h);
        c.toBlob((b) => (b ? resolve(b) : fail()), 'image/png');
      };
      img.onerror = fail;
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
    });
  }

  root.Charts = { render, standalone, toPNG, niceTicks };
})(typeof globalThis !== 'undefined' ? globalThis : this);
