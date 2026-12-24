/* 形状の編集。機体を xy・xz・yz の3面で見て、選んだ部品の点だけを動かす。点を打ち、輪郭（面）・折り線・舵を編集する
 * ctx: {E, S, esc, num, fieldHTML, design(), changed(最終か)} */
function ShapeEditor(ctx) {
  'use strict';
  const { E, S, esc, num } = ctx, $ = id => document.getElementById(id), box = $('shape');
  let sel = null, ps = new Set(), drag = null, view = null, mode = 'top'; // ps: 選択中の点の名前（棒とクリップは from, to）
  const CLIP = '@clips', view3 = () => VIEWS[mode]; // クリップは部品の一覧に並べる
  const cur = () => (sel === CLIP ? CLIP : E.part(ctx.design(), sel) || (sel = ctx.design().parts[0].id, ps.clear(), ctx.design().parts[0]));
  const snap = v => { const s = +$('snap').value; return +(Math.round(v / s) * s).toFixed(3); };
  const freeName = (p, n = 1) => { const out = []; for (let i = 0; out.length < n; i++) { const k = String.fromCharCode(65 + i % 26) + (i < 26 ? '' : Math.floor(i / 26)); if (!Object.hasOwn(p.points, k)) out.push(k); } return out; };
  const say = m => { $('shapeStat').textContent = m || ''; };

  // ---------------------------------------------------------------- 図。面は 横=外向き・縦=後ろ向き、棒は側面（横=後ろ向き・縦=上向き）
  function fit(X, Y) {
    const W = Math.max(300, box.clientWidth), x0 = Math.min(...X) - 12, x1 = Math.max(...X) + 12, y0 = Math.min(...Y) - 12, y1 = Math.max(...Y) + 12, k = Math.min(W / (x1 - x0), 440 / (y1 - y0)), H = Math.max(220, (y1 - y0) * k);
    return { W, H, k, x: v => (v - (x0 + x1) / 2) * k + W / 2, y: v => (v - (y0 + y1) / 2) * k + H / 2, ix: q => (q - W / 2) / k + (x0 + x1) / 2, iy: q => (q - H / 2) / k + (y0 + y1) / 2 };
  }
  function grid(v, lx, ly) {
    const g = [], step = v.k * 10 < 14 ? 50 : 10, lab = v.k * 10 < 42 ? 50 : 10, a = Math.ceil(v.ix(0) / step) * step, c = Math.ceil(v.iy(0) / step) * step;
    for (let x = a; v.x(x) < v.W; x += step) { g.push(`<line x1="${v.x(x)}" x2="${v.x(x)}" y1="0" y2="${v.H}" class="${x ? 'grid' : 'axis'}"/>`); if (x % lab === 0) g.push(`<text x="${v.x(x) + 3}" y="${v.H - 4}" class="tk">${x}</text>`); }
    for (let y = c; v.y(y) < v.H; y += step) { g.push(`<line y1="${v.y(y)}" y2="${v.y(y)}" x1="0" x2="${v.W}" class="${y ? 'grid' : 'axis'}"/>`); if (y % lab === 0) g.push(`<text x="3" y="${v.y(y) - 3}" class="tk">${ly(y)}</text>`); }
    g.push(`<text x="${v.W - 6}" y="14" text-anchor="end" class="tk">${lx}</text>`); return g;
  }
  const plus = (i, x, y) => `<g data-edge="${i}" class="add"><title>ここに点を追加</title><circle cx="${x}" cy="${y}" r="12" fill="transparent"/><circle cx="${x}" cy="${y}" r="5"/><path d="M${x - 2.5},${y}h5M${x},${y - 2.5}v5"/></g>`;
  const handle = (b, x, y, free) => { const n = b.K.map(k => ({ from: '前端', to: '後端' }[k] || k)).join('・'), on = b.K.every(k => ps.has(k)); return `<g data-pt="${b.K[0]}" tabindex="0" role="button" aria-pressed="${on}" aria-label="点 ${esc(n)}" class="pt${on ? ' on' : ''}${free ? ' free' : ''}"><circle cx="${x}" cy="${y}" r="14" fill="transparent"/><circle cx="${x}" cy="${y}" r="6" class="dot"/><text x="${x + 9}" y="${y - 8}" class="hl">${esc(n)}</text></g>`; };
  // ---------------------------------------------------------------- 3方向から見た図。h,v は画面の横・縦が x,y,z のどれか、s は縦の向き
  const VIEWS = { top: { h: 1, v: 0, s: 1, t: '右 →　後ろ ↓　mm（上から）' }, side: { h: 0, v: 2, s: -1, t: '後ろ →　上 ↑　mm（左から）' }, back: { h: 1, v: 2, s: -1, t: '右 →　上 ↑　mm（後ろから）' } };
  const hasClip = d => d.clips.small + d.clips.large + d.clips.jumbo > 0;
  function pieces(p, d) { // 部品を左右ごとの四角形と輪郭線にする。座標は [x, y, z] mm
    if (p === CLIP) { const b = E.mainBody(d) || { width: 2, height: 2 }, c = d.clips, X = [c.x, c.x + c.len], w = b.width / 2 + 1, h = b.height / 2 + 1; return [{ side: 1, F: boxFaces([X[0], 0, c.z], [X[1], 0, c.z], w, h), L: [] }]; }
    if (!E.isS(p)) return (p.mirror ? [1, -1] : [1]).map(s => ({ side: s, F: boxFaces([p.from[0], s * p.from[1], p.from[2]], [p.to[0], s * p.to[1], p.to[2]], p.width / 2, p.height / 2), L: [] }));
    const tip = Math.max(...E.vRange(p).map(Math.abs)), G = {}, mm = q => [-q[0] * 1000, q[1] * 1000, -q[2] * 1000];
    for (const s of E.buildStrips({ ...d, parts: [{ ...p, enabled: true }] }, 'fast')) {
      const f = stripFaces(s, (p.place.incidence + p.twist * Math.abs(s.v) / tip) * E.D2R, s.hinges.map(h => (s.part === -1 && h.l.mode === 'opposite' ? -h.l.angle : h.l.angle) * E.D2R)).map(o => ({ ...o, p: o.p.map(mm) })); (G[s.part < 0 ? -1 : 1] ||= []).push(f);
    }
    return Object.entries(G).map(([side, A]) => { const L = [], l = A.length - 1, [a, b] = side < 0 ? [1, 0] : [0, 1], end = (f, i) => { for (const q of f) L.push([q.p[i], q.p[3 - i]]); }; for (const f of A) { L.push([f[0].p[0], f[0].p[1]], [f.at(-1).p[3], f.at(-1).p[2]]); for (const q of f) if (q.hinge) L.push([q.p[0], q.p[1], 1]); } end(A[0], a); end(A[l], b); return { side: +side, F: A.flat().map(q => q.p), L }; });
  }
  function boxFaces(a, b, w, h) { const c = (q, i, j) => [q[0], q[1] + i * w, q[2] + j * h], o = []; for (const s of [-1, 1]) o.push([c(a, s, -1), c(b, s, -1), c(b, s, 1), c(a, s, 1)], [c(a, -1, s), c(b, -1, s), c(b, 1, s), c(a, 1, s)]); for (const q of [a, b]) o.push([c(q, -1, -1), c(q, 1, -1), c(q, 1, 1), c(q, -1, 1)]); return o; }
  // 面の点 [u, w] の機体での位置。翼素と同じく、前縁まわりの取付角・ねじり・舵角で曲げる
  function locate(p, [u, w]) {
    const g = E.frame(p)(w), tip = Math.max(...E.vRange(p).map(Math.abs)); let e = u, cam = 0; try { const [l, t] = E.chordAt(p, w); e = Math.min(u, l); if (t > l) cam = (t - l) * camberAt(p, Math.max(0, Math.min(1, (u - l) / (t - l)))); } catch { /* 編集途中の輪郭 */ }
    let a = p.place.incidence + p.twist * Math.abs(w) / tip, X = e, off = 0, hinge = null;
    const H = p.lines.filter(l => l.type === 'hinge').map(l => { const [A, B] = [p.points[l.from], p.points[l.to]].sort((i, j) => i[1] - j[1]); return { l, A, B, x: A[0] + (B[0] - A[0]) * (w - A[1]) / (B[1] - A[1] || 1) }; }).filter(h => w > h.A[1] - 1e-6 && w < h.B[1] + 1e-6 && h.x > e && h.x < u - 1e-6).sort((i, j) => i.x - j.x);
    for (const h of [...H, { x: u }]) { X += (h.x - e) * Math.cos(a * E.D2R); off += (h.x - e) * Math.sin(a * E.D2R); e = h.l ? h.x : e; if (h.l) { a += h.l.angle; hinge = h.l; } }
    off -= cam; const r = g.roll * E.D2R; return { at: [p.place.x + X, p.place.y + g.y + off * Math.sin(r), p.place.z + g.z - off * Math.cos(r)], roll: r, a, arm: u - e, hinge };
  }
  const spanSeen = (p, w) => { const r = E.frame(p)(w).roll * E.D2R; return mode === 'top' ? Math.cos(r) : Math.sin(r); }; // この向きから翼幅方向がどれだけ見えるか
  const keys = p => (p !== CLIP && E.isS(p) ? Object.keys(p.points) : ['from', 'to']);
  const at3 = (p, k) => { const c = ctx.design().clips; return p === CLIP ? [c.x + (k === 'to' ? c.len : 0), 0, c.z] : E.isS(p) ? locate(p, p.points[k]).at : p[k]; };
  function bundles(p) { // 重なって見える点は1つにまとめ、一緒に動かす
    const V = view3(), out = [], surf = p !== CLIP && E.isS(p); for (const k of keys(p)) { const a = at3(p, k), b = out.find(b => (mode === 'back' && surf ? Math.abs(p.points[b.K[0]][1] - p.points[k][1]) < 0.05 : Math.hypot(b.at[V.h] - a[V.h], b.at[V.v] - a[V.v]) < 1.5)); if (b) b.K.push(k); else out.push({ K: [k], at: a }); } return out;
  }
  const clamp = (v, m) => Math.max(-m, Math.min(m, v)), near = (v, s) => Math.round(v / s) * s;
  // 輪郭の点が前後に2つ以上そろう位置。ここは折り線にできる。from=前縁側, to=後縁側
  const station = (p, v) => { const K = p.outline.filter(k => Math.abs(p.points[k][1] - v) < 0.05).sort((a, b) => p.points[a][0] - p.points[b][0]); return K.length > 1 && p.points[K[K.length - 1]][0] - p.points[K[0]][0] > 3 ? { v: p.points[K[0]][1], from: K[0], to: K[K.length - 1] } : null; };
  // 点の束 K を、元の部品 o から機体座標で t [x,y,z] mm だけ動かす。翼幅方向が見えない向きでは、面を回す（取付角・舵角・傾き）
  function moveBundle(o, K, t, st, key) {
    const p = cur(), c = E.clone(o), [u, w] = o.points[K[0]], L = locate(o, [u, w]); p.place = c.place; p.points = c.points; p.lines = c.lines; let du = 0, dw = 0, info = '';
    if (mode === 'back') {
      const sg = w < 0 ? -1 : 1, F = p.lines.filter(l => l.type === 'fold').map(l => ({ l, v: p.points[l.from][1] })).filter(f => !K.includes(f.l.from) && sg * f.v >= 0 && sg * f.v < sg * w - 1e-6).sort((i, j) => sg * (j.v - i.v))[0],
        N = p.outline.filter(k => !K.includes(k) && sg * p.points[k][1] > (F ? sg * F.v : 0) + 1 && sg * p.points[k][1] <= sg * w - 3).map(k => station(p, p.points[k][1])).filter(n => n && !K.includes(n.from) && !K.includes(n.to)).sort((i, j) => sg * (j.v - i.v))[0], // 内側の動かさない点。ここで折れば、その点も上反角も変わらない
        pv = N ? N.v : F ? F.v : 0, arm = w - pv, al = t[1] * Math.cos(L.roll) + t[2] * Math.sin(L.roll), no = -t[1] * Math.sin(L.roll) + t[2] * Math.cos(L.roll);
      if (key ? Math.abs(no) > Math.abs(al) : Math.abs(no) > 2) st.turn = true;
      if (st.turn && !N && Math.abs(arm) < 5) { const i = Math.abs(Math.cos(L.roll)) >= 0.7 ? 2 : 1; dw = snap(i === 2 ? t[1] * Math.cos(L.roll) : t[2] * Math.sin(L.roll)); info = lift(i, t[i], key); } // 付け根は、面全体を平行に動かす
      else if (st.turn) { const q = near(Math.atan2(sg * no, sg * (arm + al)) / E.D2R, 0.5); dw = snap(sg * Math.hypot(arm + al, no) - arm); if (N) { if (q && p.lines.length < 12) { p.lines.push({ type: 'fold', from: N.from, to: N.to, angle: +(sg * q).toFixed(2), mode: 'same' }); info = `${N.from}–${N.to} に折り線を付けました。折り角 ${+(sg * q).toFixed(2)}°`; } else dw = 0; } else if (F) { F.l.angle = +(F.l.angle + sg * q).toFixed(2); info = `折り角 ${F.l.angle}°`; } else { p.place.roll = +(p.place.roll + q).toFixed(2); info = `傾き ${p.place.roll}°`; } } else dw = snap(al);
    } else {
      const i = mode === 'top' ? 1 : 2, cs = spanSeen(o, w), cn = mode === 'top' ? Math.sin(L.roll) : -Math.cos(L.roll); du = snap(t[0]);
      if (Math.abs(cs) >= 0.5) dw = snap(t[i] / cs);
      else if (L.arm > 3) {
        if (Math.abs(t[i]) > (key ? 0 : 1.2)) st.turn = true;
        if (st.turn) { const q = Math.asin(clamp(Math.sin(L.a * E.D2R) + t[i] / (L.arm * cn), 0.7)) / E.D2R - L.a; if (L.hinge) { const l = p.lines[o.lines.indexOf(L.hinge)]; l.angle = clamp(near(l.angle + q, 0.5), 45); info = `舵の角度 ${l.angle}°`; } else { p.place.incidence = clamp(near(p.place.incidence + q, 0.25), 45); info = `取付角 ${p.place.incidence}°`; } }
      } else { if (Math.abs(t[i]) > (key ? 0 : 1.2)) st.turn = true; if (st.turn) info = lift(i, t[i], key); } // 前縁も同じ
    }
    if (du || dw) for (const k of K) { const q = o.points[k]; movePoint(k, +(q[1] + dw).toFixed(3), +(q[0] + du).toFixed(3)); }
    const q = p.points[K[0]]; say(`点 ${K.join('・')}：後ろ向き ${+q[0].toFixed(2)}　外向き ${+q[1].toFixed(2)} mm${info ? '　' + info : ''}`);
  }
  const AXIS = ['前後', '左右', '上下'];
  const lift = (i, v, key) => { const o = origin(sel); o[i] += snap(v); shift(sel, o, i === 1 && !key); return `取付位置 ${AXIS[i]} ${+origin(sel)[i].toFixed(2)} mm`; };
  const snapshot = () => E.clone({ parts: ctx.design().parts, clips: ctx.design().clips }), restore = o => { const d = ctx.design(), c = E.clone(o); d.parts.forEach((p, i) => Object.assign(p, c.parts[i])); Object.assign(d.clips, c.clips); };
  // 選択中の点 K を、o の状態から t [x,y,z] mm 動かす。ref はつかんだ点。全部の点を選んでいれば部品ごと動く
  function moveSel(o, K, ref, t, st, key) {
    restore(o); const d = ctx.design(), p = cur(), r = v => +v.toFixed(3);
    if (keys(p).every(k => K.includes(k))) { const b = origin(sel), V = view3(); shift(sel, b.map((v, i) => v + snap(t[i])), V.h === 1 && !key); return tell(sel); }
    if (p === CLIP) { const c = d.clips, e = c.x + c.len, dx = snap(t[0]); if (K[0] === 'to') c.len = r(Math.max(1, c.len + dx)); else { c.x = r(Math.min(c.x + dx, e - 1)); c.len = r(e - c.x); } c.z = r(c.z + snap(t[2])); return tell(sel); }
    if (!E.isS(p)) { for (const k of K) p[k] = p[k].map((v, i) => { const q = r(v + snap(t[i])); return i === 1 && p.mirror ? Math.max(0, q) : q; }); const q = p[K[0]]; return say(`${K[0] === 'from' ? '前端' : '後端'}：前後 ${q[0]}　左右 ${q[1]}　上下 ${q[2]} mm`); }
    moveBundle(E.part(o, p.id), [...ref, ...K.filter(k => !ref.includes(k))], t, st, key);
  }
  function drawView() { // 選んだ部品だけ編集できる。ほかの部品は位置の目安として薄く描く
    const d = ctx.design(), p = cur(), V = view3(), all = []; for (const q of [...d.parts.filter(q => q.enabled || q === p), ...(hasClip(d) || p === CLIP ? [CLIP] : [])]) try { all.push({ q, G: pieces(q, d) }); } catch (e) { if (q === p) say(e.message); }
    all.sort((a, b) => (a.q === p) - (b.q === p)); const B = bundles(p), pts = [...all.filter(o => o.q === p || $('wholeView').checked).flatMap(o => o.G.flatMap(g => g.F.flat())), ...B.map(b => b.at)];
    const v = drag ? view : (view = fit(pts.map(a => a[V.h]), pts.map(a => V.s * a[V.v]))), g = grid(v, V.t, y => V.s * y || 0), xy = a => v.x(a[V.h]).toFixed(1) + ',' + v.y(V.s * a[V.v]).toFixed(1), X = a => v.x(a[V.h]), Y = a => v.y(V.s * a[V.v]);
    for (const { q, G } of all) for (const { F, L } of G) {
      const E1 = L.length ? L.filter(l => !l[2]).map(l => `M${xy(l[0])}L${xy(l[1])}`).join('') : F.map(f => 'M' + f.map(xy).join('L') + 'Z').join(''), E2 = L.filter(l => l[2]).map(l => `M${xy(l[0])}L${xy(l[1])}`).join('');
      g.push(`<g class="pl ${q === CLIP ? 'clip' : q.role}${q === p ? ' on' : ''}"><g class="fill">${F.map(f => `<path d="M${f.map(xy).join('L')}Z"/>`).join('')}</g><path class="edge" d="${E1}"/>${E2 ? `<path class="ln-hinge" d="${E2}"/>` : ''}</g>`);
    }
    const surf = p !== CLIP && E.isS(p);
    if (surf) for (const l of p.lines) if (l.type === 'fold') { const a = at3(p, l.from), b = at3(p, l.to); g.push(`<line x1="${X(a)}" y1="${Y(a)}" x2="${X(b)}" y2="${Y(b)}" class="ln-fold"/>`); }
    if (surf && mode !== 'back') p.outline.forEach((k, i) => { const a = p.points[k], b = p.points[p.outline[(i + 1) % p.outline.length]], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; if (Math.abs(spanSeen(p, m[1])) >= 0.5 && Math.hypot(a[0] - b[0], a[1] - b[1]) * v.k > 44) { const q = locate(p, m).at; g.push(plus(i, X(q), Y(q))); } });
    for (const b of B) g.push(handle(b, X(b.at), Y(b.at), surf && !b.K.some(k => p.outline.includes(k))));
    if (drag && drag.box) { const [a, b, c, e] = drag.box; g.push(`<rect class="marq" x="${v.x(Math.min(a, c))}" y="${v.y(Math.min(b, e))}" width="${Math.abs(a - c) * v.k}" height="${Math.abs(b - e) * v.k}"/>`); }
    return g;
  }
  function hint() {
    const p = cur(); if (p === CLIP || !E.isS(p)) return '前端と後端の点を動かします。両方の点を選ぶと全体が動きます。'; const r = Math.abs(Math.cos(p.place.roll * E.D2R)), flat = r >= 0.5;
    if (mode === 'back') return '外側の点は、横に動かすと幅が変わります。上下に動かすと、内側で前後に点がそろった所（B・C など）から先だけが折れ、そろった所がなければ全体の傾き（上反角）が変わります。上反角を変えるには、折る所の点を動かします。付け根の点は取付位置が変わります。';
    return (mode === 'top' ? flat : Math.sqrt(1 - r * r) >= 0.5) ? '点を動かすと輪郭が変わります。辺の「＋」で点を追加、Delete キーで削除します。' : `この面では部品が線に見えます。輪郭は ${flat ? 'xy' : 'xz'} で編集します。ここでは後縁の点で取付角（舵があれば舵の角度）、前縁の点で取付位置が変わります。`;
  }
  const origin = id => { const d = ctx.design(); if (id === CLIP) return [d.clips.x, 0, d.clips.z]; const p = E.part(d, id); return E.isS(p) ? [p.place.x, p.place.y, p.place.z] : p.from.slice(); };
  function shift(id, t, stick) { // 部品の基準点を t [x, y, z] へ。左右は中心に吸い付かせる
    const d = ctx.design(), o = origin(id), r = v => +v.toFixed(3); if (id === CLIP) { d.clips.x = r(t[0]); d.clips.z = r(t[2]); return; }
    const p = E.part(d, id); let y = t[1]; if (p.mirror) y = Math.max(0, y); if (stick && Math.abs(y) < 3) y = 0;
    E.movePart(d, id, t[0] - o[0], t[2] - o[2]); if (E.isS(p)) p.place.y = r(y); else { p.to[1] = r(p.to[1] + y - p.from[1]); p.from[1] = r(y); }
    for (const q of d.parts) if (E.isS(q)) { q.place.x = r(q.place.x); q.place.z = r(q.place.z); } else for (const e of [q.from, q.to]) { e[0] = r(e[0]); e[2] = r(e[2]); }
  }
  const tell = id => { const o = origin(id), n = v => +v.toFixed(2); say(`${id === CLIP ? 'クリップ' : E.part(ctx.design(), id).name}：前後 ${n(o[0])}　左右 ${n(o[1])}　上下 ${n(o[2])} mm`); };
  $('viewSel').onclick = e => { const b = e.target.closest('[data-view]'); if (!b) return; mode = b.dataset.view; ps.clear(); say(); for (const q of $('viewSel').children) q.setAttribute('aria-pressed', q === b); render(); };
  $('wholeView').onchange = () => draw();
  $('allPts').onclick = () => { ps = new Set(keys(cur())); say('すべての点を選びました。どれかの点を動かすと、形を保ったまま全体が動きます。'); draw(); table(); };

  const focusPt = k => { const f = k && box.querySelector(`[data-pt="${k}"]`); if (f) f.focus({ preventScroll: true }); };
  function draw() {
    const p = cur(), g = drawView(), k = box.contains(document.activeElement) && document.activeElement.dataset.pt;
    box.innerHTML = `<svg width="${view.W}" height="${view.H}" viewBox="0 0 ${view.W} ${view.H}" role="group" aria-label="${esc(p === CLIP ? 'クリップ' : p.name)}の形">${g.join('')}</svg>`; focusPt(k);
  }

  // ---------------------------------------------------------------- 表
  const KIND = { wing: '主翼', tail: '尾翼', fin: '垂直翼', body: '胴体', mount: '台' };
  function render() {
    const d = ctx.design(), p = cur(); { const K = keys(p); ps = new Set([...ps].filter(k => K.includes(k))); } // 「元に戻す」で消えた点は選択から外す
    const clip = p === CLIP, s = !clip && E.isS(p), n = Object.entries(E.CLIPS).filter(([c]) => d.clips[c]).map(([c, o]) => o.label + d.clips[c]).join('・');
    $('plist').innerHTML = d.parts.map(q => `<button data-sel="${q.id}" aria-pressed="${q.id === sel}" class="${q.enabled ? '' : 'off'}">${esc(q.name)}<small>${KIND[q.role]}${q.enabled ? '' : '・なし'}</small></button>`).join('') + `<button data-sel="${CLIP}" aria-pressed="${clip}" class="${n ? '' : 'off'}">クリップ<small>${n || 'なし'}</small></button>`;
    $('dupPart').disabled = clip; $('pfields').innerHTML = clip ? clipFields().map(f => ctx.fieldHTML(f, E.path(f.p, d), 'pf')).join('') : `<div class="f"><label for="pf-name">部品の名前</label><input type="text" id="pf-name" maxlength="20" value="${esc(p.name)}" style="grid-column:2/4;width:100%"></div><div class="f check"><input type="checkbox" id="pf-on" ${p.enabled ? 'checked' : ''}><label for="pf-on">この部品を使う</label></div>` + S.partFields(p, d).filter(f => !f.when || f.when(d)).map(f => ctx.fieldHTML(f, E.path(f.p, p), 'pf')).join('');
    $('addFold').hidden = $('addHinge').hidden = !s; $('shapeHint').textContent = hint(); draw(); table();
  }
  const clipFields = () => S.GROUPS.find(g => g[2].some(f => f.p === 'clips.small'))[2].filter(f => !f.when || f.when(ctx.design()));
  function table() {
    const p = cur(); if (p === CLIP) { const c = ctx.design().clips; $('ptable').innerHTML = `<p class="note">前端と後端の点を動かすと、取り付ける範囲が変わります。クリップは重さと位置だけを計算に使い、空気抵抗は含みません。</p><table class="sec"><tbody><tr><td>合計の質量</td><td>${num(E.clipMass(ctx.design()), 2)} g</td></tr><tr><td>範囲（機首から）</td><td>${num(c.x, 1)}～${num(c.x + c.len, 1)} mm</td></tr></tbody></table>`; return; } if (!E.isS(p)) { $('ptable').innerHTML = '<p class="note">両端の点を動かすと、長さと傾きが変わります。太さは「部品の設定」で入力します。</p>'; return; }
    const cell = (k, i) => `<td><input type="number" step="1" data-c="${k}.${i}" aria-label="点${k} ${i ? '外向き' : '後ろ向き'}" value="${+p.points[k][i].toFixed(2)}"></td>`, used = k => p.lines.filter(l => l.from === k || l.to === k), free = Object.keys(p.points).filter(k => !p.outline.includes(k));
    $('ptable').innerHTML = `<table class="sec"><thead><tr><th>点</th><th>後ろ向き mm</th><th>外向き mm</th><th></th><th></th></tr></thead><tbody>${[...p.outline, ...free].map(k => `<tr class="${ps.has(k) ? 'on' : ''}"><td><b>${k}</b></td>${cell(k, 0)}${cell(k, 1)}<td class="note">${p.outline.includes(k) ? '輪郭' : used(k).length ? '線' : '未使用'}</td><td><button class="mini" data-delpt="${k}" aria-label="点${k}を削除">×</button></td></tr>`).join('')}</tbody></table>` +
      (p.lines.length ? `<table class="sec" style="margin-top:14px"><thead><tr><th>線</th><th>角度 °</th><th>左右の動き</th><th></th></tr></thead><tbody>${p.lines.map((l, i) => `<tr><td>${l.type === 'fold' ? '折り' : '舵'} ${l.from}–${l.to}</td><td><input type="number" step="1" data-la="${i}" aria-label="${l.from}–${l.to}の角度" value="${l.angle}"></td><td>${l.type === 'hinge' && p.mirror ? `<select data-lm="${i}" aria-label="左右の動き"><option value="same" ${l.mode === 'same' ? 'selected' : ''}>同じ（エレベーター）</option><option value="opposite" ${l.mode === 'opposite' ? 'selected' : ''}>逆（エルロン）</option></select>` : '—'}</td><td><button class="mini" data-dell="${i}" aria-label="線を削除">×</button></td></tr>`).join('')}</tbody></table><p class="note" style="margin-top:6px">折りは外側を上げる向きが正。舵は後縁下げが正で、エレベーターを上げるときは負の値にします。</p>` : '');
  }
  function movePoint(k, x, y) { // x=外向き, y=後ろ向き
    const p = cur();
    if (p.mirror) x = Math.max(0, x); p.points[k] = [y, x];
    for (const l of p.lines) if (l.type === 'fold' && (l.from === k || l.to === k)) p.points[l.from === k ? l.to : l.from][1] = x; // 折り線は前後にまっすぐ保つ
  }
  const done = () => { render(); ctx.changed(true); };

  // ---------------------------------------------------------------- 操作
  const pos = e => { const r = box.querySelector('svg').getBoundingClientRect(); return [view.ix((e.clientX - r.left) * view.W / r.width), view.iy((e.clientY - r.top) * view.H / r.height)]; };
  const delta = (a, b) => { const V = view3(), t = [0, 0, 0]; t[V.h] = a; t[V.v] = V.s * b; return t; };
  box.onpointerdown = e => {
    if (e.button) return; e.preventDefault(); const h = e.target.closest('[data-pt]'), a = e.target.closest('[data-edge]'), p = cur(), mod = e.shiftKey || e.ctrlKey, P = pos(e); let K;
    if (a) { const i = +a.dataset.edge, A = p.points[p.outline[i]], B = p.points[p.outline[(i + 1) % p.outline.length]], [k] = freeName(p); if (Object.keys(p.points).length >= 40) return say('点は40個までです。'); p.points[k] = [snap((A[0] + B[0]) / 2), snap((A[1] + B[1]) / 2)]; p.outline.splice(i + 1, 0, k); K = [k]; ps = new Set(K); }
    else if (h) { K = bundles(p).find(b => b.K[0] === h.dataset.pt).K; const on = K.every(k => ps.has(k)); if (mod) { for (const k of K) on ? ps.delete(k) : ps.add(k); if (on) { draw(); table(); return; } } else if (!on) ps = new Set(K); }
    else { drag = { box: [...P, ...P], base: mod ? [...ps] : [] }; box.setPointerCapture(e.pointerId); return; }
    drag = { K: [...ps], ref: K, o: snapshot(), P, st: {}, moved: !!a, one: !mod }; box.setPointerCapture(e.pointerId); draw(); table(); focusPt(K[0]);
  };
  box.onpointermove = e => {
    if (!drag) return; const q = pos(e);
    if (drag.box) { drag.box[2] = q[0]; drag.box[3] = q[1]; const V = view3(), [a, b, c, f] = drag.box; ps = new Set(drag.base); for (const b1 of bundles(cur())) { const x = b1.at[V.h], y = V.s * b1.at[V.v]; if (x >= Math.min(a, c) && x <= Math.max(a, c) && y >= Math.min(b, f) && y <= Math.max(b, f)) for (const k of b1.K) ps.add(k); } return draw(); }
    const J = () => JSON.stringify(snapshot()), was = J(); moveSel(drag.o, drag.K, drag.ref, delta(q[0] - drag.P[0], q[1] - drag.P[1]), drag.st); if (J() !== was) { drag.moved = true; draw(); table(); ctx.changed(false); }
  };
  box.onpointerup = box.onpointercancel = () => { if (!drag) return; const g = drag; drag = null; if (g.moved) return done(); if (g.box) { if (g.box[0] === g.box[2] && g.box[1] === g.box[3]) ps = new Set(g.base); } else if (g.one) ps = new Set(g.ref); draw(); table(); };
  box.onkeydown = e => {
    const h = e.target.closest('[data-pt]'), m = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key], p = cur(); if (!h) return; if ((e.ctrlKey || e.metaKey) && e.key === 'a') { e.preventDefault(); return $('allPts').onclick(); }
    const K = bundles(p).find(b => b.K[0] === h.dataset.pt).K; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (e.shiftKey) for (const k of K) ps.add(k); else ps = new Set(K); draw(); return table(); }
    if (!K.every(k => ps.has(k))) ps = new Set(K); if ((e.key === 'Delete' || e.key === 'Backspace') && p !== CLIP && E.isS(p)) { e.preventDefault(); for (const k of [...ps]) removePoint(k); return; } if (!m) return; e.preventDefault();
    const s = +$('snap').value; moveSel(snapshot(), [...ps], K, delta(m[0] * s, m[1] * s), {}, true); done(); focusPt(K[0]);
  };
  function removePoint(k) {
    const p = cur(); if (!E.isS(p)) return; if (p.lines.some(l => l.from === k || l.to === k)) return say(`点${k}は折り線か舵が使っています。先に線を削除してください。`); if (p.outline.includes(k) && p.outline.length <= 3) return say('輪郭には3つ以上の点が必要です。');
    p.outline = p.outline.filter(q => q !== k); delete p.points[k]; ps.clear(); say(); done();
  }
  const dropFree = p => { for (const k of Object.keys(p.points)) if (!p.outline.includes(k) && !p.lines.some(l => l.from === k || l.to === k)) delete p.points[k]; };
  function addLine(type) {
    const p = cur(), [a, b] = E.vRange(p), [k1, k2] = freeName(p, 2); if (p.lines.length >= 12) return say('線は1つの部品に12本までです。');
    try {
      const pick = type === 'fold' && [...ps].filter(k => p.outline.includes(k)).map(k => station(p, p.points[k][1])).find(n => n && n.v > a + 1 && n.v < b - 1); // 選んだ点の位置で折る
      if (pick) { if (p.lines.some(l => l.type === 'fold' && Math.abs(p.points[l.from][1] - pick.v) < 0.05)) return say('この位置には、もう折り線があります。'); p.lines.push({ type, from: pick.from, to: pick.to, angle: 20, mode: 'same' }); }
      else if (type === 'fold') { const v = snap(a + (b - a) * 0.6), [l, t] = E.chordAt(p, v); p.points[k1] = [E.r4(l), v]; p.points[k2] = [E.r4(t), v]; p.lines.push({ type, from: k1, to: k2, angle: 20, mode: 'same' }); }
      else { const at = v => { const [l, t] = E.chordAt(p, v); return [+(l + (t - l) * 0.75).toFixed(1), +v.toFixed(2)]; }; p.points[k1] = at(a); p.points[k2] = at(b); p.lines.push({ type, from: k1, to: k2, angle: -5, mode: 'same' }); }
    } catch (e) { return say(e.message); } say(); done();
  }
  $('addFold').onclick = () => addLine('fold'); $('addHinge').onclick = () => addLine('hinge');
  $('ptable').oninput = e => {
    const { c, la } = e.target.dataset, v = e.target.valueAsNumber, p = cur(); if (c === undefined && la === undefined) return; const ok = Number.isFinite(v) && Math.abs(v) <= 1000 && !(c && c.endsWith('.1') && p.mirror && v < 0); e.target.classList.toggle('bad', !ok); if (!ok) return;
    if (la !== undefined) p.lines[+la].angle = v; else { const [k, i] = c.split('.'), q = p.points[k]; ps = new Set([k]); movePoint(k, +i ? v : q[1], +i ? q[0] : v); } draw(); ctx.changed(true);
  };
  $('ptable').onchange = e => { const { lm } = e.target.dataset; if (lm !== undefined) { cur().lines[+lm].mode = e.target.value; ctx.changed(true); } };
  $('ptable').onclick = e => { const { delpt, dell } = e.target.dataset; if (delpt) removePoint(delpt); else if (dell !== undefined) { const p = cur(); p.lines.splice(+dell, 1); dropFree(p); done(); } };
  $('plist').onclick = e => { const b = e.target.closest('[data-sel]'); if (b) { sel = b.dataset.sel; ps.clear(); say(); render(); } };
  $('pfields').oninput = e => {
    const p = cur(), d = ctx.design(), t = e.target; if (p === CLIP) { const f = clipFields().find(q => q.p === t.dataset.p), v = t.valueAsNumber; if (!f) return; const ok = Number.isFinite(v) && !(v < f.min) && !(v > f.max) && !(f.int && !Number.isInteger(v)); t.classList.toggle('bad', !ok); if (ok) { E.path(f.p, d, v); draw(); table(); ctx.changed(true); } return; } if (t.id === 'pf-name') { if (t.value.trim()) { p.name = t.value; ctx.changed(true); } return; } if (t.id === 'pf-on') { p.enabled = t.checked; return done(); }
    const k = t.dataset.p; if (!k) return; const f = S.partFields(p, d).find(q => q.p === k); let v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? t.valueAsNumber : t.dataset.num ? +t.value : t.value;
    if (t.type === 'number') { const ok = Number.isFinite(v) && !(v < f.min) && !(v > f.max); t.classList.toggle('bad', !ok); if (!ok) return; }
    if (k === 'mirror' && v && E.isS(p) && E.vRange(p)[0] < 0) { t.checked = false; return say('外向きが負の点があるため、左右対称にできません。'); }
    if (k === 'place.x' || k === 'place.z') { E.movePart(d, p.id, k === 'place.x' ? v - p.place.x : 0, k === 'place.z' ? v - p.place.z : 0); p.place[k.slice(6)] = v; } else E.path(k, p, v);
    if (k === 'material' && E.isS(p)) p.thickness = E.MATERIALS[v].t; if (k === 'role' && !E.isS(p) && v === 'mount' && !p.follow) { const w = E.active(d, 'wing')[0]; if (w) p.follow = w.id; }
    if (t.type === 'number') { draw(); ctx.changed(true); } else done();
  };
  $('addPart').onchange = e => {
    const k = e.target.value, d = ctx.design(), b = E.mainBody(d), L = b ? b.to[0] : 150, top = b ? b.to[2] + b.height / 2 : 0; e.target.value = ''; if (!k) return; if (d.parts.length >= 20) return say('部品は20個までです。');
    const mk = { wing: () => E.newSurface({ name: '主翼2', role: 'wing', place: { x: Math.max(0, L * 0.5), z: top + 20 } }), tail: () => E.newSurface({ id: 'tail', name: '尾翼', role: 'tail', place: { x: L - 21, z: top }, points: { A: [0, 0], B: [0, 32], C: [21, 32], D: [21, 0] } }),
      fin: () => E.newSurface({ id: 'fin', name: '垂直尾翼', role: 'fin', mirror: false, place: { x: L - 28, z: top, roll: 90 }, points: { A: [0, 0], B: [14, 28], C: [28, 28], D: [28, 0] } }),
      plate: () => { const w = E.active(d, 'wing')[0], q = w ? E.vRange(w)[1] : 80, g = w ? E.frame(w)(q) : { y: q, z: 0 }, [l, t1] = w ? E.chordAt(w, q) : [0, 30], t = Math.max(t1, l + 15); return E.newSurface({ id: 'plate', name: '翼端板', role: 'fin', place: { x: (w ? w.place.x : 0) + l, y: +((w ? w.place.y : 0) + g.y).toFixed(2), z: +((w ? w.place.z : 0) + g.z).toFixed(2), roll: 90 }, points: { A: [0, 0], B: [Math.round((t - l) * 0.4), 18], C: [Math.round(t - l), 18], D: [Math.round(t - l), 0] } }); },
      body: () => E.newBody({ name: '胴体', to: [L, 0, 0] }), mount: () => { const w = E.active(d, 'wing')[0], x = w ? w.place.x + 3 : 30; return E.newBody({ id: 'mount', name: '主翼台', role: 'mount', from: [x, 0, top + 2], to: [x + 25, 0, top + 2], width: 4, height: 4, follow: w ? w.id : '' }); } }[k]();
    push(d, mk);
  };
  function push(d, q) { const ids = new Set(d.parts.map(p => p.id)), names = new Set(d.parts.map(p => p.name)), b = q.name.replace(/\d+$/, ''), c = S.cleanPart(q, ids); for (let i = 2; names.has(c.name); i++) c.name = b + i; d.parts.push(c); sel = c.id; ps.clear(); say(); done(); }
  $('dupPart').onclick = () => { const d = ctx.design(); if (d.parts.length >= 20) return say('部品は20個までです。'); push(d, E.clone(cur())); };
  $('delPart').onclick = () => { const d = ctx.design(), p = cur(); if (p === CLIP) { d.clips.small = d.clips.large = d.clips.jumbo = 0; say('クリップを0本にしました。「元に戻す」で取り消せます。'); return done(); } if (p.role === 'wing' && E.active(d, 'wing').filter(q => q !== p).length === 0) return say('主翼は1つ以上必要です。'); d.parts.splice(d.parts.indexOf(p), 1); for (const q of d.parts) if (q.follow === p.id) q.follow = ''; sel = null; say(`${p.name}を削除しました。「元に戻す」で取り消せます。`); done(); };
  return { render, draw };
}
