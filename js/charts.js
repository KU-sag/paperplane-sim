/* SVG グラフ（折れ線・散布・ヒストグラム・ヒートマップ）。色は CSS 変数を参照する */
const Charts = (() => {
  'use strict';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COL = i => `var(--series-${i + 1})`;
  const nice = (span, n) => { const r = span / n, p = 10 ** Math.floor(Math.log10(r)), m = r / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; };
  function ticks(a, b, n) { const s = nice(b - a || 1, n), o = []; for (let v = Math.ceil(a / s - 1e-9) * s; v <= b + s * 1e-9; v += s) o.push(Math.abs(v) < s * 1e-9 ? 0 : v); o.step = s; return o; }
  const lab = (v, s) => v.toFixed(Math.max(0, Math.min(6, -Math.floor(Math.log10(s) + 1e-9))));
  const num = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '—';

  // 速度などの大きさを表す色（遅い 青 → 緑 → 黄 → 赤 速い）。t: 0～1
  const STOPS = [[44, 111, 214], [24, 167, 167], [108, 191, 58], [242, 181, 26], [226, 69, 47]];
  const ramp = t => { t = Math.max(0, Math.min(1, t)) * (STOPS.length - 1); const i = Math.min(STOPS.length - 2, Math.floor(t)), f = t - i; return `rgb(${STOPS[i].map((v, k) => Math.round(v + (STOPS[i + 1][k] - v) * f)).join()})`; };
  const rampKey = (lo, hi, label, d = 1) => `<div class="ramp"><span>${esc(label)}</span><span>${num(lo, d)}</span><i style="background:linear-gradient(90deg,${STOPS.map(c => `rgb(${c.join()})`).join()})"></i><span>${num(hi, d)}</span></div>`;
  let tip;
  function showTip(e, html) {
    if (!tip) { tip = document.createElement('div'); tip.className = 'tip'; document.body.appendChild(tip); }
    tip.innerHTML = html; tip.style.display = 'block';
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(4, e.clientX + 14 + w > innerWidth ? e.clientX - w - 14 : e.clientX + 14) + 'px';
    tip.style.top = Math.max(4, Math.min(innerHeight - h - 4, e.clientY - h - 10)) + 'px';
  }
  const hideTip = () => { if (tip) tip.style.display = 'none'; };

  function frame(el, o, table) { // 見出し・凡例・表切り替え
    const open = el.dataset.table === '1';
    const leg = o.series && o.series.length > 1 ? `<div class="legend">${o.series.map((s, i) => `<span><i style="background:${o.heat && s.vals ? `linear-gradient(90deg,${ramp(0)},${ramp(0.5)},${ramp(1)})` : COL(s.color ?? i)}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
    el.classList.add('chart');
    el.innerHTML = `<div class="chart-head"><div><h3>${esc(o.title)}</h3>${o.sub ? `<p>${esc(o.sub)}</p>` : ''}</div><button class="mini" type="button">${open ? 'グラフ' : '表'}</button></div>${leg}${o.heat && !open ? rampKey(o.heat.lo, o.heat.hi, o.heat.label) : ''}<div class="plot"></div>`;
    const plot = el.querySelector('.plot');
    el.querySelector('button').onclick = () => { el.dataset.table = open ? '' : '1'; o.redraw(); };
    if (open) { plot.innerHTML = `<div class="table-wrap">${table()}</div>`; return null; }
    return plot;
  }
  const tableHTML = (head, rows) => `<table class="data"><thead><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;

  /* o: {title, sub, x, y, series:[{name,pts,color,dots}], refs:[{x|y,label}], marks:[{x,y,label}], equal, near, height, zeroY} */
  function line(el, o) {
    o.redraw = () => line(el, o); el._redraw = o.redraw;
    const dx = o.xd ?? 2, dy = o.yd ?? 2, multi = o.series.length > 1;
    const plot = frame(el, o, () => {
      const rows = []; o.series.forEach(s => { const st = Math.max(1, Math.ceil(s.pts.length / 120)); s.pts.forEach((p, i) => { if (i % st === 0 || i === s.pts.length - 1) rows.push([...(multi ? [s.name] : []), num(p[0], dx), num(p[1], dy)]); }); });
      return tableHTML([...(multi ? ['系列'] : []), o.x, o.y], rows);
    });
    if (!plot) return { mark() {} };
    const W = Math.max(240, plot.clientWidth || 500), L = 52, R = 16, T = 10, B = 38; let H = o.height || 230;
    const all = o.series.flatMap(s => s.pts).filter(p => isFinite(p[0]) && isFinite(p[1]));
    if (!all.length) { plot.innerHTML = '<p class="empty">データがありません</p>'; return { mark() {} }; }
    const refs = o.refs || []; let x0 = 1 / 0, x1 = -1 / 0, y0 = 1 / 0, y1 = -1 / 0;
    for (const p of all) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
    for (const r of refs) if (r.y !== undefined) { y0 = Math.min(y0, r.y); y1 = Math.max(y1, r.y); }
    if (o.zeroY) { y0 = Math.min(0, y0); y1 = Math.max(0, y1); }
    if (x1 - x0 < 1e-9) { x0 -= 0.5; x1 += 0.5; }
    if (y1 - y0 < 1e-6) { y0 -= 0.5; y1 += 0.5; } else { const m = (y1 - y0) * 0.06; if (!(o.zeroY && y0 === 0)) y0 -= m; y1 += m; }
    if (o.equal) { // 縦横同縮尺（高さが足りないときは横の範囲を広げる）
      let h = (y1 - y0) * (W - L - R) / (x1 - x0); const max = o.maxH || 340;
      if (h > max) { const add = ((y1 - y0) * (W - L - R) / max - (x1 - x0)); x1 += add; h = max; }
      if (h < 90) { const c = (y0 + y1) / 2, half = 45 * (x1 - x0) / (W - L - R); if (o.zeroY) y1 = y0 + 2 * half; else { y0 = c - half; y1 = c + half; } h = 90; }
      H = h + T + B;
    }
    const X = v => L + (v - x0) / (x1 - x0) * (W - L - R), Y = v => H - B - (v - y0) / (y1 - y0) * (H - T - B);
    const tx = ticks(x0, x1, W > 480 ? 8 : 5), ty = ticks(y0, y1, Math.max(2, Math.round((H - T - B) / 42)));
    let g = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(o.title)}">`;
    ty.forEach(v => { g += `<line class="${v === 0 ? 'axis' : 'grid'}" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text class="tk" x="${L - 7}" y="${Y(v) + 4}" text-anchor="end">${lab(v, ty.step)}</text>`; });
    tx.forEach(v => { g += `<text class="tk" x="${X(v)}" y="${H - B + 16}" text-anchor="middle">${lab(v, tx.step)}</text>`; });
    g += `<line class="axis" x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}"/><text class="tk" x="${(L + W - R) / 2}" y="${H - 5}" text-anchor="middle">${esc(o.x)}</text><text class="tk" transform="translate(12 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${esc(o.y)}</text>`;
    refs.forEach(r => {
      if (r.y !== undefined) g += `<line class="ref" x1="${L}" x2="${W - R}" y1="${Y(r.y)}" y2="${Y(r.y)}"/><text class="lb" x="${W - R}" y="${Y(r.y) - 5}" text-anchor="end">${esc(r.label)}</text>`;
      else if (r.x >= x0 && r.x <= x1) { const end = X(r.x) > W * 0.7; g += `<line class="ref" x1="${X(r.x)}" x2="${X(r.x)}" y1="${T}" y2="${H - B}"/><text class="lb" x="${X(r.x) + (end ? -5 : 5)}" y="${T + 10}" text-anchor="${end ? 'end' : 'start'}">${esc(r.label)}</text>`; }
    });
    o.series.forEach((s, i) => {
      const c = COL(s.color ?? i), P = s.pts.filter(p => isFinite(p[0]) && isFinite(p[1]));
      if (s.dots) g += P.map(p => `<circle cx="${X(p[0]).toFixed(1)}" cy="${Y(p[1]).toFixed(1)}" r="4" fill="${c}" stroke="var(--surface)" stroke-width="${P.length > 150 ? 1 : 2}"/>`).join('');
      else if (o.heat && s.vals) { // 区間ごとに色を変える（同じ色の区間はまとめて1本にする）
        const { lo, hi } = o.heat, bin = v => Math.round(Math.max(0, Math.min(1, (v - lo) / (hi - lo || 1))) * 40), xy = j => X(s.pts[j][0]).toFixed(1) + ',' + Y(s.pts[j][1]).toFixed(1);
        for (let j = 0; j + 1 < s.pts.length;) { const b = bin((s.vals[j] + s.vals[j + 1]) / 2); let k = j + 1; while (k + 1 < s.pts.length && bin((s.vals[k] + s.vals[k + 1]) / 2) === b) k++; let d = 'M' + xy(j); for (let m = j + 1; m <= k; m++) d += 'L' + xy(m); g += `<path d="${d}" fill="none" stroke="${ramp(b / 40)}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`; j = k; }
      } else g += `<path d="M${P.map(p => X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join('L')}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    });
    (o.marks || []).forEach(m => { const end = X(m.x) > W * 0.65; g += `<circle cx="${X(m.x)}" cy="${Y(m.y)}" r="4.5" fill="var(--ink)" stroke="var(--surface)" stroke-width="2"/><text class="lb" x="${X(m.x) + (end ? -8 : 8)}" y="${Y(m.y) - 8}" text-anchor="${end ? 'end' : 'start'}">${esc(m.label)}</text>`; });
    g += `<circle class="pm" r="6" fill="var(--ink)" stroke="var(--surface)" stroke-width="2" display="none"/><line class="cross" y1="${T}" y2="${H - B}" display="none"/><g class="hd"></g><rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"/></svg>`;
    plot.innerHTML = g;
    const svg = plot.firstChild, cross = svg.querySelector('.cross'), hd = svg.querySelector('.hd'), pm = svg.querySelector('.pm');
    svg.onpointermove = e => {
      const b = svg.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top; let html = '', dots = '', head = null, best = null;
      o.series.forEach((s, i) => { // near: 平面上で最も近い点、通常: 横軸で最も近い点
        let bp = null, bd = 1 / 0; for (const p of s.pts) { const d = o.near ? Math.hypot(X(p[0]) - mx, Y(p[1]) - my) : Math.abs(X(p[0]) - mx); if (d < bd) { bd = d; bp = p; } }
        if (!bp) return; const hit = { i, s, p: bp, d: bd };
        if (o.near) { if (!best || bd < best.d) best = hit; return; }
        head = head ?? bp[0]; html += row(hit); dots += dot(hit);
      });
      function row(h) { return `<div><i style="background:${COL(h.s.color ?? h.i)}"></i>${multi ? esc(h.s.name) + ' ' : ''}<b>${num(h.p[1], dy)}</b></div>`; }
      function dot(h) { return `<circle cx="${X(h.p[0])}" cy="${Y(h.p[1])}" r="4.5" fill="${COL(h.s.color ?? h.i)}" stroke="var(--surface)" stroke-width="2"/>`; }
      if (o.near) { if (!best || best.d > 60) { svg.onpointerleave(); return; } head = best.p[0]; html = row(best) + (best.p[2] ? `<div>${esc(best.p[2])}</div>` : ''); dots = dot(best); }
      else { cross.setAttribute('display', ''); cross.setAttribute('x1', X(head)); cross.setAttribute('x2', X(head)); }
      hd.innerHTML = dots; showTip(e, `<div class="th">${esc(o.x)} ${num(head, dx)} ／ ${esc(o.y)}</div>${html}`);
    };
    svg.onpointerleave = () => { hideTip(); cross.setAttribute('display', 'none'); hd.innerHTML = ''; };
    return { mark(x, y) { pm.setAttribute('display', ''); pm.setAttribute('cx', X(x)); pm.setAttribute('cy', Y(y)); } };
  }

  function hist(el, o) { // o: {title, sub, x, values, refs}
    o.redraw = () => hist(el, o); el._redraw = o.redraw;
    const v = o.values, a = Math.min(...v), b = Math.max(...v), st = nice(b - a || 1, Math.min(18, Math.max(6, Math.sqrt(v.length) * 1.2))), lo = Math.floor(a / st) * st, n = Math.max(1, Math.floor((b - lo) / st + 1e-9) + 1), c = new Array(n).fill(0);
    v.forEach(x => c[Math.min(n - 1, Math.floor((x - lo) / st + 1e-9))]++);
    const rg = i => `${lab(lo + i * st, st)}–${lab(lo + (i + 1) * st, st)}`;
    const plot = frame(el, o, () => tableHTML([o.x, '回数'], c.map((k, i) => [rg(i), k]))); if (!plot) return;
    const W = Math.max(240, plot.clientWidth), H = 240, L = 44, R = 12, T = 22, B = 38, m = Math.max(...c) * 1.05, hi = lo + n * st, X = x => L + (x - lo) / (hi - lo) * (W - L - R), Y = k => H - B - k / m * (H - T - B);
    const ty = ticks(0, m, 4).filter(k => Number.isInteger(k)), tx = ticks(lo, hi, 7); let g = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(o.title)}">`;
    ty.forEach(k => { g += `<line class="${k ? 'grid' : 'axis'}" x1="${L}" x2="${W - R}" y1="${Y(k)}" y2="${Y(k)}"/><text class="tk" x="${L - 7}" y="${Y(k) + 4}" text-anchor="end">${k}</text>`; });
    tx.forEach(x => { g += `<text class="tk" x="${X(x)}" y="${H - B + 16}" text-anchor="middle">${lab(x, tx.step)}</text>`; });
    c.forEach((k, i) => { if (!k) return; const x = X(lo + i * st) + 1, w = X(lo + (i + 1) * st) - x - 1, y = Y(k), h = H - B - y, r = Math.min(4, h, w / 2); g += `<path data-i="${i}" fill="var(--series-1)" d="M${x},${H - B}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${H - B}Z"/>`; });
    (o.refs || []).forEach((r, i) => { const end = X(r.x) > W * 0.6; g += `<line class="ref" x1="${X(r.x)}" x2="${X(r.x)}" y1="${T - 8}" y2="${H - B}"/><text class="lb" x="${X(r.x) + (end ? -5 : 5)}" y="${T - 2 + i * 14}" text-anchor="${end ? 'end' : 'start'}">${esc(r.label)}</text>`; });
    g += `<text class="tk" x="${(L + W - R) / 2}" y="${H - 5}" text-anchor="middle">${esc(o.x)}</text><text class="tk" transform="translate(12 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">回数</text></svg>`;
    plot.innerHTML = g; const svg = plot.firstChild;
    svg.onpointermove = e => { const i = e.target.dataset && e.target.dataset.i; if (i === undefined) return hideTip(); showTip(e, `<div class="th">${rg(+i)} m</div><div><b>${c[i]}</b> 回（${(c[i] / v.length * 100).toFixed(1)}%）</div>`); };
    svg.onpointerleave = hideTip;
  }

  const RAMP = ['#cce3fd', '#b6d5f8', '#9dc8f7', '#84b9f3', '#6aabf1', '#519ced', '#338ced', '#257de0', '#2370cd', '#1b64be', '#1757ac', '#0f4a96', '#0e3d7e'];
  function heat(el, o) { // o: {title, sub, x, y, xs, ys, z[j][i], unit, now:{x,y}, onpick}
    o.redraw = () => heat(el, o); el._redraw = o.redraw;
    const plot = frame(el, o, () => tableHTML([`${o.y} ＼ ${o.x}`, ...o.xs.map(v => num(v, 1))], o.ys.map((y, j) => [num(y, 1), ...o.z[j].map(v => num(v, 1))]))); if (!plot) return;
    const dark = matchMedia('(prefers-color-scheme: dark)').matches, ramp = dark ? RAMP.slice().reverse() : RAMP;
    const W = Math.max(280, plot.clientWidth), H = 380, L = 52, R = 70, T = 8, B = 40, nx = o.xs.length, ny = o.ys.length, cw = (W - L - R) / nx, ch = (H - T - B) / ny, flat = o.z.flat().filter(isFinite), hi = Math.max(...flat), lo = Math.min(0, ...flat);
    const col = v => ramp[Math.max(0, Math.min(12, Math.floor((v - lo) / (hi - lo || 1) * 12.999)))]; let g = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(o.title)}">`;
    let bi = 0, bj = 0; o.z.forEach((r, j) => r.forEach((v, i) => { if (v > o.z[bj][bi]) { bi = i; bj = j; } g += `<rect data-i="${i}" data-j="${j}" x="${L + i * cw}" y="${H - B - (j + 1) * ch}" width="${cw + 0.4}" height="${ch + 0.4}" fill="${col(v)}"/>`; }));
    o.xs.forEach((v, i) => { if (i % Math.ceil(nx / 8) === 0) g += `<text class="tk" x="${L + (i + .5) * cw}" y="${H - B + 16}" text-anchor="middle">${num(v, 1)}</text>`; });
    o.ys.forEach((v, j) => { if (j % Math.ceil(ny / 8) === 0) g += `<text class="tk" x="${L - 7}" y="${H - B - (j + .5) * ch + 4}" text-anchor="end">${num(v, 0)}</text>`; });
    const pt = (x, y, t) => { const end = x > W * .6; g += `<circle cx="${x}" cy="${y}" r="5.5" fill="var(--ink)" stroke="var(--surface)" stroke-width="2" pointer-events="none"/><text class="hl" x="${x + (end ? -10 : 10)}" y="${y + 4}" text-anchor="${end ? 'end' : 'start'}" pointer-events="none">${esc(t)}</text>`; };
    const sx = (o.xs[nx - 1] - o.xs[0]) / (nx - 1), sy = (o.ys[ny - 1] - o.ys[0]) / (ny - 1), px = L + ((o.now.x - o.xs[0]) / sx + .5) * cw, py = H - B - ((o.now.y - o.ys[0]) / sy + .5) * ch;
    if (px >= L && px <= W - R && py >= T && py <= H - B) pt(px, py, '現在の設定');
    pt(L + (bi + .5) * cw, H - B - (bj + .5) * ch, `最大 ${num(hi, 1)} ${o.unit}`);
    const bh = (H - T - B) / 13; ramp.forEach((c, k) => { g += `<rect x="${W - R + 14}" y="${H - B - (k + 1) * bh}" width="12" height="${bh + .4}" fill="${c}"/>`; });
    [lo, (lo + hi) / 2, hi].forEach((v, k) => { g += `<text class="tk" x="${W - R + 31}" y="${H - B - k / 2 * (H - T - B) + (k === 2 ? 10 : k ? 4 : 0)}">${num(v, 1)}</text>`; });
    g += `<text class="tk" x="${(L + W - R) / 2}" y="${H - 5}" text-anchor="middle">${esc(o.x)}</text><text class="tk" transform="translate(12 ${(T + H - B) / 2}) rotate(-90)" text-anchor="middle">${esc(o.y)}</text></svg>`;
    plot.innerHTML = g; const svg = plot.firstChild;
    const at = e => e.target.dataset && e.target.dataset.i !== undefined ? [+e.target.dataset.i, +e.target.dataset.j] : null;
    svg.onpointermove = e => { const a = at(e); if (!a) return hideTip(); showTip(e, `<div class="th">${esc(o.x)} ${num(o.xs[a[0]], 1)} ／ ${esc(o.y)} ${num(o.ys[a[1]], 1)}</div><div><b>${num(o.z[a[1]][a[0]], 2)} ${esc(o.unit)}</b></div>`); };
    svg.onpointerleave = hideTip; svg.onclick = e => { const a = at(e); if (a && o.onpick) { hideTip(); o.onpick(o.xs[a[0]], o.ys[a[1]]); } };
  }
  return { line, hist, heat, esc, num, tableHTML, ramp, rampKey };
})();

