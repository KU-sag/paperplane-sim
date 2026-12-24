/* 3D 風洞。渦格子法で求めた渦から、機体のまわりの流線と翼の圧力差を描く。飛行タブで使う
 * ctx: {E, num, cur(), state() 再生中の時刻の状態, shown() 表示中か} */
function Tunnel(ctx) {
  'use strict';
  const { E, num } = ctx, $ = id => document.getElementById(id), view = View3D($('wt3d'), { az: -2.6, el: 0.35, zoom: 0.96 }), css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), mix = (a, b, t) => { const p = rgb(a), q = rgb(b); return `rgb(${p.map((v, i) => Math.round(v + (q[i] - v) * t)).join()})`; };
  const CP = 1.5, SLOW = 25; // 圧力差係数の色の上限、粒の動きを何分の1の速さで見せるか
  let L = [], raf = 0, timer = 0, W = null, seen = null;
  const val = id => { const v = $(id).valueAsNumber; return Number.isFinite(v) ? v : 0; };
  const still = matchMedia('(prefers-reduced-motion: reduce)'); if (still.matches) $('wtMove').checked = false;

  function seeds(w, R) { // 風上の面に並べる煙の出口。[右, 上] m（重心が基準）
    const kind = $('wtSeed').value, o = val('wtPos') / 1000, out = [], half = w.half + 0.025, to = (i, n, h) => -h + 2 * h * i / (n - 1);
    if (kind === 'row') for (let i = 0; i < 41; i++) out.push([to(i, 41, half), o]);
    else if (kind === 'col') for (let i = 0; i < 21; i++) out.push([o, to(i, 21, 0.06)]);
    else if (kind === 'grid') for (let i = 0; i < 11; i++) for (let j = 0; j < 5; j++) out.push([to(i, 11, half), to(j, 5, 0.045)]);
    else { // 機体を正面から見た輪郭の上下と左右の端に沿わせる
      const n = 23, lo = w.sil.reduce((m, p) => Math.min(m, p[0]), 0), hi = w.sil.reduce((m, p) => Math.max(m, p[0]), 0), st = (hi - lo) / (n - 1);
      for (let i = 0; i < n; i++) { const y = lo + st * i, z = w.sil.filter(p => Math.abs(p[0] - y) <= st * 0.75).map(p => p[1]); if (z.length) out.push([y, Math.max(...z) + 0.005], [y, Math.min(...z) - 0.005]); }
      for (const [y, s] of [[lo, -1], [hi, 1]]) { const z = w.sil.filter(p => Math.abs(p[0] - y) <= 0.003).map(p => p[1]), m = (Math.max(...z) + Math.min(...z)) / 2; for (const a of [-0.8, 0, 0.8]) out.push([y + s * 0.007 * Math.cos(a), m + 0.007 * Math.sin(a)]); }
    }
    return out;
  }
  function compute() {
    const cur = ctx.cur(); if (!cur || !ctx.shown()) return; const veh = cur.veh, a = val('wtA') * E.D2R, b = val('wtB') * E.D2R, V = Math.max(0.5, val('wtV'));
    const d = [Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)], R = [...d, -Math.sin(b) * Math.cos(a), Math.cos(b), -Math.sin(b) * Math.sin(a), -Math.sin(a), 0, Math.cos(a)]; // 機体軸 → 風洞軸（x=風上, y=右, z=下）
    const cg = veh.mass.cg, w = E.tunnel(veh, d.map(v => v * V)), G = (x, y, z) => [0, 1, 2].map(i => cg[i] + R[i] * x + R[3 + i] * y + R[6 + i] * z), rel = p => { const q = p.map((v, i) => v - cg[i]); return [0, 3, 6].map(k => R[k] * q[0] + R[k + 1] * q[1] + R[k + 2] * q[2]); };
    const main = veh.strips.filter(s => s.main), all = veh.strips.flatMap(s => [s.A, s.B, [s.A[0] - s.ca, s.A[1], s.A[2]], [s.B[0] - s.cb, s.B[1], s.B[2]]]).map(rel), y = main.flatMap(s => [s.A, s.B].map((p, i) => rel([p[0] - (i ? s.cb : s.ca), p[1], p[2]])));
    const hi = y.reduce((m, q) => (q[1] > m[1] ? q : m)), lo = y.reduce((m, q) => (q[1] < m[1] ? q : m)); w.sil = []; const pt = p => { const q = rel(p); w.sil.push([q[1], -q[2]]); };
    for (const s of veh.strips) for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) { const t = i / 4, c = s.ca + (s.cb - s.ca) * t; pt([s.A[0] + (s.B[0] - s.A[0]) * t - c * j / 4, s.A[1] + (s.B[1] - s.A[1]) * t, s.A[2] + (s.B[2] - s.A[2]) * t]); }
    for (const b of veh.fus) for (const e of b.e) for (const k of [-0.5, 0.5]) for (const m of [-0.5, 0.5]) pt([e[0], e[1] + k * b.w, e[2] + m * b.h]);
    w.half = Math.max(hi[1], -lo[1]);
    const x1 = Math.max(0.03, ...all.map(q => q[0])) + 0.05, x0 = Math.min(-0.03, ...all.map(q => q[0])) - val('wtLen') / 1000, tail = Math.min(-0.03, ...all.map(q => q[0])) - 0.03; L = [];
    for (const [r, u] of seeds(w, R)) { // 流線を風下へたどる（弧長で刻む2次のルンゲ・クッタ法）
      const p = [G(x1, r, -u)], sp = [], o = [0, 0, 0]; let q = p[0], t = [0];
      for (let i = 0; i < 400; i++) { const at = rel(q)[0], ds = at > tail ? 0.004 : 0.008; if (at <= x0) break; w.velocity(q, o); let m = Math.hypot(...o) || 1; const h = q.map((v, k) => v + o[k] / m * ds / 2); w.velocity(h, o); m = Math.hypot(...o) || 1; q = q.map((v, k) => v + o[k] / m * ds); p.push(q); sp.push(m / V); t.push(t[i] + ds / m); }
      L.push({ p, sp, t });
    }
    W = { w, V, R, G, x0, x1, h: w.half + 0.04, cur }; draw(); numbers(a, b, V, veh, R);
  }
  function draw() {
    if (!W) return; const { w, G, x0, x1, h } = W, lift = css('--series-1'), down = css('--series-2'), mid = css('--axis'), flow = css('--series-3'), base = css('--grid'), z = 0.075, bySpeed = $('wtSpeed').checked;
    const lines = []; for (const l of L) for (let i = 0; i + 1 < l.p.length; i++) lines.push({ p: [l.p[i], l.p[i + 1]], c: bySpeed ? mix(base, flow, Math.max(0.12, Math.min(1, (l.sp[i] - 0.8) / 0.4))) : mix(base, flow, 0.6), w: 1.3 });
    const C = [x0, x1].map(x => [[-h, -z], [h, -z], [h, z], [-h, z]].map(q => G(x, ...q))), edge = (a, b) => lines.push({ p: [a, b], c: css('--axis'), w: 1 }); for (let i = 0; i < 4; i++) { edge(C[0][i], C[0][(i + 1) % 4]); edge(C[1][i], C[1][(i + 1) % 4]); edge(C[0][i], C[1][i]); } // 測定部の枠
    view.attitude(W.R, true); view.model(W.cur.veh, [], null, { lines, center: G((x0 + x1) / 2, 0, 0), span: (x1 - x0) * 0.87 + h * 1.15, paint: (i, m) => { if (!$('wtCp').checked) return null; const c = Math.max(-1, Math.min(1, w.cp(i, m) / CP)); return c >= 0 ? mix(mid, lift, c) : mix(mid, down, -c); } });
    view.frame(overlay(null)); cancelAnimationFrame(raf); raf = 0; if ($('wtMove').checked) raf = requestAnimationFrame(tick);
  }
  const overlay = now => (g, P) => { // 粒と力の矢印
    if (now !== null) { g.strokeStyle = css('--ink'); g.lineWidth = 2; g.lineCap = 'round'; g.globalAlpha = 0.75; g.beginPath(); L.forEach((l, j) => { const T = l.t[l.t.length - 1], gap = 0.03 * 4 / W.V, s = (now / 1000 / SLOW + j * 0.37 * gap) % gap; let i = 0; for (let t = s; t < T; t += gap) { while (i + 2 < l.t.length && l.t[i + 1] < t) i++; const a = P(l.p[i]), b = P(l.p[i + 1]); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); } }); g.stroke(); g.globalAlpha = 1; g.lineCap = 'butt'; }
    const arrow = (a, b, t, c) => { const p = P(a), q = P(b), u = Math.atan2(q[1] - p[1], q[0] - p[0]); g.strokeStyle = g.fillStyle = c; g.lineWidth = 3; g.beginPath(); g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); g.stroke(); g.beginPath(); g.moveTo(q[0] + 5 * Math.cos(u), q[1] + 5 * Math.sin(u)); for (const s of [2.5, -2.5]) g.lineTo(q[0] + 8 * Math.cos(u + s), q[1] + 8 * Math.sin(u + s)); g.fill(); g.font = '12px system-ui, sans-serif'; g.lineWidth = 3; g.strokeStyle = css('--surface'); g.strokeText(t, q[0] + 9, q[1] - 6); g.fillStyle = css('--ink'); g.fillText(t, q[0] + 9, q[1] - 6); };
    const { G, x1, F } = W, k = 0.05, o = G(0, 0, 0), len = v => Math.sign(v) * Math.min(0.1, Math.abs(v) * k); arrow(G(x1 + 0.04, 0, 0.06), G(x1, 0, 0.06), `風 ${num(W.V, 1)} m/s`, css('--muted'));
    if (F) { if (Math.abs(F.lift) > 0.05) arrow(o, G(0, 0, -len(F.lift)), '揚力', css('--ink')); if (F.drag > 0.05) arrow(o, G(-len(F.drag), 0, 0), '抗力', css('--ink')); }
  };
  function tick(now) { raf = 0; if (!ctx.shown() || !W || !$('wtMove').checked) return; const r = $('wt3d').getBoundingClientRect(); if (r.bottom > 0 && r.top < innerHeight) view.frame(overlay(now)); raf = requestAnimationFrame(tick); }
  function numbers(a, b, V, veh, R) {
    const F = W.w.F, g = veh.mass.m * E.G, q = 0.5 * veh.air.rho * V * V * veh.ref.S, f = [0, 3, 6].map(k => R[k] * F[0] + R[k + 1] * F[1] + R[k + 2] * F[2]), lift = -f[2], drag = -f[0], side = f[1], gf = v => num(v / E.G * 1000, 2) + ' gf', m = F[4] * 1e6, dir = (v, p, n, e) => (Math.abs(v) < e ? 'ほぼ 0' : `${v > 0 ? p : n} ${num(Math.abs(v), 1)}`);
    W.F = { lift: lift / g, drag: drag / g }; const st = W.w.stall;
    $('wtNum').innerHTML = `<table class="kv"><tbody>${[['揚力', `${gf(lift)}（機体の重さの ${num(lift / g, 2)} 倍）`], ['抗力', gf(drag)], ['横力', Math.abs(side) / g < 0.005 ? 'ほぼ 0' : `${side > 0 ? '右' : '左'}へ ${gf(Math.abs(side))}`], ['揚抗比', drag > 0 ? num(lift / drag, 1) : '—'], ['揚力係数 ／ 抗力係数', `${num(lift / q, 2)} ／ ${num(drag / q, 3)}`], ['縦の回転力（重心まわり）', dir(m, '機首上げ', '機首下げ', 0.5) + (Math.abs(m) < 0.5 ? '' : ' mN·mm')], ['横の回転力（ロール）', dir(F[3] * 1e6, '右へ', '左へ', 0.5) + (Math.abs(F[3] * 1e6) < 0.5 ? '' : ' mN·mm')], ['向きの回転力（ヨー）', dir(F[5] * 1e6, '右へ', '左へ', 0.5) + (Math.abs(F[5] * 1e6) < 0.5 ? '' : ' mN·mm')], ['主翼の失速', st < 0.005 ? 'なし' : `面積の ${num(st * 100, 0)}%`]].map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join('')}</tbody></table>`;
    $('wtWarn').textContent = st > 0.05 ? '主翼の一部が失速しています。実際の流れは翼からはがれて乱れますが、この流線には表れません。' : ''; view.frame(overlay(null));
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(() => { try { compute(); } catch (e) { $('wtWarn').textContent = e.message; } }, 30); };
  const label = () => { for (const [i, u] of [['wtA', '°'], ['wtB', '°'], ['wtV', ' m/s'], ['wtPos', ' mm'], ['wtLen', ' mm']]) $(i + 'o').textContent = num(val(i), i === 'wtPos' || i === 'wtLen' ? 0 : 1) + u; const k = $('wtSeed').value; $('wtPosL').hidden = k !== 'row' && k !== 'col'; $('wtPosN').textContent = k === 'col' ? '煙の左右位置（右が正）' : '煙の高さ（上が正）'; };
  const setTo = (a, b, v) => { // 入力の範囲を超えた値は端の値になるので、そのことを知らせる
    const cut = [['wtA', a, '迎角', '°'], ['wtB', b, '横滑り', '°'], ['wtV', v, '風速', ' m/s']].filter(([i, x, n, u]) => { $(i).value = x; return x < +$(i).min - 0.05 || x > +$(i).max + 0.05; });
    label(); later(); $('wtClip').textContent = cut.length ? cut.map(([i, x, n, u]) => `${n} ${num(x, 1)}${u}`).join('、') + ' は入力の範囲外なので、端の値で計算しています。' : '';
  };
  for (const i of ['wtA', 'wtB', 'wtV', 'wtPos', 'wtLen']) $(i).oninput = () => { $('wtClip').textContent = ''; label(); later(); };
  $('wtSeed').onchange = () => { $('wtPos').value = $('wtSeed').value === 'col' ? 40 : 4; label(); later(); }; for (const i of ['wtCp', 'wtSpeed', 'wtMove']) $(i).onchange = draw;
  const trim = () => { const c = ctx.cur(); if (c && c.trim) setTo(c.trim.alpha, 0, c.trim.V); else if (c) { setTo(4, 0, 4); } };
  $('wtTrim').onclick = trim; $('wtNow').onclick = () => { const p = ctx.state(); if (p) setTo(p.alpha, p.beta, p.V); };
  return { show() { const c = ctx.cur(); if (!c) return; if (!seen) { seen = true; trim(); } label(); later(); } };
}