/* 機体の立体表示（ドラッグで回転、ホイールで拡大） */
// 翼素を、取付角 th と舵角 def [rad] だけ後縁側を曲げた四角形に分ける（キャンバーは含めない）
// キャンバーの高さ（翼弦に対する比）。計算と同じ放物線。m は前縁 0、後縁 1
const camberAt = (p, m) => (p.profile === 'plate' ? 0 : 4 * p.camber / 100 * m * (1 - m));
function stripFaces(s, th, def, n = 1) { // n: 圧力の表示用に翼弦方向を n 等分する。反りがあれば細かく分けて曲面に見せる
  if (camberAt(s.p, 0.5)) n *= Math.ceil(10 / n);
  const out = [], cuts = s.hinges.map((h, i) => ({ f: h.ends.map(v => 1 - v), m: 1 - h.frac, a: def[i], h: true })); for (let i = 1; i < n; i++) cuts.push({ f: [i / n, i / n], m: i / n, a: 0 }); cuts.sort((p, q) => p.m - q.m); let a = th, A = s.A, B = s.B, f = [0, 0], m = 0, hinge = false;
  const go = (e, l) => [e[0] - l * Math.cos(a), e[1] - l * Math.sin(a) * s.n0[1], e[2] - l * Math.sin(a) * s.n0[2]];
  const up = (e, c, f) => { const h = c * camberAt(s.p, f); return h ? [e[0], e[1] + h * s.n0[1], e[2] + h * s.n0[2]] : e; };
  for (const c of [...cuts, { f: [1, 1], m: 1, a: 0 }]) { const A1 = go(A, (c.f[0] - f[0]) * s.ca), B1 = go(B, (c.f[1] - f[1]) * s.cb); if (c.m - m > 1e-6) { out.push({ p: [up(A, s.ca, f[0]), up(B, s.cb, f[1]), up(B1, s.cb, c.f[1]), up(A1, s.ca, c.f[0])], w: c.m - m, mid: (c.m + m) / 2, hinge }); hinge = false; } A = A1; B = B1; f = c.f; m = c.m; a += c.a; hinge = hinge || !!c.h; }
  return out;
}
function View3D(canvas, opt = {}) {
  let az = opt.az ?? -2.4, el = opt.el ?? 0.5, zoom = opt.zoom ?? 1, M = null, R = null, P = null, still = null;
  const ctx = canvas.getContext('2d'), css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function draw() {
    const W = canvas.clientWidth, H = canvas.clientHeight, dpr = devicePixelRatio || 1; if (!W || !M) return;
    canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const c = M.center || M.cg, ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el), sc = M.span ? Math.min(W / M.span, H / 0.33) * zoom : Math.min(W / 0.26, H / 0.2) * zoom;
    const rotate = v => R ? [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]] : v;
    const proj = p => { // 機体軸 → 地面軸（x前 y右 z上）→ 視点
      const v = rotate([p[0] - c[0], p[1] - c[1], p[2] - c[2]]), x = v[0], y = v[1], z = -v[2], a = x * ca + y * sa, b = x * sa - y * ca; // a=画面右, b=奥
      return [W / 2 + a * sc, H / 2 - (z * ce + b * se) * sc, -b * ce + z * se];
    };
    P = proj; const faces = [...M.faces, ...(M.lines || [])].map(f => { const q = f.p.map(proj); return { f, q, d: q.reduce((s, p) => s + p[2], 0) / q.length }; }).sort((a, b) => a.d - b.d);
    const cols = [css('--series-1'), css('--series-3'), css('--series-2'), css('--muted'), css('--ink')], line = css('--surface');
    for (const { f, q } of faces) {
      if (f.w) { ctx.strokeStyle = f.c; ctx.lineWidth = f.w; ctx.beginPath(); ctx.moveTo(q[0][0], q[0][1]); ctx.lineTo(q[1][0], q[1][1]); ctx.stroke(); continue; } // 流線など
      ctx.beginPath(); q.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath();
      const u = [q[1][0] - q[0][0], q[1][1] - q[0][1]], v = [q[2][0] - q[0][0], q[2][1] - q[0][1]], A = Math.abs(u[0] * v[1] - u[1] * v[0]) / (sc * sc) / (f.a || 1);
      ctx.globalAlpha = 0.5 + 0.4 * Math.min(1, A); ctx.fillStyle = f.c || cols[f.k]; if (f.c) ctx.globalAlpha = 0.95; ctx.fill(); ctx.globalAlpha = 1; ctx.strokeStyle = line; ctx.lineWidth = 0.7; ctx.stroke();
      if (f.hinge) { ctx.beginPath(); ctx.moveTo(q[0][0], q[0][1]); ctx.lineTo(q[1][0], q[1][1]); ctx.strokeStyle = css('--ink'); ctx.lineWidth = 1.5; ctx.stroke(); } // 舵の折り目
    }
    ctx.font = '12px system-ui, sans-serif';
    if (M.link) { const [a, b] = M.link.p.map(proj); ctx.strokeStyle = css('--bad'); ctx.lineWidth = 1.5; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.setLineDash([]); const x = a[0] * .7 + b[0] * .3, y = a[1] * .7 + b[1] * .3 - 8; ctx.lineWidth = 3; ctx.strokeStyle = line; ctx.strokeText(M.link.t, x, y); ctx.fillStyle = css('--ink'); ctx.fillText(M.link.t, x, y); }
    M.points.forEach((m, i) => { const p = proj(m.p); ctx.fillStyle = css('--ink'); ctx.beginPath(); ctx.arc(p[0], p[1], 4, 0, 7); ctx.fill(); if (opt.labels && m.t) { ctx.lineWidth = 3; ctx.strokeStyle = line; const y = p[1] + 28 + 20 * i; ctx.strokeText(m.t, p[0] + 10, y); ctx.fillText(m.t, p[0] + 10, y); ctx.lineWidth = 1; ctx.strokeStyle = css('--ink'); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(p[0] + 8, y - 4); ctx.stroke(); } });
    still = null;
  }
  // 描いた図の上に、動くものだけを重ねる。f(ctx, 投影)
  function frame(f) {
    if (!M || !canvas.width || !P) return; if (!still) { still = document.createElement('canvas'); still.width = canvas.width; still.height = canvas.height; still.getContext('2d').drawImage(canvas, 0, 0); }
    top = f; const dpr = devicePixelRatio || 1; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(still, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); f(ctx, P);
  }
  let top = null; const redraw = () => { draw(); if (top) frame(top); };
  let drag = null;
  canvas.onpointerdown = e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = e => { if (!drag) return; az += (e.clientX - drag[0]) * 0.01; el = Math.max(-1.57, Math.min(1.57, el + (e.clientY - drag[1]) * 0.01)); drag = [e.clientX, e.clientY]; redraw(); };
  canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };
  canvas.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.max(0.4, Math.min(5, zoom * Math.exp(-e.deltaY * 0.001))); redraw(); }, { passive: false });
  return {
    draw, view(a, e) { az = a; el = e; draw(); }, attitude(r, quiet) { R = r; if (!quiet) draw(); }, frame,
    model(veh, points, link, flow) { // flow: {lines, paint(翼素番号, 翼弦位置) → 色}
      const faces = [];
      veh.strips.forEach((s, i) => { for (const f of stripFaces(s, s.theta, s.def.map(h => h.a), flow ? s.nc : 1)) faces.push({ c: flow && flow.paint(i, f.mid), k: { wing: 0, tail: 1, fin: 2 }[s.p.role], a: s.area * f.w, p: f.p, hinge: f.hinge }); });
      const box = (k, x0, x1, w, z0, z1) => { // x: 機首からの距離, z: 上向き [mm]
        const V = (x, y, z) => [-x / 1000, y / 1000, -z / 1000], a = Math.abs(x1 - x0) * Math.abs(z1 - z0) / 1e6;
        for (const s of [-w / 2, w / 2]) faces.push({ k, a, p: [V(x0, s, z0), V(x1, s, z0), V(x1, s, z1), V(x0, s, z1)] });
        for (const z of [z0, z1]) faces.push({ k, a, p: [V(x0, -w / 2, z), V(x1, -w / 2, z), V(x1, w / 2, z), V(x0, w / 2, z)] });
      };
      const d = veh.d, c = d.clips, V = (x, y, z) => [-x / 1000, y / 1000, -z / 1000];
      for (const f of d.parts) if (f.enabled && f.type === 'body') for (const k of f.mirror ? [1, -1] : [1]) for (let i = 0; i < 10; i++) { // 前後に分割して描画順の誤りを減らす
        const at = t => [f.from[0] + (f.to[0] - f.from[0]) * t, k * (f.from[1] + (f.to[1] - f.from[1]) * t), f.from[2] + (f.to[2] - f.from[2]) * t], a = at(i / 10), b = at((i + 1) / 10), w = f.width / 2, h = f.height / 2, q = p => faces.push({ k: 3, a: f.height * Math.abs(b[0] - a[0]) / 1e6, p });
        for (const s of [-1, 1]) { q([V(a[0], a[1] + s * w, a[2] - h), V(b[0], b[1] + s * w, b[2] - h), V(b[0], b[1] + s * w, b[2] + h), V(a[0], a[1] + s * w, a[2] + h)]); q([V(a[0], a[1] - w, a[2] + s * h), V(b[0], b[1] - w, b[2] + s * h), V(b[0], b[1] + w, b[2] + s * h), V(a[0], a[1] + w, a[2] + s * h)]); }
      }
      const mb = d.parts.filter(f => f.enabled && f.role === 'body')[0] || { width: 2, height: 2 };
      if (c.small + c.large + c.jumbo > 0) box(4, c.x, c.x + c.len, mb.width + 2, c.z - mb.height / 2 - 1, c.z + mb.height / 2 + 1);
      M = { faces, lines: flow && flow.lines, center: flow && flow.center, span: flow && flow.span, cg: veh.mass.cg, points, link: link && { t: link.t, p: [link.a, link.b].map(q => [-q[0] / 1000, q[1] / 1000, -q[2] / 1000]) } }; draw();
    },
  };
}
// 飛行軌道の立体図。地面軸（x 前, y 右, h 上）[m]。機体は見やすいように拡大して描く
function Track3D(canvas) {
  let az = -2.2, el = 0.45, zoom = 1, S = null, at = 0;
  const ctx = canvas.getContext('2d'), css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  function plane(veh) { // 機体軸の面と線（重心が原点）[m]
    const g = veh.mass.cg, rel = p => [p[0] - g[0], p[1] - g[1], p[2] - g[2]], faces = [], lines = [];
    for (const s of veh.strips) for (const f of stripFaces(s, s.theta, s.def.map(h => h.a), 1)) faces.push({ k: { wing: 0, tail: 1, fin: 2 }[s.p.role] ?? 0, p: f.p.map(rel) });
    for (const f of veh.d.parts) if (f.enabled && f.type === 'body') for (const k of f.mirror ? [1, -1] : [1]) lines.push([f.from, f.to].map(q => rel([-q[0] / 1000, k * q[1] / 1000, -q[2] / 1000])));
    return { faces, lines };
  }
  function draw() {
    const W = canvas.clientWidth, H = canvas.clientHeight, dpr = devicePixelRatio || 1; if (!W || !S) return;
    canvas.width = W * dpr; canvas.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const { box, tracks } = S, c = [(box[0] + box[1]) / 2, (box[2] + box[3]) / 2, box[5] / 2], ca = Math.cos(az), sa = Math.sin(az), ce = Math.cos(el), se = Math.sin(el);
    const size = Math.max(box[1] - box[0], box[3] - box[2], box[5], 1), sc = Math.min(W, H * 1.6) / size / 1.25 * zoom;
    const P = p => { const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2], a = x * ca + y * sa, b = x * sa - y * ca; return [W / 2 + a * sc, H / 2 - (z * ce + b * se) * sc, -b * ce + z * se]; };
    const seg = (a, b, col, w, dash) => { const p = P(a), q = P(b); ctx.strokeStyle = col; ctx.lineWidth = w; ctx.setLineDash(dash || []); ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); ctx.setLineDash([]); };
    const text = (p, t, col, dy = -8) => { const q = P(p); ctx.font = '12px system-ui, sans-serif'; ctx.lineWidth = 3; ctx.strokeStyle = css('--surface'); ctx.strokeText(t, q[0] + 6, q[1] + dy); ctx.fillStyle = col; ctx.fillText(t, q[0] + 6, q[1] + dy); };
    // 地面の方眼（1 m 間隔）
    const gx0 = Math.floor(box[0]) - 1, gx1 = Math.ceil(box[1]) + 1, gy = Math.max(1, Math.ceil(Math.max(-box[2], box[3]))) + 1, grid = css('--grid'), axis = css('--axis'), muted = css('--muted'), ink = css('--ink');
    for (let x = gx0; x <= gx1; x++) seg([x, -gy, 0], [x, gy, 0], x === 0 ? axis : grid, 1);
    for (let y = -gy; y <= gy; y++) seg([gx0, y, 0], [gx1, y, 0], y === 0 ? axis : grid, 1);
    for (let x = Math.max(0, gx0); x <= gx1; x++) text([x, -gy, 0], `${x} m`, muted, 14);
    tracks.slice().reverse().forEach(({ T, color, name }, n) => { // 比較の案を先に、現在の案を最後に描く
      const col = css(`--series-${color + 1}`), pts = T.map(p => [p.x, p.y, p.h]), main = n === tracks.length - 1;
      ctx.globalAlpha = 0.5; for (let i = 1; i < pts.length; i++) seg([pts[i - 1][0], pts[i - 1][1], 0], [pts[i][0], pts[i][1], 0], col, 1.5, [4, 4]); ctx.globalAlpha = 1; // 地面への影
      if (main) { let next = 0; ctx.globalAlpha = 0.35; for (const p of T) if (p.t >= next) { seg([p.x, p.y, p.h], [p.x, p.y, 0], col, 1); next += 0.5; } ctx.globalAlpha = 1; } // 0.5 秒ごとの縦線
      if (main && S.heat) { const { lo, hi } = S.heat; ctx.lineWidth = 3.5; ctx.lineCap = 'round'; for (let i = 1; i < pts.length; i++) { const a = P(pts[i - 1]), b = P(pts[i]); ctx.strokeStyle = Charts.ramp(((T[i - 1].V + T[i].V) / 2 - lo) / (hi - lo || 1)); ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); } ctx.lineCap = 'butt'; }
      else { ctx.strokeStyle = col; ctx.lineWidth = main ? 2.5 : 1.8; ctx.beginPath(); pts.forEach((p, i) => { const q = P(p); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.stroke(); }
      const L = T[T.length - 1], q = P([L.x, L.y, 0]); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(q[0], q[1], 4, 0, 7); ctx.fill(); text([L.x, L.y, 0], `${name} ${L.x.toFixed(2)} m`, col, main ? -8 : 10);
    });
    const T = tracks[0].T, p = T[Math.min(at, T.length - 1)], R = p.R, k = S.k, ground = q => [p.x + k * (R[0] * q[0] + R[1] * q[1] + R[2] * q[2]), p.y + k * (R[3] * q[0] + R[4] * q[1] + R[5] * q[2]), p.h - k * (R[6] * q[0] + R[7] * q[1] + R[8] * q[2])];
    seg([T[0].x, T[0].y, 0], [T[0].x, T[0].y, T[0].h], muted, 1.5, [2, 3]); text([T[0].x, T[0].y, T[0].h], `投下 ${T[0].h.toFixed(2)} m`, muted);
    const cols = [css('--series-1'), css('--series-3'), css('--series-2')], faces = S.plane.faces.map(f => { const q = f.p.map(ground).map(P); return { f, q, d: q.reduce((s, v) => s + v[2], 0) / q.length }; }).sort((a, b) => a.d - b.d);
    for (const l of S.plane.lines) seg(ground(l[0]), ground(l[1]), muted, 3);
    for (const { f, q } of faces) { ctx.beginPath(); q.forEach((v, i) => i ? ctx.lineTo(v[0], v[1]) : ctx.moveTo(v[0], v[1])); ctx.closePath(); ctx.fillStyle = ctx.strokeStyle = cols[f.k]; ctx.lineWidth = 0.6; ctx.fill(); ctx.stroke(); }
    ctx.fillStyle = ink; const g = P([p.x, p.y, p.h]); ctx.beginPath(); ctx.arc(g[0], g[1], 2.5, 0, 7); ctx.fill();
  }
  let drag = null;
  canvas.onpointerdown = e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); };
  canvas.onpointermove = e => { if (!drag) return; az += (e.clientX - drag[0]) * 0.01; el = Math.max(-0.2, Math.min(1.57, el + (e.clientY - drag[1]) * 0.01)); drag = [e.clientX, e.clientY]; draw(); };
  canvas.onpointerup = canvas.onpointercancel = () => { drag = null; };
  canvas.addEventListener('wheel', e => { e.preventDefault(); zoom = Math.max(0.4, Math.min(8, zoom * Math.exp(-e.deltaY * 0.001))); draw(); }, { passive: false });
  return {
    // tracks: [{T: 軌跡, color, name}]（先頭が現在の案）、k: 機体の拡大率、heat: {lo, hi} があれば現在の案を速度で色分けする
    set(veh, tracks, k, heat) { const all = tracks.flatMap(t => t.T); S = { tracks, k, heat, plane: plane(veh), box: [Math.min(0, ...all.map(p => p.x)), Math.max(...all.map(p => p.x)), Math.min(...all.map(p => p.y)), Math.max(...all.map(p => p.y)), 0, Math.max(...all.map(p => p.h))] }; draw(); },
    mark(i) { at = i; draw(); }, view(a, e) { az = a; el = e; zoom = 1; draw(); }, draw,
  };
}
