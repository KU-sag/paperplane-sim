/* 小型滑空機 解析エンジン（依存ライブラリなし）
 *
 * 座標系: 機体軸 FRD（x=前, y=右, z=下）, 原点=機首先端。設計値は mm / g / deg、内部は SI。
 *         設計値の x は「機首から後方への距離」、z は「上向き」。
 * 形状: 部品（parts）の集まり。翼は平面に置いた点を結んだ輪郭（面）と、折り線・舵の線で表す。胴体は2点を結ぶ棒。
 * 全体を1つの関数に包んでいるのは、file:// でも Blob Worker に渡せるようにするため。
 */
function createEngine() {
  'use strict';
  const D2R = Math.PI / 180, G = 9.80665;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const clone = o => JSON.parse(JSON.stringify(o));
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  // ------------------------------------------------------------------ 材料
  // rho: kg/m3, E: GPa（面内・長手方向）, sigma: MPa（曲げ強さの目安）, t: 代表板厚 mm, stock: 使える板厚 mm
  const MATERIALS = {
    balsa: { label: 'バルサ材', rho: 140, E: 3.5, sigma: 18, t: 1.5, stock: [1.5, 3] },
    kent: { label: 'ケント紙', rho: 850, E: 4.0, sigma: 35, t: 0.24 },
    styrene: { label: 'スチレンペーパー', rho: 60, E: 0.02, sigma: 0.8, t: 1.0, stock: [1, 1.5, 3] },
  };
  // コクヨ ゼムクリップ。長さは販売店の表示値、質量は線材の太さと長さからの推定値（設計側で実測値に書き換える）
  const CLIPS = { small: { label: '小', L: 23, m: 0.22 }, large: { label: '大', L: 28, m: 0.36 }, jumbo: { label: '特大', L: 34, m: 0.55 } };

  // 旧形式（v2: 主翼・尾翼・胴体の固定枠）の既定値。古いファイルの変換に使う
  function designV2() {
    return {
      name: '図面の機体',
      wing: {
        x: 35, z: 6.5, incidence: 2, profile: 'cambered', camber: 5, flap: 0, flapFrac: 0.25, material: 'styrene', thickness: 1,
        sections: [{ y: 0, chord: 36, dx: 0, dihedral: 5, twist: 0 }, { y: 90, chord: 36, dx: 0, dihedral: 0, twist: 0 }],
      },
      mount: { enabled: true, dx: 3, length: 27, height: 4, width: 4, material: 'balsa' },
      htail: { enabled: true, x: 164, z: -2.5, span: 64, root: 21, tip: 21, dx: 0, dihedral: 0, incidence: 0, material: 'styrene', thickness: 1 },
      vtail: { enabled: true, x: 157, z: 2.5, height: 28, root: 28, tip: 14, dx: 14, rudder: 0, material: 'styrene', thickness: 1 },
      fuselage: { length: 185, width: 5, height: 5, z: 0, fill: 1, material: 'balsa' },
      clips: { x: 0, len: 12, z: 0, small: 0, large: 1, jumbo: 1, mSmall: CLIPS.small.m, mLarge: CLIPS.large.m, mJumbo: CLIPS.jumbo.m },
      ballast: { mass: 0, x: 6, z: 0 },
      extras: [],
      density: { balsa: MATERIALS.balsa.rho, kent: MATERIALS.kent.rho, styrene: MATERIALS.styrene.rho },
      measured: { use: false, mass: 4, cg: 52 },
      error: { twistAsym: 0, clipScale: 1, tail: 0, cg: 0 },
      cal: { cdScale: 1, clMaxScale: 1, dTail: 0, vScale: 1, tauSep: 2, tauLag: 3, cp: 0 },
      launch: { mode: 'drop', V: 0, elev: -45, alpha: 0, bank: 0, heading: 0, beta: 0, rate: 0, height: 2.25, rubberK: 60, stretch: 0.25, eff: 0.6, mEff: 6 },
      env: { temp: 20, pressure: 1013, wind: 0, windDir: 0, shear: 0.14, ceiling: 0 },
    };
  }
  const clipMass = d => (d.clips.small * d.clips.mSmall + d.clips.large * d.clips.mLarge + d.clips.jumbo * d.clips.mJumbo) * d.error.clipScale;

  // ------------------------------------------------------------------ 部品
  /* 翼（面）: points は部品の平面上の [後ろ向き, 外向き] mm。place は機体上の原点の位置と、取付角 incidence・傾き roll（上反角、90 で垂直）。
   *   mirror なら左右対称に複製。twist は翼端のねじり（付け根から直線的に変化）。
   *   lines: fold = 折り（外側を angle だけ上へ）、hinge = 舵（線より後ろを angle だけ下へ。mode: same 左右同じ / opposite 左は逆向き）
   * 胴体（棒）: from・to を結ぶ角材。role: mount は主翼台で、空気力は側面の摩擦だけを胴体に加える。follow の部品が動くと一緒に動く */
  const newSurface = o => ({ id: 'wing', name: '翼', type: 'surface', role: 'wing', enabled: true, material: 'styrene', thickness: 1, profile: 'plate', camber: 0, mirror: true, twist: 0,
    ...o, place: { x: 0, y: 0, z: 0, incidence: 0, roll: 0, ...o.place }, points: o.points || { A: [0, 0], B: [0, 60], C: [30, 60], D: [30, 0] }, outline: o.outline || Object.keys(o.points || { A: 0, B: 0, C: 0, D: 0 }), lines: o.lines || [] });
  const newBody = o => ({ id: 'body', name: '胴体', type: 'body', role: 'body', enabled: true, material: 'balsa', from: [0, 0, 0], to: [185, 0, 0], width: 5, height: 5, fill: 1, mirror: false, follow: '', ...o });
  const r4 = v => +v.toFixed(4);
  function convertV2(v) { // 旧形式 → 点・面・線
    const w = v.wing, m = v.mount, h = v.htail, t = v.vtail, f = v.fuselage, S = w.sections, n = S.length, parts = [], top = f.z + f.height / 2, wz = m.enabled ? top + m.height : w.z;
    const P = {}, le = [], te = [], hg = [], lines = [], nm = i => String.fromCharCode(65 + i); let y = 0;
    S.forEach((q, i) => { if (i) y += (q.y - S[i - 1].y) / Math.cos(S[i - 1].dihedral * D2R); le.push([r4(q.dx - S[0].dx), r4(y)]); te.push([r4(q.dx - S[0].dx + q.chord), r4(y)]); hg.push([r4(q.dx - S[0].dx + q.chord * (1 - w.flapFrac)), r4(y)]); });
    le.forEach((p, i) => { P[nm(i)] = p; }); te.forEach((p, i) => { P[nm(2 * n - 1 - i)] = p; }); const outline = Object.keys(P).sort();
    for (let i = 1; i + 1 < n; i++) { const a = S[i].dihedral - S[i - 1].dihedral; if (a) lines.push({ type: 'fold', from: nm(i), to: nm(2 * n - 1 - i), angle: r4(a), mode: 'same' }); }
    if (w.flap) { hg.forEach((p, i) => { P['H' + (i + 1)] = p; }); for (let i = 0; i + 1 < n; i++) lines.push({ type: 'hinge', from: 'H' + (i + 1), to: 'H' + (i + 2), angle: -w.flap, mode: 'same' }); }
    parts.push(newSurface({ id: 'wing', name: '主翼', role: 'wing', material: w.material, thickness: w.thickness, profile: w.profile, camber: w.camber, twist: S[n - 1].twist - S[0].twist, place: { x: w.x + S[0].dx, z: wz, incidence: w.incidence + S[0].twist, roll: S[0].dihedral }, points: P, outline, lines }));
    if (m.enabled) parts.push(newBody({ id: 'mount', name: '主翼台', role: 'mount', material: m.material, from: [w.x + m.dx, 0, top + m.height / 2], to: [w.x + m.dx + m.length, 0, top + m.height / 2], width: m.width, height: m.height, follow: 'wing' }));
    if (h.enabled) { const b = r4(h.span / 2 / Math.cos(h.dihedral * D2R)); parts.push(newSurface({ id: 'htail', name: '水平尾翼', role: 'tail', material: h.material, thickness: h.thickness, place: { x: h.x, z: h.z, incidence: h.incidence, roll: h.dihedral }, points: { A: [0, 0], B: [h.dx, b], C: [h.dx + h.tip, b], D: [h.root, 0] } })); }
    if (t.enabled) parts.push(newSurface({ id: 'vtail', name: '垂直尾翼', role: 'fin', mirror: false, material: t.material, thickness: t.thickness, place: { x: t.x, z: t.z, incidence: t.rudder, roll: 90 }, points: { A: [0, 0], B: [t.dx, t.height], C: [t.dx + t.tip, t.height], D: [t.root, 0] } }));
    if (f.length * f.width * f.height > 0) parts.push(newBody({ id: 'body', name: '胴体', material: f.material, from: [0, 0, f.z], to: [f.length, 0, f.z], width: f.width, height: f.height, fill: f.fill }));
    const o = { name: v.name, parts }; for (const k of ['clips', 'ballast', 'extras', 'density', 'measured', 'error', 'cal', 'launch', 'env']) o[k] = clone(v[k]);
    o.engine = Object.hasOwn(ENGINES, v.engine) ? v.engine : 'std'; o.error.tail = 0; return o;
  }
  const defaultDesign = () => convertV2(designV2());
  // 始点にする形状。elev はその機体の投下角（読み込むときに投下角だけ置き換える）。「全翼機」は利用者の設計で、安定余裕は負（釣り合いは失速後の迎角 21° 付近）
  const TEMPLATES = {
    normal: { elev: -45, label: '図面の機体（通常型）', make: defaultDesign },
    flyingwing: { elev: -56.85, label: '全翼機', make: () => kit('全翼機', { x: 15, len: 15, large: 1 }, [
      newSurface({ id: 'wing', name: '主翼', role: 'wing', profile: 'cambered', camber: 0, place: { roll: 4 }, points: { A: [0, 0], B: [46, 90], C: [90, 90], D: [76, 0], E: [73, 44], F: [80, 90] }, outline: ['A', 'B', 'C', 'D'], lines: [{ type: 'hinge', from: 'E', to: 'F', angle: -16, mode: 'same' }] }),
      newSurface({ id: 'fin', name: '垂直尾翼', role: 'fin', mirror: false, place: { x: 20, roll: 90 }, points: { A: [20, 0], B: [32, 22], C: [52, 22], D: [52, 0] } })]) },
    flyingwing11: { elev: -45, label: '全翼機1.1', make: () => kit('全翼機1.1', { x: 17, len: 14, large: 1, jumbo: 1 }, [
      newSurface({ id: 'wing', name: '主翼', role: 'wing', profile: 'cambered', camber: 2, place: { roll: 4 }, points: { A: [0, 0], B: [54, 90], C: [88, 90], D: [76, 0], E: [73, 44], F: [80, 90] }, outline: ['A', 'B', 'C', 'D'], lines: [{ type: 'hinge', from: 'E', to: 'F', angle: -16, mode: 'same' }] }),
      newSurface({ id: 'fin', name: '垂直尾翼', role: 'fin', mirror: false, place: { x: 20, roll: 90 }, points: { A: [0, 0], B: [14, 22], C: [28, 22], D: [28, 0] } })]) },
    canard: { elev: -45, label: '先尾翼機', make: () => kit('先尾翼機', { x: 31, small: 1 }, [
      newSurface({ id: 'wing', name: '主翼', role: 'wing', profile: 'cambered', camber: 1, place: { x: 99, z: 2.5, incidence: 2, roll: 4 }, points: { A: [0, 0], B: [4, 81], C: [31, 81], D: [35, 0] } }),
      newSurface({ id: 'canard', name: '先尾翼', role: 'tail', place: { x: 2, z: 2.5, incidence: 5 }, points: { A: [0, 0], B: [2, 38], C: [18, 38], D: [20, 0] } }),
      newSurface({ id: 'fin', name: '垂直尾翼', role: 'fin', mirror: false, place: { x: 129, z: 2.5, roll: 90 }, points: { A: [0, 0], B: [14, 32], C: [30, 32], D: [30, 0] } }), newBody({ to: [159, 0, 0] })]) },
    vtail: { elev: -45, label: 'V尾翼機', make: () => kit('V尾翼機', { x: 18, small: 1, large: 2, jumbo: 1 }, [
      newSurface({ id: 'wing', name: '主翼', role: 'wing', profile: 'cambered', camber: 3.5, place: { x: 30, z: 6.5, incidence: 2.5, roll: 5 }, points: { A: [0, 0], B: [0, 75], C: [44, 75], D: [44, 0] } }),
      newBody({ id: 'mount', name: '主翼台', role: 'mount', from: [33, 0, 4.5], to: [60, 0, 4.5], width: 4, height: 4, follow: 'wing' }),
      newSurface({ id: 'vtail', name: 'V尾翼', role: 'tail', place: { x: 105, z: 2.5, incidence: -3, roll: 35 }, points: { A: [0, 0], B: [4, 42], C: [22, 42], D: [22, 0] } }), newBody({ to: [128, 0, 0] })]) },
    twinfin: { elev: -45, label: '双垂直尾翼機', make: () => kit('双垂直尾翼機', { x: 17, small: 2, large: 1, jumbo: 1 }, [
      newSurface({ id: 'wing', name: '主翼', role: 'wing', profile: 'cambered', camber: 6, place: { x: 35, z: 6.5, incidence: 1, roll: 5 }, points: { A: [0, 0], B: [0, 65], C: [50, 65], D: [50, 0] } }),
      newBody({ id: 'mount', name: '主翼台', role: 'mount', from: [38, 0, 4.5], to: [65, 0, 4.5], width: 4, height: 4, follow: 'wing' }),
      newSurface({ id: 'htail', name: '水平尾翼', role: 'tail', place: { x: 152, z: -2.5, incidence: -2.5 }, points: { A: [0, 0], B: [0, 32], C: [21, 32], D: [21, 0] } }),
      newSurface({ id: 'fin', name: '垂直尾翼', role: 'fin', place: { x: 152, y: 32, z: -2.5, roll: 90 }, points: { A: [0, 0], B: [6, 20], C: [21, 20], D: [21, 0] } }), newBody({ to: [173, 0, 0] })]) },
  };
  function kit(name, clips, parts) { const d = defaultDesign(); d.name = name; d.parts = parts; Object.assign(d.clips, { small: 0, large: 0, jumbo: 0 }, clips); return d; }
  const isS = p => p.type === 'surface', active = (d, role) => d.parts.filter(p => p.enabled && (!role || p.role === role));
  const mainBody = d => active(d, 'body').sort((a, b) => Math.abs(b.to[0] - b.from[0]) - Math.abs(a.to[0] - a.from[0]))[0];

  // 輪郭を翼幅位置 v で切ったときの前縁・後縁の辺。前後に分かれる形は扱えない
  function slice(p, v) {
    const P = p.outline.map(k => p.points[k]), e = [];
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if (a[1] > v !== b[1] > v) e.push({ a, b, x: a[0] + (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]) }); }
    if (e.length !== 2) throw new Error(`${p.name}: 外向き ${v.toFixed(1)} mm の位置で、面が前後に分かれています。1枚の面が続く輪郭にしてください`);
    e.sort((a, b) => a.x - b.x); const at = (q, u) => q.a[0] + (q.b[0] - q.a[0]) * (u - q.a[1]) / (q.b[1] - q.a[1]);
    return { le: u => at(e[0], u), te: u => at(e[1], u) };
  }
  const vRange = p => { const v = p.outline.map(k => p.points[k][1]); return [Math.min(...v), Math.max(...v)]; };
  const chordAt = (p, v) => { const [a, b] = vRange(p), q = slice(p, clamp(v, a + 1e-3, b - 1e-3)), u = clamp(v, a + 1e-3, b - 1e-3); return [q.le(u), q.te(u)]; };
  const maxChord = p => { const [a, b] = vRange(p); let c = 0; for (let i = 0; i <= 20; i++) { const [l, t] = chordAt(p, a + (b - a) * i / 20); c = Math.max(c, t - l); } return c; };
  function frame(p) { // v → 折りを考慮した {y, z, roll}。y,z は部品原点からの変位
    const F = p.lines.filter(l => l.type === 'fold').map(l => ({ v: (p.points[l.from][1] + p.points[l.to][1]) / 2, a: l.angle })), up = F.filter(f => f.v >= 0).sort((a, b) => a.v - b.v), dn = F.filter(f => f.v < 0).sort((a, b) => b.v - a.v);
    return v => {
      let r = p.place.roll, y = 0, z = 0, u = 0; const go = t => { y += (t - u) * Math.cos(r * D2R); z += (t - u) * Math.sin(r * D2R); u = t; };
      if (v >= 0) for (const f of up) { if (f.v >= v && f.v > 0) break; go(f.v); r += f.a; } else for (const f of dn) { if (f.v <= v) break; go(f.v); r -= f.a; }
      go(v); return { y, z, roll: r };
    };
  }

  function air(env) {
    const T = env.temp + 273.15;
    return { rho: env.pressure * 100 / (287.05 * T), mu: 1.458e-6 * Math.pow(T, 1.5) / (T + 110.4) };
  }

  // ------------------------------------------------------------------ 形状 → 翼素
  const QUALITY = { // [翼幅分割, 翼弦分割]（左右対称の翼は片側）。w: 主翼, h: 水平の尾翼, v: 垂直の翼
    fast: { w: [8, 4], h: [5, 2], v: [5, 2] },
    std: { w: [12, 4], h: [7, 3], v: [6, 3] },
    fine: { w: [18, 8], h: [9, 4], v: [8, 4] },
  };

  function buildStrips(d, quality) {
    const Q = typeof quality === 'object' ? quality : QUALITY[quality] || QUALITY.std, strips = [];
    const P = (x, y, z) => [-x / 1000, y / 1000, -z / 1000];
    const add = (p, surf, part, nc, a, b, v, hinges) => { // a,b: 翼素両端の前縁 {x,y,z,c}
      const A = P(a.x, a.y, a.z), B = P(b.x, b.y, b.z);
      const s = [0, B[1] - A[1], B[2] - A[2]], w = Math.hypot(s[1], s[2]);
      s[1] /= w; s[2] /= w;
      const c = (a.c + b.c) / 2000, mx = (A[0] + B[0]) / 2, my = (A[1] + B[1]) / 2, mz = (A[2] + B[2]) / 2;
      if (c * w > 1e-9) strips.push({ surf, p, main: p.role === 'wing', part, nc, v, hinges, A, B, ca: a.c / 1000, cb: b.c / 1000, s, n0: [0, s[2], -s[1]], w, c, area: w * c,
        qc: [mx - c / 4, my, mz], mid: [mx - c / 2, my, mz] });
    };
    d.parts.forEach((p, si) => {
      if (!p.enabled || !isS(p)) return;
      const q = p.role === 'wing' ? Q.w : p.role === 'tail' ? Q.h : Q.v, [lo, hi] = vRange(p), at = frame(p), H = p.lines.filter(l => l.type === 'hinge').map(l => { const a = p.points[l.from], b = p.points[l.to]; return a[1] < b[1] ? { l, a, b } : { l, a: b, b: a }; });
      const nc = H.length && !Q.uniform ? Math.max(q[1], 4) : q[1]; // 舵のある翼は翼弦方向を細かくする
      const br = [lo, hi]; for (const k of p.outline) br.push(p.points[k][1]); for (const l of p.lines) br.push(p.points[l.from][1], p.points[l.to][1]);
      const K = [...br].sort((a, b) => a - b).filter((v, i, a) => v >= lo && v <= hi && (!i || v - a[i - 1] > 0.05)), tot = hi - lo;
      for (let i = 0; i + 1 < K.length; i++) {
        const a = K[i], len = K[i + 1] - a, cutv = slice(p, a + len / 2), tip = !Q.uniform && p.mirror && p.role !== 'fin' && i + 2 === K.length; // 翼端側を細かく
        const m = Math.max(len < 0.06 * tot ? 1 : 2, Math.round(q[0] * len / tot)), f = t => tip ? Math.sin(t * Math.PI / 2) * 0.6 + t * 0.4 : t;
        for (let k = 0; k < m; k++) {
          const v0 = a + len * f(k / m), v1 = a + len * f((k + 1) / m), vm = (v0 + v1) / 2, g0 = at(v0), g1 = at(v1);
          const e = (v, g, sg) => ({ x: p.place.x + cutv.le(v), y: sg * (p.place.y + g.y), z: p.place.z + g.z, c: Math.max(0, cutv.te(v) - cutv.le(v)) }), c0 = cutv.le(vm), ch = cutv.te(vm) - c0;
          const fr = (h, v) => clamp(1 - (h.a[0] + (h.b[0] - h.a[0]) * (v - h.a[1]) / (h.b[1] - h.a[1]) - cutv.le(v)) / Math.max(1e-6, cutv.te(v) - cutv.le(v)), 0, 1); // ends: 翼素の両端での舵の割合（表示用）
          const hs = H.filter(h => h.a[1] < vm && h.b[1] > vm).map(h => ({ l: h.l, ends: [fr(h, v0), fr(h, v1)], frac: clamp(1 - (h.a[0] + (h.b[0] - h.a[0]) * (vm - h.a[1]) / (h.b[1] - h.a[1]) - c0) / ch, 0, 1) })).filter(h => h.frac > 0);
          if (p.mirror) { add(p, si, 1, nc, e(v0, g0, 1), e(v1, g1, 1), vm, hs); add(p, si, -1, nc, e(v1, g1, -1), e(v0, g0, -1), vm, hs.map(h => ({ ...h, ends: [h.ends[1], h.ends[0]] }))); } else add(p, si, 0, nc, e(v0, g0, 1), e(v1, g1, 1), vm, hs);
        }
      }
    });
    if (strips.reduce((n, q) => n + q.nc, 0) > 900) throw new Error('面の分割が多すぎます。輪郭の点や折り線を減らしてください');
    return strips;
  }

  // ------------------------------------------------------------------ 渦格子法
  // 単位循環の馬蹄渦（後流は -x 方向）が点 P に誘起する速度。e2 は渦核半径²
  function horseshoe(P, A, B, e2, out) {
    const k = 1 / (4 * Math.PI);
    const ax = P[0] - A[0], ay = P[1] - A[1], az = P[2] - A[2], bx = P[0] - B[0], by = P[1] - B[1], bz = P[2] - B[2];
    let x = 0, y = 0, z = 0;
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx, c2 = cx * cx + cy * cy + cz * cz;
    const lx = B[0] - A[0], ly = B[1] - A[1], lz = B[2] - A[2], l2 = lx * lx + ly * ly + lz * lz;
    const ra = Math.sqrt(ax * ax + ay * ay + az * az + e2), rb = Math.sqrt(bx * bx + by * by + bz * bz + e2);
    if (c2 > 1e-12 * l2 * l2) { // 束縛渦（自分自身の上では 0）
      const f = k / (c2 + e2 * l2) * (lx * (ax / ra - bx / rb) + ly * (ay / ra - by / rb) + lz * (az / ra - bz / rb));
      x += f * cx; y += f * cy; z += f * cz;
    }
    // 半無限後流渦: d=(-1,0,0), V = d×r / (4π r (r - d·r))
    if (by * by + bz * bz > 1e-14) { const f = k / (rb * (rb + bx)); y += f * bz; z -= f * by; }
    if (ay * ay + az * az > 1e-14) { const f = k / (ra * (ra + ax)); y -= f * az; z += f * ay; }
    out[0] = x; out[1] = y; out[2] = z;
  }

  function luFactor(A, n) {
    const p = new Int32Array(n);
    for (let k = 0; k < n; k++) {
      let m = k;
      for (let i = k + 1; i < n; i++) if (Math.abs(A[i * n + k]) > Math.abs(A[m * n + k])) m = i;
      p[k] = m;
      if (m !== k) for (let j = 0; j < n; j++) { const t = A[k * n + j]; A[k * n + j] = A[m * n + j]; A[m * n + j] = t; }
      const d = A[k * n + k];
      if (!(Math.abs(d) > 1e-300)) throw new Error('計算が特異になりました。形状を確認してください');
      for (let i = k + 1; i < n; i++) {
        const f = A[i * n + k] / d; A[i * n + k] = f;
        if (f !== 0) for (let j = k + 1; j < n; j++) A[i * n + j] -= f * A[k * n + j];
      }
    }
    return p;
  }
  function luSolve(A, p, b, n) {
    for (let k = 0; k < n; k++) { const t = b[k]; b[k] = b[p[k]]; b[p[k]] = t; }
    for (let i = 1; i < n; i++) { let s = b[i]; for (let j = 0; j < i; j++) s -= A[i * n + j] * b[j]; b[i] = s; }
    for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= A[i * n + j] * b[j]; b[i] = s / A[i * n + i]; }
    return b;
  }
  function invert(A, n) {
    const M = Float64Array.from(A), p = luFactor(M, n), R = new Float64Array(n * n);
    for (let c = 0; c < n; c++) { const b = new Float64Array(n); b[c] = 1; luSolve(M, p, b, n); for (let r = 0; r < n; r++) R[r * n + c] = b[r]; }
    return R;
  }

  function buildLattice(strips) {
    const pan = [];
    const at = (e, c, f) => [e[0] - c * f, e[1], e[2]], avg = (u, v) => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2, (u[2] + v[2]) / 2];
    strips.forEach((s, si) => {
      for (let k = 0; k < s.nc; k++) {
        const f1 = (k + 0.25) / s.nc, f3 = (k + 0.75) / s.nc, A = at(s.A, s.ca, f1), B = at(s.B, s.cb, f1);
        pan.push({ si, A, B, l: [B[0] - A[0], B[1] - A[1], B[2] - A[2]], m: avg(A, B), cp: avg(at(s.A, s.ca, f3), at(s.B, s.cb, f3)), xi: f3, surf: s.surf, w: s.w });
      }
    });
    const N = pan.length, A = new Float64Array(N * N), W = new Float64Array(N * N * 3), o = [0, 0, 0];
    for (let i = 0; i < N; i++) {
      const p = pan[i], n = strips[p.si].n0;
      for (let j = 0; j < N; j++) {
        const q = pan[j], e2 = p.surf === q.surf ? 0 : Math.pow(0.5 * Math.max(p.w, q.w), 2); // 異なる翼面の後流が近接するときの特異性を回避
        horseshoe(p.cp, q.A, q.B, e2, o); A[i * N + j] = o[0] * n[0] + o[1] * n[1] + o[2] * n[2];
        horseshoe(p.m, q.A, q.B, e2, o); const t = 3 * (i * N + j); W[t] = o[0]; W[t + 1] = o[1]; W[t + 2] = o[2];
      }
    }
    return { pan, N, piv: luFactor(A, N), LU: A, W };
  }

  // 6変数の2次形式 x_a x_b (a<=b) の添字
  const PK = Array.from({ length: 6 }, () => []);
  for (let a = 0, k = 0; a < 6; a++) for (let b = a; b < 6; b++) PK[a][b] = PK[b][a] = k++;

  // 舵の範囲に入る格子の割合（k 番目、前から）
  const flapShare = (frac, nc, k) => clamp(frac * nc - (nc - 1 - k), 0, 1);
  /* 粗い格子は小さい舵の効きを低く見積もる。2次元の格子と薄翼理論の効き τ=1-(θ-sinθ)/π の比で補正する */
  const flapMemo = new Map();
  function flapGain(frac, nc) {
    const key = nc + ':' + frac.toFixed(3); if (flapMemo.has(key)) return flapMemo.get(key);
    const A = new Float64Array(nc * nc); for (let i = 0; i < nc; i++) for (let j = 0; j < nc; j++) A[i * nc + j] = 1 / (i + 0.75 - j - 0.25);
    const B = invert(A, nc); let all = 0, fl = 0; for (let i = 0; i < nc; i++) for (let k = 0; k < nc; k++) { all += B[i * nc + k]; fl += B[i * nc + k] * flapShare(frac, nc, k); }
    const t = Math.acos(1 - 2 * (1 - frac)), g = frac > 0.999 ? 1 : (1 - (t - Math.sin(t)) / Math.PI) / (fl / all); if (flapMemo.size > 5000) flapMemo.clear(); flapMemo.set(key, g); return g;
  }

  /* 境界条件は x=(u,v,w,p,q,r) に線形、力は ρΓ×V なので x の2次形式になる。
   * 6個の基底解から翼素ごとの係数を作っておけば、任意の運動状態の揚力・誘導抗力・減衰を厳密かつ高速に評価できる。 */
  function panelAngle(s, xi) { // 格子1枚の面の角度。取付角 + キャンバー + 舵（後縁下げが正）
    let th = s.theta - 4 * s.camber * (1 - 2 * xi); for (const h of s.def) th += h.a * flapShare(h.frac, s.nc, Math.round(xi * s.nc - 0.75)) * flapGain(h.frac, s.nc); return th;
  }
  function solveLattice(L, strips) {
    const { pan, N, LU, piv, W } = L, g = [];
    const kin = (b, r) => { // 単位運動のとき点 r が感じる気流 = -(v + ω×r)
      const e = [0, 0, 0];
      if (b < 3) { e[b] = -1; return e; }
      e[b - 3] = 1; return cross(r, e);
    };
    for (let b = 0; b < 6; b++) {
      const rhs = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const s = strips[pan[i].si], xi = pan[i].xi;
        const th = panelAngle(s, xi), c = Math.cos(th);
        rhs[i] = -dot(kin(b, pan[i].cp), [-Math.sin(th), s.n0[1] * c, s.n0[2] * c]);
      }
      g.push(luSolve(LU, piv, rhs, N));
    }
    for (const s of strips) { s.T = new Float64Array(126); s.g = new Float64Array(6); }
    const V = [];
    for (let i = 0; i < N; i++) {
      const p = pan[i], s = strips[p.si];
      for (let b = 0; b < 6; b++) {
        const v = kin(b, p.m), gb = g[b];
        let x = v[0], y = v[1], z = v[2];
        for (let j = 0, t = 3 * i * N; j < N; j++, t += 3) { x += W[t] * gb[j]; y += W[t + 1] * gb[j]; z += W[t + 2] * gb[j]; }
        V[b] = [x, y, z]; s.g[b] += gb[i];
      }
      for (let b = 0; b < 6; b++) {
        const f = cross(V[b], p.l), m = cross(p.m, f);
        for (let a = 0; a < 6; a++) {
          const ga = g[a][i], k = PK[a][b];
          for (let c = 0; c < 3; c++) { s.T[c * 21 + k] += ga * f[c]; s.T[(c + 3) * 21 + k] += ga * m[c]; }
        }
      }
    }
    const T = new Float64Array(126);
    for (const s of strips) for (let k = 0; k < 126; k++) T[k] += s.T[k];
    return T;
  }

  // ------------------------------------------------------------------ 質量特性
  function massProps(d, strips) {
    const parts = [], MAT = k => ({ rho: d.density[k] || MATERIALS.kent.rho });
    const rod = (I, m, L, e) => { const k = m * L * L / 12; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) I[i * 3 + j] += k * ((i === j ? 1 : 0) - e[i] * e[j]); };
    for (const s of strips) {
      const o = s.p, m = s.area * o.thickness / 1000 * (o.profile === 'airfoil' ? 0.68 : 1) * MAT(o.material).rho;
      const I = new Float64Array(9); rod(I, m, s.c, [1, 0, 0]); rod(I, m, s.w, s.s);
      parts.push({ name: o.name, m, r: s.mid, I });
    }
    const box = (name, m, L, e, W, H, r) => { const I = new Float64Array(9); rod(I, m, L, e); rod(I, m, W, [0, 1, 0]); rod(I, m, H, [0, 0, 1]); if (m > 0) parts.push({ name, m, r, I }); };
    for (const f of d.parts) if (f.enabled && !isS(f)) for (const k of f.mirror ? [1, -1] : [1]) {
      const v = [f.from[0] - f.to[0], k * (f.to[1] - f.from[1]), f.from[2] - f.to[2]], L = Math.hypot(...v);
      box(f.name, L * f.width * f.height * 1e-9 * f.fill * MAT(f.material).rho, L / 1000, v.map(q => q / L), f.width / 1000, f.height / 1000, [-(f.from[0] + f.to[0]) / 2000, k * (f.from[1] + f.to[1]) / 2000, -(f.from[2] + f.to[2]) / 2000]);
    }
    const c = d.clips; box('クリップ', clipMass(d) / 1000, c.len / 1000, [1, 0, 0], 0, 0, [-(c.x + c.len / 2) / 1000, 0, -c.z / 1000]);
    for (const e of [{ ...d.ballast, name: 'その他のおもり' }, ...(d.extras || [])])
      if (e.mass > 0) parts.push({ name: e.name || '追加質量', m: e.mass / 1000, r: [-e.x / 1000, (e.y || 0) / 1000, -(e.z || 0) / 1000], I: new Float64Array(9) });
    let m = 0; const cg = [0, 0, 0], breakdown = {};
    for (const p of parts) { m += p.m; for (let i = 0; i < 3; i++) cg[i] += p.m * p.r[i]; breakdown[p.name] = (breakdown[p.name] || 0) + p.m * 1000; }
    if (!(m > 0)) throw new Error('質量がゼロです');
    for (let i = 0; i < 3; i++) cg[i] /= m;
    const I = new Float64Array(9);
    for (const p of parts) {
      const r = [p.r[0] - cg[0], p.r[1] - cg[1], p.r[2] - cg[2]], r2 = dot(r, r);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) I[i * 3 + j] += p.I[i * 3 + j] + p.m * ((i === j ? r2 : 0) - r[i] * r[j]);
    }
    if (d.measured.use) { // 実測値を優先し、慣性モーメントは質量比で補正
      if (!(d.measured.mass > 0)) throw new Error('実測質量は正の値にしてください');
      const k = d.measured.mass / 1000 / m; for (let i = 0; i < 9; i++) I[i] *= k;
      m = d.measured.mass / 1000; cg[0] = -d.measured.cg / 1000;
    }
    cg[0] -= (d.error.cg || 0) / 1000; // 重心の誤差（後ろが正、mm）
    return { m, cg, I, breakdown };
  }

  // ------------------------------------------------------------------ 機体モデル
  let cache = { key: null };
  function validate(d) {
    (function walk(o, p) {
      for (const k in o) {
        const v = o[k];
        if (v === null || (typeof v === 'number' && !isFinite(v))) throw new Error('数値でない、または空欄の入力があります（' + p + k + '）');
        if (typeof v === 'object') walk(v, p + k + '.');
      }
    })(d, '');
    const ids = new Set();
    for (const p of d.parts) {
      const no = m => { throw new Error(`${p.name}: ${m}`); }; if (ids.has(p.id)) no('部品の識別名が重複しています'); ids.add(p.id); if (!p.enabled) continue;
      if (!isS(p)) { if (!(p.width > 0 && p.height > 0 && p.fill >= 0)) no('幅と高さは正の値にしてください'); if (!(p.to[0] - p.from[0] > 0.5)) no('後端は前端より後ろにしてください'); continue; }
      if (!(p.thickness > 0)) no('板厚は正の値にしてください'); if (p.outline.length < 3) no('輪郭には3つ以上の点が必要です');
      for (const k of [...p.outline, ...p.lines.flatMap(l => [l.from, l.to])]) if (!Object.hasOwn(p.points, k)) no(`点 ${k} がありません`);
      if (new Set(p.outline).size !== p.outline.length) no('輪郭に同じ点が2回使われています');
      p.outline.forEach((k, i) => { const q = p.outline[(i + 1) % p.outline.length], A = p.points[k], B = p.points[q]; if (Math.hypot(A[0] - B[0], A[1] - B[1]) < 0.01) no(`点 ${k} と ${q} が同じ位置にあります`); });
      const [a, b] = vRange(p); if (!(b - a > 1)) no('外向きの長さが足りません'); if (p.mirror && a < -1e-6) no('左右対称の部品では、外向きの座標を 0 以上にしてください');
      for (const l of p.lines) {
        const A = p.points[l.from], B = p.points[l.to];
        if (l.type === 'fold' && Math.abs(A[1] - B[1]) > 0.05) no(`折り線 ${l.from}–${l.to} は前後方向にまっすぐ（外向きの値を同じに）してください`);
        if (l.type === 'hinge' && Math.abs(A[1] - B[1]) < 0.5) no(`舵の線 ${l.from}–${l.to} は左右方向に伸ばしてください`);
      }
    }
    if (!active(d, 'wing').some(isS)) throw new Error('役割が「主翼」の面が必要です');
    const c = d.clips; for (const k of ['small', 'large', 'jumbo']) if (!(c[k] >= 0 && Number.isInteger(c[k]))) throw new Error('クリップの本数は 0 以上の整数にしてください');
    if (!(c.len > 0 && c.mSmall >= 0 && c.mLarge >= 0 && c.mJumbo >= 0)) throw new Error('クリップの取付長さと質量を確認してください');
    if (Object.values(d.density).some(v => !(v > 0))) throw new Error('素材の密度は正の値にしてください');
    if (!(d.env.pressure > 100)) throw new Error('気圧を確認してください');
  }

  // ------------------------------------------------------------------ 翼素の特性（計算エンジンの選択）
  // 選べるエンジン。lowre11 は v1.1.0 で「低速実験 v1.1」と呼んでいたもの。前の「低速実験」（lowre）は選択肢から外し、動的失速の土台と比較の試験にだけ使う（保存ファイルの lowre は shared.js で lowre11 に読み替える）
  const ENGINES = { std: '標準', dyn: '動的失速', lowre11: '低速実験' };
  /* 動的失速エンジン: 翼素の性質は lowre と同じ。失速の割合を、その瞬間の揚力から決めずに、時間遅れのある状態として積分する
   * （Goman–Khrabrov 型の2段の遅れ）。翼素ごとに
   *   d(clf)/dt = (cl − clf) / (tauLag·c/V)   … 揚力の遅れ（はく離が始まるまでの遅れ）
   *   d(sg)/dt  = (sg静的(clf) − sg) / (tauSep·c/V) … はく離が広がる・付き直るまでの遅れ
   * 時定数は翼弦を気流が通り過ぎる時間 c/V の倍数。迎角が急に上がると失速が遅れ、下がると付き直りが遅れる。
   * 平板の前縁はく離に当てはまる実験値は見つかっていないため、初期値（tauSep 2, tauLag 3）は仮の値。実測合わせで推定する。
   * 両方 0 なら lowre と同じ。釣り合い・空力表・風洞など時間を含まない計算は、lowre と同じ静的な値を使う */
  const isLow = d => d.engine === 'lowre' || d.engine === 'dyn' || d.engine === 'lowre11';
  /* lowre: 薄い平板と円弧反り板の風洞試験に合わせた翼素の特性。
   * CD0, CLP: Okamoto & Ebina, Trans. JSASS 59(5), 2016 の Fig. 4–8 からの読み取り（二次元、Re 1,000–10,000、板厚 1.7%（平板）と 1%（反り板））
   * CLP と失速後は、NASA の Koning ほかが Fig. 12–17 に引用した Okamoto ほか 1996 と Laitone 1997（有限翼、Re 11,000–21,000）も見て決めた */
  const LR = {
    h: [0, 0.03, 0.06, 0.09, 0.12, 0.15], lnRe: [1e3, 2e3, 3e3, 5e3, 1e4].map(Math.log),
    CD0: [[0.101, 0.083, 0.070, 0.048, 0.036], [0.133, 0.081, 0.065, 0.055, 0.038], [0.142, 0.089, 0.078, 0.068, 0.061], [0.145, 0.106, 0.086, 0.083, 0.080], [0.147, 0.125, 0.109, 0.104, 0.099], [0.174, 0.139, 0.136, 0.129, 0.124]],
    keep: [0.53, 0.53, 0.58, 0.42, 0.27, 0.19], // 反りの揚力が薄翼理論の何倍になるか
    K: [0.145, 0.075, 0.04, 0.05, 0.06, 0.06],  // 揚力に応じた抗力 K(cl−cli)²
    CLP: [0.76, 1.0, 1.2, 1.38, 1.5, 1.6],     // 剥離が広がりはじめる揚力係数
  };
  const lrAt = (T, h) => { const u = Math.min(h / 0.03, T.length - 1), i = Math.min(Math.floor(u), T.length - 2), f = u - i; return Array.isArray(T[i]) ? T[i].map((a, j) => a + (T[i + 1][j] - a) * f) : T[i] + (T[i + 1] - T[i]) * f; };
  /* lowre11（低速実験）: lowre に、力のかかる前後位置（ピッチングモーメント）の実験値を加え、失速後の揚力を合わせ直したもの。
   * Okamoto & Ebina 2016 の Fig. 4（平板）, 5（反り 3%）, 6（12%）の点の座標を PDF の図形データから取り出し、Re 3,000–10,000 に合わせた。
   * 反り 6%, 9% は 3% と 12% の間を、Fig. 8 の最大揚力と有限翼の値（Okamoto ほか 1996）も見て補間した値。15% は 12% からの延長。どちらもモーメントの実験値はない。
   * 失速が進んだあとの力の位置の変わり方（0.15(1−cosα)）は、Li ほか, J. Fluid Mech. 937, A6, 2022 の平板の実測（迎角 90° まで）とも合う */
  const L11 = {
    CLP: [0.82, 1.2, 1.35, 1.4, 1.4, 1.5],         // はく離で揚力が頭打ちになる揚力係数
    CN: [0.775, 0.87, 1.0, 1.08, 1.15, 1.2],       // はく離後の垂直力係数（迎角とともに c90 へ近づく）
    K: [0.155, 0.082, 0.05, 0.05, 0.05, 0.06],     // 揚力に応じた抗力
    CLM: [0.63, 1.04, 1.2, 1.3, 1.35, 1.4],        // 力の位置が後ろへ動きはじめる揚力係数。揚力の頭打ちより先に起きる
    CM: [0, -0.057, -0.10, -0.14, -0.18, -0.20],   // はく離前の、25% 翼弦まわりのモーメント係数
    XCP: [0.096, 0.142, 0.155, 0.165, 0.171, 0.175], // はく離後の力の位置（25% 翼弦から後ろへ、翼弦に対する比）
  };
  function lowRe11(s, k) { // lowRe のあとに呼ぶ
    const h = Math.abs(s.camber0), up = s.camber0 >= 0, t = T => lrAt(T, h), L = s.lr, P = t(L11.CLP) * k, M = (h ? Math.max(0.35, 0.82 - 4 * h) : 0.82) * k, n = t(L11.CN) * k, nb = (0.775 - 2 * Math.min(h, 0.09)) * k, mp = t(L11.CLM) * k, mb = Math.max(0.3, 0.63 - 4 * h) * k, x = t(L11.XCP), K = t(L11.K), Kb = Math.max(K, 0.1);
    s.clP = up ? P : M; s.clN = up ? M : P; Object.assign(L, { kp: up ? K : Kb, kn: up ? Kb : K, np: up ? n : nb, nn: up ? nb : n });
    s.v11 = [up ? mp : mb, up ? mb : mp, (up ? 1 : -1) * t(L11.CM), -s.cli / 4, up ? x : L11.XCP[0], up ? L11.XCP[0] : x]; // cli/4: 渦格子法がすでに含む、反りのモーメント
  }
  function lowRe(s, k) { // s.camber を設定したあとに呼ぶ
    const h = Math.abs(s.camber), up = s.camber >= 0, K = lrAt(LR.K, h), P = lrAt(LR.CLP, h) * k, M = Math.max(0.35, 0.76 - 4 * h) * k, m = Math.min(h, 0.09);
    s.camber *= lrAt(LR.keep, h); s.cli = 4 * Math.PI * s.camber;
    s.lr = { cd0: lrAt(LR.CD0, h), dt: 0.2 * (s.tc - (h ? 0.01 : 0.017)), kp: up ? K : Math.max(K, 0.1), kn: up ? Math.max(K, 0.1) : K,
      np: (up ? 0.63 + 5.5 * m : 0.63 - 2 * m) * k, nn: (up ? 0.63 - 2 * m : 0.63 + 5.5 * m) * k, cp: 0.1 + 0.9 * m };
    s.clP = up ? P : M; s.clN = up ? M : P;
  }
  // 最小抗力。実験の範囲の外は層流摩擦の比で延長する。反りによる増分は、失速後は垂直力に含まれるので除く
  function lrCd0(P, o, Re, sg, cfRe) { // P[o…]: レイノルズ数ごとの最小抗力（PS.cd0 の並び）、続けて板厚の補正
    const T = LR.lnRe, n = T.length - 1, x = Math.log(Math.max(Re, 50)), at = i => (sg > 0 ? P[o + i] + (LR.CD0[0][i] - P[o + i]) * sg : P[o + i]);
    let c;
    if (x <= T[0]) c = at(0) * cfRe / CF_LO;
    else if (x >= T[n]) c = at(n) * cfRe / CF_HI;
    else {
      let i = 0; while (x > T[i + 1]) i++;
      const a = at(i); c = a + (at(i + 1) - a) * (x - T[i]) / (T[i + 1] - T[i]);
    }
    return Math.max(c + P[o + n + 1], 2 * cfRe);
  }

  /* 翼素の定数を1本の配列に詰めたもの（1翼素 PS.size 個）。空気力は1回の飛行で数千回計算するため、
   * オブジェクトをたどらずに読めるようにする */
  const PS = { x: 0, y: 1, z: 2, ny: 3, nz: 4, area: 5, c: 6, clP: 7, clN: 8, cli: 9, theta: 10, g: 11, low: 17, cdFric: 18, cdThick: 19, kp: 20, kn: 21, c90: 22, np: 23, nn: 24, cp: 25, main: 26, cd0: 27, v11: 33, mP: 34, mN: 35, cmA: 36, cmV: 37, xP: 38, xN: 39, ct: 40, st: 41, size: 42 };
  function packStrips(strips, ar) {
    const P = new Float64Array(strips.length * PS.size), forces = new Float64Array(strips.length * 126);
    strips.forEach((s, i) => {
      const L = s.lr, o = i * PS.size, k = (1 - s.suction) / (2 * Math.PI);
      P.set([...s.qc, s.n0[1], s.n0[2], s.area, s.c, s.clP, s.clN, s.cli, s.theta, ...s.g, L ? 1 : 0, s.ff, 0.2 * s.blunt * s.tc, L ? L.kp : k, L ? L.kn : k, 1.11 + 0.018 * ar[s.surf], L ? L.np : 0, L ? L.nn : 0, L ? L.cp : 0.1, s.main ? 1 : 0], o);
      if (L) P.set([...L.cd0, L.dt], o + PS.cd0);
      if (s.v11) P.set([1, ...s.v11, Math.cos(s.theta), Math.sin(s.theta)], o + PS.v11);
      forces.set(s.T, i * 126);
    });
    return { P, forces };
  }

  function buildVehicle(d, quality) {
    validate(d);
    const strips = buildStrips(d, quality), trimErr = d.cal.dTail + d.error.tail, hasTail = active(d, 'tail').length > 0;
    if (!strips.length) throw new Error('面の輪郭を確認してください');
    for (const s of strips) {
      const p = s.p, [v0, v1] = vRange(p), tip = Math.max(Math.abs(v0), Math.abs(v1)), side = s.part || Math.sign(s.mid[1]), thin = p.profile === 'plate';
      // suction: 前縁吸引力の回復率（薄い平板ほど前縁剥離で失われ、圧力抗力になる）
      s.camber = thin ? 0 : p.camber / 100; s.suction = thin ? 0.1 : p.profile === 'airfoil' ? 0.65 : 0.3; s.blunt = p.profile === 'airfoil' ? 0.15 : 1;
      s.theta = (p.place.incidence + p.twist * Math.abs(s.v) / tip + (s.main ? side * d.error.twistAsym / 2 : 0) + (p.role === 'tail' ? trimErr : 0)) * D2R;
      // 尾翼のない機体では、釣り合いの誤差を舵の角度に与える
      s.def = s.hinges.map(h => ({ frac: h.frac, a: ((s.part === -1 && h.l.mode === 'opposite' ? -h.l.angle : h.l.angle) + (hasTail || p.role !== 'wing' ? 0 : trimErr)) * D2R }));
      s.tc = p.thickness / 1000 / s.c;
      s.ff = 1 + 2 * s.tc + 60 * Math.pow(s.tc, 4);
      s.cli = 4 * Math.PI * s.camber; // 放物線キャンバーの理想揚力係数
      s.clP = (0.75 + 0.6 * s.cli) * d.cal.clMaxScale; s.clN = Math.max(0.3, 0.75 - 0.4 * s.cli) * d.cal.clMaxScale;
      s.lr = s.v11 = null; s.camber0 = s.camber;
      if (isLow(d) && p.profile !== 'airfoil') { lowRe(s, d.cal.clMaxScale); if (d.engine === 'lowre11') lowRe11(s, d.cal.clMaxScale); }
    }
    // 影響行列は平面形だけに依存する。取付角やキャンバーだけ変えた場合は使い回す
    const key = JSON.stringify(quality) + strips.map(s => [s.surf, s.nc, s.A, s.B, s.ca, s.cb].join()).join(';');
    if (cache.key !== key) cache = { key, L: buildLattice(strips) };
    const T = solveLattice(cache.L, strips), mass = massProps(d, strips), at = air(d.env);

    let S = 0, c2 = 0, span = 0;
    for (const s of strips) if (s.main) { const a = s.area * Math.abs(s.s[1]); S += a; c2 += a * s.c; span = Math.max(span, 2 * Math.abs(s.A[1]), 2 * Math.abs(s.B[1])); }
    const ref = { S, b: span, c: c2 / S, AR: span * span / S };
    if (!(S > 1e-6)) throw new Error('主翼が水平に近い面になっていません。傾きを確認してください');
    const ar = d.parts.map((p, i) => { // 面ごとのアスペクト比
      const q = strips.filter(s => s.surf === i); if (!q.length) return 1;
      if (p.role === 'wing') { let A = 0, b = 0; for (const s of q) { A += s.area * Math.abs(s.s[1]); b = Math.max(b, 2 * Math.abs(s.A[1]), 2 * Math.abs(s.B[1])); } if (A > 1e-6) return b * b / A; }
      const joined = p.mirror && Math.abs(p.place.y) < 1 && Math.cos(p.place.roll * D2R) > 0.3, [a, b] = vRange(p), L = (b - a) / 1000 * (joined ? 2 : 1), A = q.reduce((t, s) => t + s.area, 0) / (p.mirror && !joined ? 2 : 1);
      return L * L / A;
    });

    // 剛体 + 付加質量（翼素法線方向 ρπc²/4 と有限翼幅補正）
    const M6 = new Float64Array(36), cg = mass.cg;
    for (let i = 0; i < 3; i++) { M6[i * 7] = mass.m; for (let j = 0; j < 3; j++) M6[(i + 3) * 6 + j + 3] = mass.I[i * 3 + j]; }
    let added = 0;
    for (const s of strips) {
      const A = ar[s.surf], ma = at.rho * Math.PI / 4 * s.c * s.c * s.w * A / Math.sqrt(A * A + 1);
      const r = [s.mid[0] - cg[0], s.mid[1] - cg[1], s.mid[2] - cg[2]], j = [...s.n0, ...cross(r, s.n0)];
      added += ma * s.n0[2] * s.n0[2];
      for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) M6[a * 6 + b] += ma * j[a] * j[b];
    }
    const dyn = d.engine === 'dyn' && (d.cal.tauSep > 0.01 || d.cal.tauLag > 0.01) ? { sep: Math.max(0, d.cal.tauSep), lag: Math.max(0, d.cal.tauLag) } : null;
    return { d, strips, T, mass, air: at, ref, ar, added, Minv: invert(M6, 6), lattice: cache.L, fus: fuselageModel(d), dyn, live: null, pack: packStrips(strips, ar) };
  }

  function fuselageModel(d) { // 棒ごとの空気力モデル。主翼台は、いちばん長い胴体の摩擦と前面抵抗に加える
    const out = [], B = active(d, 'body'), M = active(d, 'mount'), main = mainBody(d), n = 8;
    for (const f of B.length ? B : M) for (const k of f.mirror ? [1, -1] : [1]) {
      const L = Math.hypot(f.to[0] - f.from[0], f.to[1] - f.from[1], f.to[2] - f.from[2]) / 1000, w = f.width / 1000, h = f.height / 1000, at = t => [-(f.from[0] + (f.to[0] - f.from[0]) * t) / 1000, k * (f.from[1] + (f.to[1] - f.from[1]) * t) / 1000, -(f.from[2] + (f.to[2] - f.from[2]) * t) / 1000], add = f === main ? M : [];
      out.push({ L, h, w, mid: at(0.5), dx: L / n, e: Array.from({ length: n }, (_, i) => at((i + 0.5) / n)), wet: 2 * (w + h) * L + add.reduce((s, o) => s + 2 * o.height / 1000 * (o.to[0] - o.from[0]) / 1000, 0),
        ff: 1 + 1.5 * Math.pow(Math.sqrt(w * h) / L, 1.5), vz: Math.PI / 4 * w * w * L, vy: Math.PI / 4 * h * h * L, front: 0.2 * (w * h + add.reduce((s, o) => s + o.height * o.width * 1e-6, 0)) });
    }
    return out;
  }

  function cf(Re) { // 平板摩擦係数（片面）。Re 5e5 未満は層流
    Re = Math.max(Re, 50);
    const lam = 1.328 / Math.sqrt(Re) + 2.3 / Re;
    return Re < 5e5 ? lam : Math.max(lam, 0.455 / Math.pow(Math.log10(Re), 2.58) - 1700 / Re);
  }

  const CF_LO = cf(1e3), CF_HI = cf(1e4);

  /* 重心まわりの空気力 [Fx,Fy,Fz,Mx,My,Mz]。
   * v: 重心の対気速度(機体軸), om: 角速度, h: 高度（null なら地面効果なし）, info: 内訳の書き込み先 */
  const X = new Float64Array(6), Q = new Float64Array(21);
  function aero(veh, v, om, h, out, info) {
    const { T, ref, mass, live } = veh, { P, forces } = veh.pack, n = veh.strips.length, cg = mass.cg, rho = veh.air.rho, mu = veh.air.mu, v0 = v[0], v1 = v[1], v2 = v[2], p = om[0], q = om[1], r = om[2];
    // 機首原点の速度 = v + ω×(0 - cg)
    const x0 = X[0] = v0 - (q * cg[2] - r * cg[1]), x1 = X[1] = v1 - (r * cg[0] - p * cg[2]), x2 = X[2] = v2 - (p * cg[1] - q * cg[0]);
    X[3] = p; X[4] = q; X[5] = r;
    const V = Math.sqrt(v0 * v0 + v1 * v1 + v2 * v2) + 1e-9;
    for (let a = 0, k = 0; a < 6; a++) for (let b = a; b < 6; b++) Q[k++] = rho * X[a] * X[b]; // 対角外の2倍は T 側で合算済み
    let F0 = quad(T, 0), F1 = quad(T, 21), F2 = quad(T, 42), F3 = quad(T, 63), F4 = quad(T, 84), F5 = quad(T, 105);
    let Di = -(F0 * v0 + F1 * v1 + F2 * v2) / V, stallA = 0, wingA = 0;
    const cs = veh.d.cal.cdScale, dy = veh.dyn, shift = veh.d.engine === 'lowre11' ? (veh.d.cal.cp || 0) / 100 : 0;
    for (let i = 0; i < n; i++) {
      const o = i * PS.size, cx = P[o], cy = P[o + 1], cz = P[o + 2], ny = P[o + 3], nz = P[o + 4], area = P[o + 5], c = P[o + 6], clP = P[o + 7], clN = P[o + 8], low = P[o + 17] === 1, main = P[o + 26] === 1, v11 = P[o + PS.v11] === 1, sw = v11 ? 0.12 : 0.06, g = o + PS.g;
      const vx = x0 + q * cz - r * cy, vy = x1 + r * cx - p * cz, vz = x2 + p * cy - q * cx;
      const un = -(vy * ny + vz * nz), Vs = Math.sqrt(vx * vx + un * un) + 1e-6, qS = 0.5 * rho * Vs * Vs * area;
      const cl = 2 * (P[g] * x0 + P[g + 1] * x1 + P[g + 2] * x2 + P[g + 3] * p + P[g + 4] * q + P[g + 5] * r) / (Vs * c);
      let sg;
      if (live) { // 動的失速: 状態 [clf, sg] を使い、その時間微分を書き込む
        // 時定数の下限 tauMin（ふつう 2ms）は、積分の刻み（4ms 以下）で発散しないため
        const a = live.from + 2 * i, clf = live.x[a], tc = c / Math.max(Vs, 0.3), lag = dy.lag > 0.01, sep = dy.sep > 0.01;
        live.dx[a] = lag ? (cl - clf) / Math.max(dy.lag * tc, live.tauMin) : 0; const cin = lag ? clf : cl;
        let tg = vx <= 0 ? 1 : 1 / (1 + Math.exp((clP - cin) / 0.06)) + 1 / (1 + Math.exp((clN + cin) / 0.06)); if (tg > 1) tg = 1;
        sg = sep ? Math.min(1, Math.max(0, live.x[a + 1])) : tg; live.dx[a + 1] = sep ? (tg - live.x[a + 1]) / Math.max(dy.sep * tc, live.tauMin) : 0;
        if (sg < 1e-3) sg = 0;
      } else if (vx <= 0) sg = 1;
      else {
        const a = (clP - cl) / sw, b = (clN + cl) / sw;
        if (a > 8 && b > 8) sg = 0; // 失速から遠ければ、下の式でも必ず 1e-3 未満になる
        else if (v11 && a > 5.3 && b > 5.3) sg = 0; // 1% 未満のはく離は 0 とみなす（段差が出ないよう、下の式で 1% ぶんずらす）
        else { sg = 1 / (1 + Math.exp(a)) + 1 / (1 + Math.exp(b)); if (v11) sg = (sg - 0.01) / 0.99; if (sg > 1) sg = 1; if (sg < 1e-3) sg = 0; }
      }
      const dcl = cl - P[o + 9], Re = rho * Vs * c / mu, cfRe = cf(Re);
      const cdf = low ? lrCd0(P, o + PS.cd0, Re, sg, cfRe) : 2 * cfRe * P[o + 18] + P[o + 19], cdp = (dcl < 0 ? P[o + 21] : P[o + 20]) * Math.min(dcl * dcl, 4);
      const cd = (cdf + (1 - sg) * cdp) * cs, D = 0.5 * rho * Vs * area * cd, dx = -D * vx, dY = -D * vy, dz = -D * vz;
      F0 += dx; F1 += dY; F2 += dz; F3 += cy * dz - cz * dY; F4 += cz * dx - cx * dz; F5 += cx * dY - cy * dx;
      if (sg > 0) { // 失速: 翼素の循環による力を除き、平板の垂直力に置き換える
        let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, s5 = 0;
        for (let j = 0, t = i * 126; j < 21; j++, t++) { const u = Q[j]; s0 += forces[t] * u; s1 += forces[t + 21] * u; s2 += forces[t + 42] * u; s3 += forces[t + 63] * u; s4 += forces[t + 84] * u; s5 += forces[t + 105] * u; } // 6成分を同時に足す（1成分ずつより速い）
        F0 -= sg * s0; F1 -= sg * s1; F2 -= sg * s2; F3 -= sg * s3; F4 -= sg * s4; F5 -= sg * s5;
        if (main) stallA += sg * area;
        if (!v11 || vx <= 0) {
          const al = Math.atan2(un, vx) + P[o + 10], sa = Math.sin(al), as = Math.abs(sa);
          const c90 = P[o + 22], n0 = sa < 0 ? P[o + 24] : P[o + 23]; // 低速では前縁から剥がれた流れが付き直し、失速後も揚力が残る
          const N = sg * qS * (low ? n0 * Math.tanh(sa / 0.08) + (c90 - n0) * sa : c90 * sa / (0.56 + 0.44 * as));
          const ax = cx - c * (vx < 0 ? 0.35 : P[o + 25] + 0.15 * as), fy = N * ny, fz = N * nz;
          F1 += fy; F2 += fz; F3 += cy * fz - cz * fy; F4 += cz * 0 - ax * fz; F5 += ax * fy - cy * 0;
        }
      }
      if (v11 && vx > 0) { // v1.1: 垂直力を実験の位置に置き、さらに偶力を加えて、25% 翼弦まわりのモーメントを実験値に合わせる
        const sa = (un * P[o + PS.ct] + vx * P[o + PS.st]) / Vs, ca = (vx * P[o + PS.ct] - un * P[o + PS.st]) / Vs, as = sa < 0 ? -sa : sa, n0 = sa < 0 ? P[o + 24] : P[o + 23];
        const cn = n0 * (as > 0.4 ? (sa < 0 ? -1 : 1) : Math.tanh(sa / 0.08)) + (P[o + 22] - n0) * sa * as, xc = P[o + (sa < 0 ? PS.xN : PS.xP)] + 0.15 * (1 - ca);
        const u = (P[o + PS.mP] - cl) / sw, w = (P[o + PS.mN] + cl) / sw; let m = (u > 12 ? 0 : 1 / (1 + Math.exp(u))) + (w > 12 ? 0 : 1 / (1 + Math.exp(w))); if (m > 1) m = 1;
        let cm = (1 - m) * P[o + PS.cmA] - (1 - sg) * P[o + PS.cmV] - m * cn * xc; // 垂直力を 25% 翼弦に置いたときに足すモーメント
        if (shift !== 0 && main) cm -= shift * ((1 - sg) * cl + sg * cn);
        const N = sg * qS * cn, fy = N * ny, fz = N * nz, t = qS * c * cm;
        F1 += fy; F2 += fz; F3 += cy * fz - cz * fy; F4 -= cx * fz + t * nz; F5 += cx * fy + t * ny;
      } else if (shift !== 0 && main && vx > 0) { // v1.1 でも翼型（厚みあり）の面は標準の式。位置のずれの補正だけを加える
        const sa = Math.sin(Math.atan2(un, vx) + P[o + 10]), t = -qS * c * shift * ((1 - sg) * cl + sg * P[o + 22] * sa / (0.56 + 0.44 * Math.abs(sa))); F4 -= t * nz; F5 += t * ny;
      }
      if (main) wingA += area;
      if (info && info.strips) { const s = veh.strips[i]; info.strips.push({ surf: s.surf, main: s.main, part: s.part, y: cy, z: -cz, c, cl: cl * (1 - sg), cd, Re, sg, load: 0.5 * rho * Vs * Vs * c * cl }); }
    }
    Di *= 1 - Math.min(1, stallA / wingA); // 失速した部分は循環を失うので、誘導抗力もその割合だけ除く
    if (h !== null && v0 > 0 && Di > 0) { // 地面効果: 誘導抗力を φ=(16h/b)²/(1+(16h/b)²) 倍に低減
      const t = Math.pow(16 * Math.max(h, 0.01) / ref.b, 2), g = Di / (1 + t) / V, fx = g * v0, fy = g * v1, fz = g * v2;
      F0 += fx; F1 += fy; F2 += fz; F3 += cg[1] * fz - cg[2] * fy; F4 += cg[2] * fx - cg[0] * fz; F5 += cg[0] * fy - cg[1] * fx;
    }
    for (const f of veh.fus) {
      const D = 0.5 * rho * V * cs * (f.wet * cf(rho * V * f.L / mu) * f.ff + f.front), b = f.mid, fx = -D * v0, fy = -D * v1, fz = -D * v2;
      F0 += fx; F1 += fy; F2 += fz; F3 += b[1] * fz - b[2] * fy; F4 += b[2] * fx - b[0] * fz; F5 += b[0] * fy - b[1] * fx;
      for (const e of f.e) { // 横流れ抗力
        const vy = x1 + r * e[0] - p * e[2], vz = x2 + p * e[1] - q * e[0], t = -0.5 * rho * 1.2 * Math.sqrt(vy * vy + vz * vz) * f.dx, ey = t * f.h * vy, ez = t * f.w * vz;
        F1 += ey; F2 += ez; F3 += e[1] * ez - e[2] * ey; F4 += e[2] * 0 - e[0] * ez; F5 += e[0] * ey - e[1] * 0;
      }
      F4 += rho * x0 * (x2 + p * b[1] - q * b[0]) * f.vz; F5 -= rho * x0 * (x1 + r * b[0]) * f.vy; // Munk モーメント（不安定化）
    }
    out[0] = F0; out[1] = F1; out[2] = F2; // モーメントは機首 → 重心へ移す
    out[3] = F3 - (cg[1] * F2 - cg[2] * F1); out[4] = F4 - (cg[2] * F0 - cg[0] * F2); out[5] = F5 - (cg[0] * F1 - cg[1] * F0);
    if (info) { info.Di = Di; info.stall = stallA / wingA; }
    return out;
  }
  function quad(T, o) { // 2次形式 Σ T[o+j] Q[j]（21 項）
    let s = 0; for (let j = 0; j < 21; j++) s += T[o + j] * Q[j]; return s;
  }

  /* 風洞: 機体を固定し、対気速度 v（機体軸）の一様な風を当てたときの流れ。失速した翼素は、その割合だけ渦を弱める。
   * velocity(点, out): その点の気流。cp(翼素番号, 翼弦位置): 上下面の圧力差の係数（上面側が低圧なら正）
   * core: 渦核の大きさ（格子の弦長に対する比）。線の近くで速度が発散するのを防ぐ
   * drift: 後縁から後ろの渦を風下へ伸ばす。力の計算では機体の軸に沿って伸ばしており、遠い後方ではその位置のずれが目立つため */
  function tunnel(veh, v, core = 0.5, drift = true) {
    const { pan, N, LU, piv } = veh.lattice, S = veh.strips, rhs = new Float64Array(N), F = [0, 0, 0, 0, 0, 0], info = { strips: [] }, V = Math.hypot(...v);
    aero(veh, v, [0, 0, 0], null, F, info);
    for (let i = 0; i < N; i++) { const s = S[pan[i].si], th = panelAngle(s, pan[i].xi), c = Math.cos(th); rhs[i] = dot(v, [-Math.sin(th), s.n0[1] * c, s.n0[2] * c]); }
    const gam = luSolve(LU, piv, rhs, N), first = []; pan.forEach((p, i) => { if (first[p.si] === undefined) first[p.si] = i; gam[i] *= 1 - info.strips[p.si].sg; });
    const e2 = pan.map(p => Math.pow(core * S[p.si].c / S[p.si].nc, 2)), o = [0, 0, 0];
    const f = v.map(x => x / V), k = Math.hypot(f[0], f[1]) || 1, R = [f, [-f[1] / k, f[0] / k, 0]]; R.push(cross(R[0], R[1])); // 風の軸（x が風上）
    const rot = p => R.map(a => dot(a, p)), wake = drift ? S.map((s, i) => { const A = [s.A[0] - s.ca, s.A[1], s.A[2]], B = [s.B[0] - s.cb, s.B[1], s.B[2]]; let g = 0; for (let j = 0; j < s.nc; j++) g += gam[first[i] + j]; return { A, B, a: rot(A), b: rot(B), g, e2: e2[first[i]] }; }) : [];
    return { F, info, stall: info.stall, gam, velocity(r, out) { let x = -v[0], y = -v[1], z = -v[2]; for (let j = 0; j < N; j++) { const g = gam[j]; if (g === 0) continue; horseshoe(r, pan[j].A, pan[j].B, e2[j], o); x += g * o[0]; y += g * o[1]; z += g * o[2]; }
      if (wake.length) { const q = rot(r); for (const w of wake) { if (w.g === 0) continue; horseshoe(r, w.A, w.B, w.e2, o); x -= w.g * o[0]; y -= w.g * o[1]; z -= w.g * o[2]; horseshoe(q, w.a, w.b, w.e2, o); x += w.g * (R[0][0] * o[0] + R[1][0] * o[1] + R[2][0] * o[2]); y += w.g * (R[0][1] * o[0] + R[1][1] * o[1] + R[2][1] * o[2]); z += w.g * (R[0][2] * o[0] + R[1][2] * o[1] + R[2][2] * o[2]); } }
      out[0] = x; out[1] = y; out[2] = z; return out; },
      cp(si, m) { const s = S[si], k = Math.min(s.nc - 1, Math.floor(m * s.nc)); return 2 * gam[first[si] + k] / (V * s.c / s.nc); } };
  }

  // ------------------------------------------------------------------ 縦の静的特性
  function coeffs(veh, aDeg, V) {
    const a = aDeg * D2R, ca = Math.cos(a), sa = Math.sin(a), F = [0, 0, 0, 0, 0, 0], info = {};
    aero(veh, [V * ca, 0, V * sa], [0, 0, 0], null, F, info);
    const qS = 0.5 * veh.air.rho * V * V * veh.ref.S;
    const CL = (F[0] * sa - F[2] * ca) / qS, CD = -(F[0] * ca + F[2] * sa) / qS;
    return { alpha: aDeg, V, CL, CD, CDi: info.Di / qS, CDv: CD - info.Di / qS, Cm: F[4] / (qS * veh.ref.c), stall: info.stall };
  }
  function steady(veh, aDeg) { // 迎角を与えたときの定常滑空（速度は Re 依存のため反復）
    let V = 5, c;
    for (let i = 0; i < 10; i++) {
      c = coeffs(veh, aDeg, V);
      const n = clamp(Math.sqrt(veh.mass.m * G / (0.5 * veh.air.rho * veh.ref.S * Math.hypot(c.CL, c.CD))), 0.3, 60), done = Math.abs(n - V) < 1e-6;
      V = n; if (done) break;
    }
    const gam = Math.atan2(c.CD, c.CL);
    return { ...c, V, LD: c.CL / c.CD, sink: V * Math.sin(gam), gamma: -gam / D2R };
  }
  function polar(veh, a0 = -6, a1 = 16, da = 0.5) { const r = []; for (let a = a0; a <= a1 + 1e-9; a += da) r.push(steady(veh, a)); return r; }
  const TRIM_MAX = 25; // 低アスペクト比の全翼機は 18° 前後で釣り合うことがあるので、余裕を持って探す
  function findTrim(veh) { // Cm=0 かつ復元方向（dCm/dα<0）かつ揚力が正の点
    let prev = null;
    for (let a = -8; a <= TRIM_MAX; a++) {
      const c = steady(veh, a);
      if (prev && prev.Cm > 0 && c.Cm <= 0) {
        let lo = a - 1, hi = a;
        for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (steady(veh, m).Cm > 0) lo = m; else hi = m; }
        const t = steady(veh, (lo + hi) / 2); if (t.CL > 0.02) return t;
      }
      prev = c;
    }
    return null;
  }
  function neutralPoint(veh, aDeg, V) {
    const a = coeffs(veh, aDeg - 0.5, V), b = coeffs(veh, aDeg + 0.5, V), dm = (b.Cm - a.Cm) / (b.CL - a.CL);
    return { sm: -dm * 100, xnp: (-veh.mass.cg[0] - dm * veh.ref.c) * 1000 };
  }

  // 安定余裕は失速前の値で評価する（釣り合い点が失速域なら、失速しない迎角 0°まわりを使う）
  const staticMargin = (veh, trim) => trim && trim.stall < 0.05 ? neutralPoint(veh, trim.alpha, trim.V) : neutralPoint(veh, 0, trim ? trim.V : 4);

  // ------------------------------------------------------------------ 運動方程式
  // gB: 機体軸の重力加速度, va: 対気速度。out = [u̇,v̇,ẇ,ṗ,q̇,ṙ, 荷重倍数]
  const FA = new Float64Array(6), RA = new Float64Array(6);
  function accel(veh, v, om, gB, va, h, out) {
    const { m, I } = veh.mass, Mi = veh.Minv, F = aero(veh, va, om, h, FA, null), R = RA, p = om[0], q = om[1], r = om[2];
    const h0 = I[0] * p + I[1] * q + I[2] * r, h1 = I[3] * p + I[4] * q + I[5] * r, h2 = I[6] * p + I[7] * q + I[8] * r;
    R[0] = F[0] + m * (gB[0] - (q * v[2] - r * v[1])); R[1] = F[1] + m * (gB[1] - (r * v[0] - p * v[2])); R[2] = F[2] + m * (gB[2] - (p * v[1] - q * v[0]));
    R[3] = F[3] - (q * h2 - r * h1); R[4] = F[4] - (r * h0 - p * h2); R[5] = F[5] - (p * h1 - q * h0);
    for (let i = 0; i < 6; i++) { let s = 0; for (let j = 0; j < 6; j++) s += Mi[i * 6 + j] * R[j]; out[i] = s; }
    out[6] = -F[2] / (m * G);
    return out;
  }

  function polyRoots(c) { // c[0]λ^n + ... + c[n] の根（Durand–Kerner）
    const n = c.length - 1, sc = Math.pow(Math.abs(c[n]), 1 / n) || 1, a = c.map((x, i) => x / c[0] / Math.pow(sc, i));
    const z = Array.from({ length: n }, (_, k) => { const t = 2 * Math.PI * k / n + 0.4; return [1.1 * Math.cos(t), 1.1 * Math.sin(t)]; });
    const mul = (p, q) => [p[0] * q[0] - p[1] * q[1], p[0] * q[1] + p[1] * q[0]];
    for (let it = 0; it < 2000; it++) {
      let e = 0;
      for (let i = 0; i < n; i++) {
        let p = [1, 0], q = [1, 0];
        for (let k = 1; k <= n; k++) { p = mul(p, z[i]); p[0] += a[k]; }
        for (let j = 0; j < n; j++) if (j !== i) q = mul(q, [z[i][0] - z[j][0], z[i][1] - z[j][1]]);
        const m = q[0] * q[0] + q[1] * q[1] || 1e-300, d = [(p[0] * q[0] + p[1] * q[1]) / m, (p[1] * q[0] - p[0] * q[1]) / m];
        z[i] = [z[i][0] - d[0], z[i][1] - d[1]]; e = Math.max(e, Math.hypot(...d) / (Math.hypot(...z[i]) + 1e-12));
      }
      if (e < 1e-13) break;
    }
    return z.map(r => [r[0] * sc, Math.abs(r[1]) < 1e-6 * Math.hypot(...r) ? 0 : r[1] * sc]);
  }
  function eig(A, n) { // 特性多項式（Faddeev–LeVerrier）→ 根
    let M = new Float64Array(n * n); const c = [1];
    for (let k = 1; k <= n; k++) {
      const B = Float64Array.from(M); for (let i = 0; i < n; i++) B[i * n + i] += c[k - 1];
      M = new Float64Array(n * n);
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let l = 0; l < n; l++) M[i * n + j] += A[i * n + l] * B[l * n + j];
      let tr = 0; for (let i = 0; i < n; i++) tr += M[i * n + i];
      c.push(-tr / k);
    }
    return polyRoots(c);
  }

  function modes(veh, trim) { // 釣り合い滑空まわりの微小擾乱の固有値
    const a = trim.alpha * D2R, x0 = [trim.V * Math.cos(a), 0, trim.V * Math.sin(a), 0, 0, 0, 0, a + trim.gamma * D2R];
    const f = x => {
      const ph = x[6], th = x[7], g = [-G * Math.sin(th), G * Math.sin(ph) * Math.cos(th), G * Math.cos(ph) * Math.cos(th)], o = new Array(8), v = [x[0], x[1], x[2]];
      accel(veh, v, [x[3], x[4], x[5]], g, v, null, o);
      o[6] = x[3] + Math.tan(th) * (x[4] * Math.sin(ph) + x[5] * Math.cos(ph)); o[7] = x[4] * Math.cos(ph) - x[5] * Math.sin(ph);
      return o;
    };
    const J = idx => {
      const n = idx.length, A = new Float64Array(n * n);
      idx.forEach((c, j) => {
        const e = c < 3 ? 1e-3 * trim.V : c < 6 ? 1e-2 : 1e-4, p = x0.slice(), q = x0.slice(); p[c] += e; q[c] -= e;
        const fp = f(p), fq = f(q); idx.forEach((r, i) => { A[i * n + j] = (fp[r] - fq[r]) / (2 * e); });
      });
      return eig(A, n).filter(r => r[1] >= 0).map(r => {
        const w = Math.hypot(...r); return { re: r[0], im: r[1], wn: w, zeta: -r[0] / w, period: r[1] ? 2 * Math.PI / r[1] : null, t2: Math.LN2 / Math.abs(r[0]), stable: r[0] < 0 };
      }).sort((p, q) => q.wn - p.wn);
    };
    const lon = J([0, 2, 4, 7]), lat = J([1, 3, 5, 6]);
    const osc = lon.filter(r => r.im);
    lon.forEach(r => { r.name = !r.im ? (r.stable ? '非振動（減衰）' : '非振動（発散）') : osc.length > 1 ? (r === osc[0] ? '短周期' : '長周期（フゴイド）') : r.wn > 3 * G / trim.V ? '短周期' : '長周期（フゴイド）'; });
    const re = lat.filter(r => !r.im);
    lat.forEach(r => { r.name = !r.im ? (r === re[0] && re.length > 1 ? 'ロール収束' : 'スパイラル') : re.length ? 'ダッチロール' : r === lat[0] ? 'ダッチロール' : 'ロール・スパイラル連成'; });
    return { lon, lat };
  }

  function derivatives(veh, trim) { // 機体軸の安定微係数。p,r は b/2V、q は c/2V で無次元化
    const a = trim.alpha * D2R, V = trim.V, { S, b, c } = veh.ref, qS = 0.5 * veh.air.rho * V * V * S, e = 0.01, r = {};
    const f = (al, be, w) => aero(veh, [V * Math.cos(al) * Math.cos(be), V * Math.sin(be), V * Math.sin(al) * Math.cos(be)], w, null, [0, 0, 0, 0, 0, 0], null);
    const pair = (p, m) => (i, l) => (p[i] - m[i]) / (2 * e) / (qS * l), kb = 2 * V / b * e, kc = 2 * V / c * e, O = [0, 0, 0];
    let D = pair(f(a + e, 0, O), f(a - e, 0, O)); r.CLa = -D(2, 1); r.Cma = D(4, c);
    D = pair(f(a, 0, [0, kc, 0]), f(a, 0, [0, -kc, 0])); r.Cmq = D(4, c);
    D = pair(f(a, e, O), f(a, -e, O)); r.CYb = D(1, 1); r.Clb = D(3, b); r.Cnb = D(5, b);
    D = pair(f(a, 0, [kb, 0, 0]), f(a, 0, [-kb, 0, 0])); r.Clp = D(3, b); r.Cnp = D(5, b);
    D = pair(f(a, 0, [0, 0, kb]), f(a, 0, [0, 0, -kb])); r.Clr = D(3, b); r.Cnr = D(5, b);
    return r;
  }

  // ------------------------------------------------------------------ 飛行シミュレーション（6自由度）
  function launchSpeed(L, m, cal) {
    if (L.mode === 'drop') return 0; // 静止状態から投下
    const V = L.mode === 'rubber' ? Math.sqrt(L.eff * L.rubberK * L.stretch * L.stretch / (m + L.mEff / 1000)) : L.V;
    return V * cal.vScale;
  }
  const rot = s => { // クォータニオン → 機体軸から地面軸への回転行列
    const a = s[3], b = s[4], c = s[5], e = s[6];
    return [a * a + b * b - c * c - e * e, 2 * (b * c - a * e), 2 * (b * e + a * c), 2 * (b * c + a * e), a * a - b * b + c * c - e * e, 2 * (c * e - a * b), 2 * (b * e - a * c), 2 * (c * e + a * b), a * a - b * b - c * c + e * e];
  };
  const CALM = [0, 0, 0], toBody = (R, v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];

  function simulate(veh, opt = {}) {
    const { d, mass } = veh, L = d.launch, E = d.env, V0 = launchSpeed(L, mass.m, d.cal), el = L.elev * D2R, hd = L.heading * D2R, C = Math.cos, S = Math.sin;
    const th = (el + (L.mode === 'drop' ? 0 : L.alpha * D2R)) / 2, // 投下では投下角度がそのまま機体の姿勢角
      ph = L.bank * D2R / 2, ps = (hd + L.beta * D2R) / 2;
    const nd = veh.dyn ? 2 * veh.strips.length : 0, NS = 13 + nd;
    let s = new Float64Array(NS); // x,y,z | q0..q3 | u,v,w | p,q,r | 動的失速の状態 [clf, sg] × 翼素
    // 動的失速の状態は、はく離のない流れから始める（静止から放した直後は、はく離が育つ前の流れ。状態は 0 のまま）
    s[2] = -Math.max(L.height, 0.01);
    s[3] = C(ph) * C(th) * C(ps) + S(ph) * S(th) * S(ps); s[4] = S(ph) * C(th) * C(ps) - C(ph) * S(th) * S(ps);
    s[5] = C(ph) * S(th) * C(ps) + S(ph) * C(th) * S(ps); s[6] = C(ph) * C(th) * S(ps) - S(ph) * S(th) * C(ps);
    s.set(toBody(rot(s), [V0 * C(el) * C(hd), V0 * C(el) * S(hd), -V0 * S(el)]), 7);
    s[11] = L.rate * D2R; if (opt.omega) s.set(opt.omega, 10);
    // 風は高さ 2m の値と、べき法則の高度分布。windDir=0 は追い風、180 は向かい風、90 は右への風
    const wx = E.wind * C(E.windDir * D2R), wy = E.wind * S(E.windDir * D2R);
    const wind = h => { const k = E.wind ? Math.pow(Math.max(h, 0.05) / 2, E.shear) : 0; return [wx * k, wy * k, 0]; };
    const ac = new Float64Array(7), v = new Float64Array(3), w = new Float64Array(3), va = new Float64Array(3), g = new Float64Array(3), live = nd ? { x: null, dx: null, from: 13, tauMin: 0.002 } : null; // 使い回す作業用の配列
    const f = (s, o) => { // 状態 s の時間微分を o に書く
      const R = rot(s), W = E.wind ? toBody(R, wind(-s[2])) : CALM; for (let i = 0; i < 3; i++) { v[i] = s[7 + i]; w[i] = s[10 + i]; va[i] = v[i] - W[i]; g[i] = R[6 + i] * G; }
      if (opt.noAero) { // 検証用: 空気力なしの剛体運動
        const I = mass.I, H = [0, 1, 2].map(i => I[i * 3] * w[0] + I[i * 3 + 1] * w[1] + I[i * 3 + 2] * w[2]), a = cross(w, v), t = cross(w, H), Ii = invert(I, 3);
        for (let i = 0; i < 3; i++) { ac[i] = g[i] - a[i]; ac[i + 3] = -(Ii[i * 3] * t[0] + Ii[i * 3 + 1] * t[1] + Ii[i * 3 + 2] * t[2]); }
      } else { if (nd) { live.x = s; live.dx = o; } veh.live = live; try { accel(veh, v, w, g, va, -s[2], ac); } finally { veh.live = null; } }
      for (let i = 0; i < 3; i++) o[i] = R[i * 3] * v[0] + R[i * 3 + 1] * v[1] + R[i * 3 + 2] * v[2];
      o[3] = 0.5 * (-s[4] * w[0] - s[5] * w[1] - s[6] * w[2]); o[4] = 0.5 * (s[3] * w[0] + s[5] * w[2] - s[6] * w[1]);
      o[5] = 0.5 * (s[3] * w[1] - s[4] * w[2] + s[6] * w[0]); o[6] = 0.5 * (s[3] * w[2] + s[4] * w[1] - s[5] * w[0]);
      for (let i = 0; i < 6; i++) o[7 + i] = ac[i];
      return o;
    };
    const stallNow = (s, va) => { const inf = {}; veh.live = nd ? { x: s, dx: new Float64Array(NS), from: 13, tauMin: 0.002 } : null; try { aero(veh, va, [s[10], s[11], s[12]], -s[2], [0, 0, 0, 0, 0, 0], inf); } finally { veh.live = null; } return inf.stall; }; // 主翼のうち失速した面積の割合
    const track = [], rec = (s, t) => {
      f(s, K[4]); const R = rot(s), W = toBody(R, wind(-s[2])), u = s[7] - W[0], v = s[8] - W[1], w = s[9] - W[2], V = Math.hypot(u, v, w);
      track.push({ t, x: s[0], y: s[1], h: -s[2], V, alpha: Math.atan2(w, u) / D2R, beta: Math.asin(clamp(v / (V || 1), -1, 1)) / D2R,
        theta: Math.asin(clamp(-R[6], -1, 1)) / D2R, phi: Math.atan2(R[7], R[8]) / D2R, psi: Math.atan2(R[3], R[0]) / D2R, n: ac[6], p: s[10], q: s[11], r: s[12], R, stall: stallNow(s, [u, v, w]) });
    };
    // 最も低い機体端点の高さ（検証用の剛体運動では重心で判定）
    const cg = mass.cg, pts = opt.noAero ? [[0, 0, 0]] : extents(d).pts.map(p => [-p[0] / 1000 - cg[0], p[1] / 1000 - cg[1], -p[2] / 1000 - cg[2]]);
    const low = s => { if (-s[2] > 0.3) return -s[2]; const R = rot(s); let m = -1 / 0; for (const p of pts) m = Math.max(m, R[6] * p[0] + R[7] * p[1] + R[8] * p[2]); return -s[2] - m; };
    // coarse は最適化の探索用。刻みを2倍にする（飛距離の差は、標準・低速実験で 1mm、動的失速で数 cm まで）。結果の表示や検証には使わない
    const base = opt.dt || Math.min(0.004, 0.03 / Math.max(4, Math.sqrt(V0 * V0 + 2 * G * L.height) * 0.8)) * (opt.coarse ? 2 : 1), tMax = opt.tMax || 30, every = opt.every || 0.02;
    if (live) live.tauMin = Math.max(0.002, base / 2.5);
    const K = Array.from({ length: 5 }, () => new Float64Array(NS)), tmp = new Float64Array(NS); let spare = new Float64Array(NS); // K: 各段の時間微分（最後は記録用）
    const step = (s, k, dt) => { for (let i = 0; i < NS; i++) tmp[i] = s[i] + dt * k[i]; return tmp; };
    const rk4 = (s, dt, o) => { // K[0] に f(s) が入っている前提で、dt 後の状態を o に書く
      const [k1, k2, k3, k4] = K; f(step(s, k1, dt / 2), k2); f(step(s, k2, dt / 2), k3); f(step(s, k3, dt), k4);
      for (let i = 0; i < NS; i++) o[i] = s[i] + dt / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
      const q = Math.hypot(o[3], o[4], o[5], o[6]); for (let i = 3; i < 7; i++) o[i] /= q;
      return o;
    };
    if (low(s) <= 0) throw new Error('投下高さが低すぎて、離す前に機体が地面に触れます');
    let t = 0, hMax = -s[2], nMax = 0, next = 0, end = 'timeout';
    while (t < tMax) {
      if (!opt.lite && t >= next - 1e-9) { rec(s, t); next += every; }
      const dt = Math.min(base, 0.3 / (Math.hypot(s[10], s[11], s[12]) + 1e-9)); // 高速回転時は刻みを細かくする
      f(s, K[0]); nMax = Math.max(nMax, Math.abs(ac[6]));
      const nw = rk4(s, dt, spare);
      if (!isFinite(nw[3] + nw[0] + nw[7] + nw[10]) || Math.hypot(nw[10], nw[11], nw[12]) > 1e4) { end = 'diverged'; break; }
      const top = E.ceiling > 0 && -nw[2] >= E.ceiling;
      const l1 = low(nw);
      if (l1 <= 0 || top) {
        const k = clamp(top ? (E.ceiling + s[2]) / (s[2] - nw[2]) : low(s) / (low(s) - l1 || 1), 0, 1);
        s = rk4(s, k * dt, new Float64Array(NS)); // 接地時刻まで端数ぶん積分する
        t += k * dt; end = top ? 'ceiling' : 'ground'; break;
      }
      spare = s; s = nw; t += dt; hMax = Math.max(hMax, -s[2]);
    }
    const bad = end === 'diverged';
    if (!opt.lite && !bad) rec(s, t);
    return { distance: bad ? 0 : s[0], lateral: bad ? 0 : s[1], straight: bad ? 0 : Math.hypot(s[0], s[1]), time: t, hMax, nMax, V0, end, track, state: s };
  }

  // ------------------------------------------------------------------ 主翼の強度（片持ち梁）
  function structure(veh, trim, n) {
    const area = new Map(); for (const s of veh.strips) if (s.main) area.set(s.p, (area.get(s.p) || 0) + s.area);
    const w = [...area].sort((a, b) => b[1] - a[1])[0][0], mat = MATERIALS[w.material] || MATERIALS.kent, info = { strips: [] }, a = trim.alpha * D2R;
    aero(veh, [trim.V * Math.cos(a), 0, trim.V * Math.sin(a)], [0, 0, 0], null, [0, 0, 0, 0, 0, 0], info);
    const st = []; veh.strips.forEach((s, i) => { if (s.p === w && (s.part === 1 || (!s.part && s.mid[1] > 0))) st.push({ y: s.qc[1], w: s.w, c: s.c, L: info.strips[i].load * s.w * n }); });
    st.sort((p, q) => p.y - q.y);
    const t = w.thickness / 1000, cam = w.profile === 'plate' ? 0 : w.camber / 100;
    let sMax = 0, slope = 0, defl = 0, root = 0;
    st.forEach((s, i) => {
      let M = 0; for (let j = i; j < st.length; j++) M += st[j].L * (st[j].y - (s.y - s.w / 2));
      const f = cam * s.c; // 断面2次モーメント: 湾曲した薄板は反りで剛性が増す
      const I = (w.profile === 'airfoil' ? 0.55 : 1) * s.c * t * t * t / 12 + s.c * t * f * f * 4 / 45, ym = f * 2 / 3 + t / 2;
      if (!i) root = M; sMax = Math.max(sMax, Math.abs(M * ym / I));
      slope += M / (mat.E * 1e9 * I) * s.w; defl += slope * s.w;
    });
    return { n, rootMoment: root, stress: sMax / 1e6, allow: mat.sigma, safety: mat.sigma * 1e6 / sMax, deflection: Math.abs(defl) * 1000 };
  }

  // ------------------------------------------------------------------ まとめ
  // 機体の端点を列挙し、最も離れた2点間の距離を求める（板厚と翼の反りは含まない）
  function extents(d) {
    const P = [], add = (n, x, y, z) => P.push({ n, p: [x, y, z] });
    for (const p of d.parts) {
      if (!p.enabled) continue; const both = (n, x, y, z) => { if (!p.mirror || Math.abs(y) < 1e-6) return add(n, x, y, z); add('右' + n, x, y, z); add('左' + n, x, -y, z); };
      if (isS(p)) {
        const at = frame(p), [v0, v1] = vRange(p), tip = Math.max(Math.abs(v0), Math.abs(v1)), si = Math.sin(p.place.incidence * D2R), co = Math.cos(p.place.incidence * D2R);
        for (const k of p.outline) { const [u, v] = p.points[k], g = at(v), n = -u * si - (u - chordAt(p, v)[0]) * Math.sin(p.twist * Math.abs(v) / tip * D2R), a = g.roll * D2R; both(`${p.name}の点${k}`, p.place.x + u * co, p.place.y + g.y - n * Math.sin(a), p.place.z + g.z + n * Math.cos(a)); }
      } else if (p.role === 'body') for (const [e, n] of [[p.from, '前端'], [p.to, '後端']]) for (const y of [-1, 1]) for (const z of [-1, 1]) both(p.name + n, e[0], e[1] + y * p.width / 2, e[2] + z * p.height / 2);
    }
    const c = d.clips; if (clipMass(d) > 0) { add('クリップ前端', c.x, 0, c.z); add('クリップ後端', c.x + c.len, 0, c.z); }
    let dist = 0, a = P[0], b = P[0];
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { const p = P[i].p, q = P[j].p, D = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (D > dist + 1e-9) { dist = D; a = P[i]; b = P[j]; } }
    const r = k => { const u = P.map(o => o.p[k]); return Math.max(...u) - Math.min(...u); };
    return { dist, a, b, length: r(0), span: r(1), pts: P.map(o => o.p) };
  }
  function summary(d, quality) {
    const veh = buildVehicle(d, quality), trim = findTrim(veh), np = staticMargin(veh, trim), m = veh.mass.m * 1000;
    return { veh, trim, np, mass: m, cg: -veh.mass.cg[0] * 1000, ext: extents(d), loading: m / (veh.ref.S * 100), V0: launchSpeed(d.launch, veh.mass.m, d.cal) };
  }

  // ------------------------------------------------------------------ 乱数・ばらつき
  function rng(seed) {
    let a = seed >>> 0;
    const u = () => { a = a + 0x6D2B79F5 >>> 0; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    return { u, n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) };
  }
  const SIGMAS = { height: 0.02, elev: 3, heading: 3, bank: 3, rate: 10, twist: 0.4, tail: 0.3, mass: 3, wind: 0.05, cg: 0.5 };
  function perturb(d, sg, seed) {
    const r = rng(seed * 7919 + 13), c = clone(d), n = Array.from({ length: 11 }, () => r.n()), E = c.env, L = c.launch;
    L.height = Math.max(0.01, L.height + n[0] * sg.height); L.elev += n[1] * sg.elev; L.heading += n[2] * sg.heading; L.bank += n[3] * sg.bank; L.rate += n[4] * sg.rate;
    c.error.twistAsym += n[5] * sg.twist; c.error.tail += n[6] * sg.tail; c.error.cg += n[10] * (sg.cg || 0);
    const k = Math.max(0, 1 + n[7] * sg.mass / 100), M = c.measured, dm = [clipMass(c) * (k - 1), c.ballast.mass * (k - 1)];
    if (M.use) { // 実測値を使うときは全体の質量と重心が固定なので、クリップなどの増減ぶんを実測値に加える
      const m = M.mass + dm[0] + dm[1]; if (m > 0) { M.cg = (M.mass * M.cg + dm[0] * (c.clips.x + c.clips.len / 2) + dm[1] * c.ballast.x) / m; M.mass = m; }
    }
    c.error.clipScale *= k; c.ballast.mass *= k;
    const wx = E.wind * Math.cos(E.windDir * D2R) + n[8] * sg.wind, wy = E.wind * Math.sin(E.windDir * D2R) + n[9] * sg.wind;
    E.wind = Math.hypot(wx, wy); E.windDir = Math.atan2(wy, wx) / D2R;
    return c;
  }

  // ------------------------------------------------------------------ 設計変数と目的関数
  // 'parts.wing.place.x' のように、部品は識別名でたどれる
  const path = (p, d, v) => {
    const k = p.split('.'), go = (o, q) => { const r = Array.isArray(o) && !/^\d+$/.test(q) ? o.find(x => x.id === q) : o !== null && typeof o === 'object' && Object.hasOwn(o, q) ? o[q] : undefined; return r; };
    let o = d; while (k.length > 1) { o = go(o, k.shift()); if (o === undefined) throw new Error(`項目 ${p} はありません`); }
    if (v !== undefined) o[k[0]] = v; return go(o, k[0]);
  };
  const part = (d, id) => d.parts.find(p => p.id === id);
  function movePart(d, id, dx, dz = 0) { // 部品と、それに付いて動く部品（主翼台など）を移動
    const p = part(d, id), sh = q => { for (const e of [q.from, q.to]) { e[0] += dx; e[2] += dz; } }; if (isS(p)) { p.place.x += dx; p.place.z += dz; } else sh(p);
    for (const q of d.parts) if (q.follow === id && q !== p && !isS(q)) sh(q);
  }
  // 取り付け側の位置。面の外向き座標のうち、部品の原点（なければいちばん近い端）
  const rootV = p => { const [a, b] = vRange(p); return clamp(0, a, b); };
  // 点 k と、折り線でつながった点（外向きの値を同じに保つ必要がある）。輪郭に書かれた順
  function foldMates(p, k) {
    const S = new Set([k]), F = p.lines.filter(l => l.type === 'fold'); for (let n = -1; n !== S.size;) { n = S.size; for (const l of F) if (S.has(l.from) || S.has(l.to)) { S.add(l.from); S.add(l.to); } }
    return Object.keys(p.points).filter(q => S.has(q));
  }

  /* 部品どうしのつながり。最適化で形を変えても、くっついていた部品が離れないようにする。
   * links: 胴体（なければいちばん大きい主翼）から順に、触れている部品をたどった一覧。
   * tie: 形を変えた設計 d で、付いている部品を相手の動きに合わせて移し、付け根が相手の前後の範囲から外れないようにする */
  const TOUCH = 2.5; // これより近ければ、付いているとみなす [mm]
  const rootSpan = p => (isS(p) ? chordAt(p, rootV(p)).map(u => u + p.place.x) : [p.from[0], p.to[0]]); // 付け根の前後の範囲
  const hostV = (h, t) => { const [a, b] = vRange(h); return t >= 0 ? t * b : -t * a; };
  function anchor(h, k) { // 面 h の上の取り付け位置 {x, y, z} と、そこでの翼弦の範囲
    const v = hostV(h, k.t), g = frame(h)(v), c = chordAt(h, v), u = c[0] + k.f * (c[1] - c[0]);
    return { x: h.place.x + u, y: k.sg * (h.place.y + g.y), z: h.place.z + g.z - (Math.abs(h.place.roll) < 45 ? u * Math.sin(h.place.incidence * D2R) : 0), span: c.map(q => q + h.place.x) };
  }
  function links(d) {
    const P = d.parts.filter(p => p.enabled), first = mainBody(d) || active(d, 'wing').filter(isS).sort((a, b) => maxChord(b) * vRange(b)[1] - maxChord(a) * vRange(a)[1])[0], out = [], rest = new Set(P), queue = [first]; rest.delete(first);
    const boxGap = (h, y, z, x) => { const L = h.to[0] - h.from[0], t = clamp((x - h.from[0]) / (L || 1), 0, 1), at = i => h.from[i] + (h.to[i] - h.from[i]) * t; return Math.hypot(Math.max(0, Math.abs((h.mirror ? Math.abs(y) : y) - at(1)) - h.width / 2), Math.max(0, Math.abs(z - at(2)) - h.height / 2)); };
    const touch = (h, p) => {
      const R = rootSpan(p), x = (R[0] + R[1]) / 2; let y, z, ey = 0, ez = 0;
      if (isS(p)) { const g = frame(p)(rootV(p)); y = p.place.y + g.y; z = p.place.z + g.z; } else { y = (p.from[1] + p.to[1]) / 2; z = (p.from[2] + p.to[2]) / 2; ey = p.width / 2; ez = p.height / 2; }
      const meet = H => Math.min(R[1], H[1]) - Math.max(R[0], H[0]) > -0.5, over = H => [Math.max(0, H[0] - R[0]), Math.max(0, R[1] - H[1])];
      if (!isS(h)) { const H = rootSpan(h); return meet(H) && boxGap({ ...h, width: h.width + 2 * ey, height: h.height + 2 * ez }, y, z, x) <= TOUCH ? { over: over(H) } : null; }
      const [a, b] = vRange(h), sg = h.mirror && y < 0 ? -1 : 1, F = frame(h); let best = 1e9, t = 0;
      for (let i = 0; i <= 200; i++) { const v = a + (b - a) * i / 200, g = F(v), m = Math.hypot(Math.max(0, Math.abs(sg * (h.place.y + g.y) - y) - ey), Math.max(0, Math.abs(h.place.z + g.z - z) - ez)); if (m < best - 1e-6) { best = m; t = v > 0 ? v / b : v < 0 ? -v / a : 0; } }
      if (best > TOUCH) return null; const H = chordAt(h, hostV(h, t)).map(u => u + h.place.x); return meet(H) ? { t, sg, f: clamp((x - H[0]) / (H[1] - H[0] || 1), 0, 1), over: over(H) } : null;
    };
    while (queue.length) { const h = queue.shift(); for (const p of [...rest]) { let c = null; try { c = touch(h, p); } catch { /* 切り口の作れない形は、つながりなしとして扱う */ } if (c) { rest.delete(p); queue.push(p); out.push({ id: p.id, host: h.id, ...c }); } } }
    return out;
  }
  // 範囲 c を [lo, hi] に収めるための移動量。c のほうが長ければ [lo, hi] を覆うように動かす
  const fitIn = (c, lo, hi) => (c[1] - c[0] <= hi - lo ? (c[0] < lo ? lo - c[0] : c[1] > hi ? hi - c[1] : 0) : c[0] > lo ? lo - c[0] : c[1] < hi ? hi - c[1] : 0);
  function tie(base, d, L) {
    const shift = (p, x, y, z) => { if (isS(p)) { p.place.x += x; p.place.y += y; p.place.z += z; } else for (const e of [p.from, p.to]) { e[0] += x; e[1] += y; e[2] += z; } };
    for (const p of d.parts) if (p.enabled && isS(p)) { // 舵の線の端を、面の中に収める
      const q = part(base, p.id), on = new Set(p.outline), R = vRange(p); for (const l of p.lines) if (l.type === 'hinge') for (const k of [l.from, l.to]) if (!on.has(k) && String(p.points[k]) + p.outline.map(o => p.points[o]) !== String(q.points[k]) + q.outline.map(o => q.points[o])) { const o = p.points[k]; o[1] = clamp(o[1], ...R); const c = chordAt(p, o[1]); o[0] = clamp(o[0], c[0], c[1]); }
    }
    for (const k of L) {
      const p = part(d, k.id), h = part(d, k.host), p0 = part(base, k.id), h0 = part(base, k.host);
      if (!isS(p) && p.follow && L.some(q => q.id === p.follow && q.host === p.id)) continue; // 主翼台は、上に載る主翼と一緒に下で決める
      if (!isS(h) && h.follow === p.id) { // 主翼と主翼台: 台を主翼の付け根の範囲に入れ、そのうえで両方を胴体の範囲に入れる
        const W = rootSpan(p), W0 = rootSpan(p0), M0 = rootSpan(h0); shift(h, fitIn(rootSpan(h), W[0] - Math.max(0, W0[0] - M0[0]), W[1] + Math.max(0, M0[1] - W0[1])), 0, 0);
        const m = L.find(q => q.id === h.id); if (m && !isS(part(d, m.host))) { const B = rootSpan(part(d, m.host)); movePart(d, p.id, fitIn(rootSpan(h), B[0] - m.over[0], B[1] + m.over[1])); } continue;
      }
      let H;
      if (isS(h)) {
        const a = anchor(h, k), b = anchor(h0, k); H = a.span; if (!isS(p)) { p.from = p0.from.slice(); p.to = p0.to.slice(); } shift(p, a.x - b.x, a.y - b.y, a.z - b.z);
      } else { shift(p, h.from[0] - h0.from[0], 0, 0); H = rootSpan(h); }
      shift(p, fitIn(rootSpan(p), H[0] - k.over[0], H[1] + k.over[1]), 0, 0);
    }
    return d;
  }
  // 輪郭の辺が交差しているか（ねじれた形は切り出せない）
  function crossed(p) {
    const P = p.outline.map(k => p.points[k]), n = P.length, s = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) { if (!i && j === n - 1) continue; const a = P[i], b = P[i + 1], c = P[j], e = P[(j + 1) % n]; if (s(a, b, c) * s(a, b, e) < 0 && s(c, e, a) * s(c, e, b) < 0) return true; }
    return false;
  }

  function vars(d) { // 機体の部品から、最適化で動かせる変数の一覧を作る。on は初期の選択
    const V = [], mk = (id, label, unit, lo, hi, on, int) => V.push({ id, label, unit, lo: r4(lo), hi: r4(hi), on: !!on, ...(int ? { int: true } : {}) }), noTail = !active(d, 'tail').length;
    mk('launch.elev', '投下角度', '°', -90, 0, 1);
    mk('clips.small', 'クリップ小の本数', '本', 0, 4, 0, 1); mk('clips.large', 'クリップ大の本数', '本', 0, 4, 1, 1); mk('clips.jumbo', 'クリップ特大の本数', '本', 0, 3, 1, 1);
    mk('clips.x', 'クリップ前端の位置', 'mm', 0, Math.max(30, d.clips.x + 20));
    if (mainBody(d)) mk('bodyLength', '胴体の長さ（尾翼も移動）', 'mm', 120, 198, 1);
    for (const p of d.parts) {
      if (!p.enabled || !isS(p)) continue; const w = p.role === 'wing', t = p.role === 'tail', n = p.name, i = p.id, x = p.place.x, c = maxChord(p), [a, b] = vRange(p), L = (b - a) * (p.mirror ? 2 : 1), level = Math.abs(p.place.roll) < 45, ahead = t && x < active(d, 'wing')[0].place.x;
      mk(i + ':x', n + 'の前後位置', 'mm', Math.max(noTail ? 0 : -1e9, x - 20), x + 45, w && !(noTail && !mainBody(d)));
      mk(i + ':span', n + (p.mirror ? 'のスパン' : 'の長さ'), 'mm', w ? Math.min(100, 0.6 * L) : 0.45 * L, w ? 195 : 1.6 * L, w); mk(i + ':chord', n + 'の弦長（最大）', 'mm', 0.6 * c, 1.5 * c, w);
      mk(i + ':sweep', n + 'の翼端の後退', 'mm', getVar(d, i + ':sweep') - 30, getVar(d, i + ':sweep') + 30, w && noTail); mk(i + ':incidence', n + 'の取付角', '°', w ? Math.min(0, p.place.incidence) : ahead ? 0 : -5, w ? 6 : ahead ? 10 : t ? 3 : 5, (w && !noTail) || t);
      if (p.profile !== 'plate') mk(i + ':camber', n + 'のキャンバー', '%', 0, 8, w); if (level) mk(i + ':roll', n + 'の上反角', '°', Math.min(0, p.place.roll), Math.max(25, p.place.roll + 10)); if (level) mk(i + ':twist', n + 'の翼端ねじり', '°', -6, 3);
      p.lines.forEach((l, k) => { const h = l.type === 'hinge'; mk(i + ':line' + k, `${n}の${h ? '舵' : '折り'} ${l.from}–${l.to} の角度`, '°', h ? -20 : l.angle - 20, h ? 10 : l.angle + 20, h && (w || t) && l.mode === 'same'); });
      const rv = rootV(p); // 取り付け側（左右対称の翼では中央）の点は、外へ動かすとすき間が開くので、前後にだけ動かす
      for (const k in p.points) {
        const [u, v] = p.points[k], M = foldMates(p, k); mk(`${i}:${k}.x`, `${n}の点${k}（後ろ）`, 'mm', u - 15, u + 15);
        if (M[0] === k && M.every(q => Math.abs(p.points[q][1] - rv) > 0.05)) mk(`${i}:${k}.y`, `${n}の点${M.join('・')}（外）`, 'mm', v > rv ? Math.max(rv, v - 15) : v - 15, v > rv ? v + 15 : Math.min(rv, v + 15)); // 折り線の両端は一緒に動かす
      }
    }
    return V;
  }
  const split = id => { const m = /^([\w-]+):(.+)$/.exec(id); return m && { id: m[1], k: m[2] }; };
  function getVar(d, id) {
    if (id === 'bodyLength') { const b = mainBody(d); return b.to[0] - b.from[0]; }
    const q = split(id); if (!q) return path(id, d); const p = part(d, q.id), m = /^(line)?(\w+?)(?:\.([xy]))?$/.exec(q.k);
    switch (q.k) {
      case 'x': return p.place.x; case 'incidence': return p.place.incidence; case 'roll': return p.place.roll; case 'camber': return p.camber; case 'twist': return p.twist;
      case 'span': { const [a, b] = vRange(p); return (b - a) * (p.mirror ? 2 : 1); } case 'chord': return maxChord(p); case 'sweep': { const [a, b] = vRange(p); return chordAt(p, b)[0] - chordAt(p, a)[0]; }
    }
    return m[1] ? p.lines[+m[2]].angle : p.points[m[2]][m[3] === 'x' ? 0 : 1];
  }
  function setVar(d, id, v) {
    if (id === 'bodyLength') { // 後ろ半分に付いた翼も一緒に動かす
      const b = mainBody(d), k = v - (b.to[0] - b.from[0]), mid = (b.from[0] + b.to[0]) / 2; b.to[0] += k;
      for (const p of d.parts) if (isS(p) && p.role !== 'wing' && p.place.x > mid) movePart(d, p.id, k); return d;
    }
    const q = split(id); if (!q) { path(id, d, /^clips\.(small|large|jumbo)$/.test(id) ? Math.round(v) : v); return d; }
    const p = part(d, q.id), m = /^(line)?(\w+?)(?:\.([xy]))?$/.exec(q.k), P = Object.values(p.points);
    switch (q.k) {
      case 'x': movePart(d, p.id, v - p.place.x); return d; case 'incidence': case 'roll': p.place[q.k] = v; return d; case 'camber': case 'twist': p[q.k] = v; return d;
      case 'span': { const k = v / getVar(d, id); for (const a of P) a[1] *= k; return d; }
      case 'chord': { const k = v / maxChord(p), te = chordAt(p, 0)[1]; for (const a of P) a[0] *= k; if (p.role === 'tail') p.place.x += te - te * k; return d; } // 尾翼は後縁の位置を保つ
      case 'sweep': { const k = v - getVar(d, id), [a, b] = vRange(p); for (const o of P) o[0] += k * (o[1] - a) / (b - a); return d; }
    }
    if (m[1]) p.lines[+m[2]].angle = v; else if (m[3] === 'x') p.points[m[2]][0] = v; else for (const k of foldMates(p, m[2])) p.points[k][1] = v; return d;
  }
  // 同じ高さ付近で前後に重なる面の、重なりの長さ [mm]
  function overlaps(d, dz) {
    const out = [], W = active(d, 'wing').filter(isS), T = active(d, 'tail').filter(isS), x = (p, v) => { const [a, b] = vRange(p); return v < a || v > b ? null : chordAt(p, v).map(u => u + p.place.x); };
    for (const w of W) for (const t of T) {
      if (Math.abs(w.place.z - t.place.z) >= dz) continue; let m = -1e9; const n = Math.min(vRange(w)[1], vRange(t)[1]);
      for (let i = 0; i <= 8; i++) { const a = x(w, n * i / 8), b = x(t, n * i / 8); if (a && b) m = Math.max(m, t.place.x > w.place.x ? a[1] - b[0] : b[1] - a[0]); }
      if (m > 0) out.push({ a: w.name, b: t.name, len: m });
    }
    return out;
  }
  const changesBody = ids => ids.some(id => !id.startsWith('launch.')); // 質量や重心が変わる変数を含むか
  /* 変数を当てはめた設計を作る。実測した質量と重心を使っている機体では、形を変えたぶんの計算値の差を実測値に加える
   * （接着剤や素材のむらなど、実測と計算の差は変更後も同じだけ残ると考える） */
  function applyVars(base, ids, vals) {
    const d = clone(base), L = ids.some(id => id.includes(':') || id === 'bodyLength') ? links(base) : null;
    ids.forEach((id, i) => {
      const keep = id === 'bodyLength' ? L.filter(k => isS(part(d, k.host))).map(k => part(d, k.id)).filter(isS).map(p => [p, p.place.x]) : []; // 面に付いた面は、あとで相手に合わせて動かす
      setVar(d, id, vals[i]); for (const [p, x] of keep) p.place.x = x;
    });
    if (L) tie(base, d, L);
    if (d.measured.use && changesBody(ids)) {
      const calc = q => { const m = massProps({ ...q, measured: { use: false } }, buildStrips(q, 'fast')); return { m: m.m * 1000, x: -m.m * m.cg[0] * 1e6 }; }, a = calc(base), b = calc(d), M = d.measured; // g と g·mm
      const m = M.mass + b.m - a.m; if (!(m > 0)) throw new Error('実測した質量が計算値より小さすぎて、変更後の質量を推定できません');
      M.cg = (M.mass * M.cg + b.x - a.x) / m; M.mass = m;
    }
    return d;
  }

  /* 目的関数（小さいほど良い）。o.con: {dist, massMin, smMin, smMax}
   * o.robust: 0 なら公称条件の距離、N なら N 通りのばらつきの（平均 − 標準偏差） */
  function evaluate(d, o) {
    const C = o.con, R = { cost: 1e3, distance: 0 }, q = o.quality || 'fast';
    try {
      const e = extents(d);
      let pen = 2 * Math.max(0, e.dist - C.dist + 0.1); // 丸めで規定を超えないよう 0.1mm の余裕を取る
      for (const q of overlaps(d, 15)) pen += q.len; // 主翼と尾翼の重なり
      for (const p of d.parts) if (p.enabled && isS(p) && crossed(p)) pen += 20; // 輪郭がねじれて切り出せない形
      const veh = buildVehicle(d, q), m = veh.mass.m * 1000, trim = findTrim(veh);
      pen += 5 * Math.max(0, C.massMin - m) + (trim ? 10 * Math.max(0, trim.stall - 0.05) : 15); // 失速したままの釣り合いは計算精度が低いので避ける
      const np = staticMargin(veh, trim);
      pen += 0.8 * (Math.max(0, C.smMin - np.sm) + Math.max(0, np.sm - C.smMax));
      const key = o.metric === 'straight' ? 'straight' : 'distance', s0 = simulate(veh, { lite: true, coarse: true });
      let J = s0[key], mean = J, sd = 0;
      if (o.robust > 0) {
        const v = []; for (let i = 0; i < o.robust; i++) v.push(simulate(buildVehicle(perturb(d, o.sigmas || SIGMAS, i + 1), q), { lite: true, coarse: true })[key]);
        mean = v.reduce((a, b) => a + b, 0) / v.length; sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, v.length - 1)); J = mean - sd;
      }
      Object.assign(R, { distance: s0[key], mean, sd, sm: np.sm, mass: m, pen, cost: -J + pen });
    } catch (err) { R.error = err.message; }
    if (!isFinite(R.cost)) R.cost = 1e3;
    return R;
  }

  function symEig(A, n) { // Jacobi 法
    A = Float64Array.from(A); const V = new Float64Array(n * n); for (let i = 0; i < n; i++) V[i * n + i] = 1;
    for (let sw = 0; sw < 40; sw++) {
      let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i * n + j] ** 2;
      if (off < 1e-22) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
        const g = A[p * n + q]; if (Math.abs(g) < 1e-300) continue;
        const th = (A[q * n + q] - A[p * n + p]) / (2 * g), t = (th < 0 ? -1 : 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < n; k++) { const a = A[k * n + p], b = A[k * n + q]; A[k * n + p] = c * a - s * b; A[k * n + q] = s * a + c * b; }
        for (let k = 0; k < n; k++) { const a = A[p * n + k], b = A[q * n + k]; A[p * n + k] = c * a - s * b; A[q * n + k] = s * a + c * b; }
        for (let k = 0; k < n; k++) { const a = V[k * n + p], b = V[k * n + q]; V[k * n + p] = c * a - s * b; V[k * n + q] = s * a + c * b; }
      }
    }
    return { val: Array.from({ length: n }, (_, i) => Math.max(A[i * n + i], 1e-20)), V };
  }
  function cmaes(x0, sigma, opt = {}) { // 変数は [0,1]^n に正規化、境界は折り返し
    const n = x0.length, lam = opt.lambda || 4 + Math.floor(3 * Math.log(n)), mu = lam >> 1, R = rng(opt.seed || 1);
    let w = Array.from({ length: mu }, (_, i) => Math.log(mu + 0.5) - Math.log(i + 1)); const sw = w.reduce((a, b) => a + b, 0); w = w.map(v => v / sw);
    const mue = 1 / w.reduce((a, b) => a + b * b, 0), cs = (mue + 2) / (n + mue + 5), cc = (4 + mue / n) / (n + 4 + 2 * mue / n), c1 = 2 / ((n + 1.3) ** 2 + mue);
    const cmu = Math.min(1 - c1, 2 * (mue - 2 + 1 / mue) / ((n + 2) ** 2 + mue)), ds = 1 + 2 * Math.max(0, Math.sqrt((mue - 1) / (n + 1)) - 1) + cs, chi = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));
    const m = x0.slice(), ps = new Array(n).fill(0), pc = new Array(n).fill(0), C = new Float64Array(n * n); let gen = 0, E, pop;
    for (let i = 0; i < n; i++) C[i * n + i] = 1;
    const fold = v => { v = ((v % 2) + 2) % 2; return v > 1 ? 2 - v : v; };
    return {
      lambda: lam, get sigma() { return sigma; }, get mean() { return m.slice(); },
      ask() {
        E = symEig(C, n);
        pop = Array.from({ length: lam }, () => {
          const z = E.val.map(v => R.n() * Math.sqrt(v)), y = new Array(n).fill(0);
          for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) y[i] += E.V[i * n + j] * z[j];
          const x = m.map((v, i) => ((opt.ints || []).includes(i) && R.u() < 0.2 ? R.u() : fold(v + sigma * y[i]))); // 整数変数は一部を全範囲から引き、早期の固定化を防ぐ。 折り返し後の実際の移動量で学習する
          return { x, y: x.map((v, i) => (v - m[i]) / sigma) };
        });
        return pop.map(p => p.x);
      },
      tell(costs) {
        const o = costs.map((c, i) => i).sort((a, b) => costs[a] - costs[b]), yw = new Array(n).fill(0), t = new Array(n).fill(0); gen++;
        for (let k = 0; k < mu; k++) for (let i = 0; i < n; i++) yw[i] += w[k] * pop[o[k]].y[i];
        for (let i = 0; i < n; i++) m[i] += sigma * yw[i];
        for (let j = 0; j < n; j++) { let s = 0; for (let i = 0; i < n; i++) s += E.V[i * n + j] * yw[i]; s /= Math.sqrt(E.val[j]); for (let i = 0; i < n; i++) t[i] += E.V[i * n + j] * s; }
        for (let i = 0; i < n; i++) ps[i] = (1 - cs) * ps[i] + Math.sqrt(cs * (2 - cs) * mue) * t[i];
        const pn = Math.hypot(...ps), hs = pn / Math.sqrt(1 - (1 - cs) ** (2 * gen)) / chi < 1.4 + 2 / (n + 1) ? 1 : 0;
        for (let i = 0; i < n; i++) pc[i] = (1 - cc) * pc[i] + hs * Math.sqrt(cc * (2 - cc) * mue) * yw[i];
        for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
          let r = 0; for (let k = 0; k < mu; k++) r += w[k] * pop[o[k]].y[i] * pop[o[k]].y[j];
          C[i * n + j] = (1 - c1 - cmu) * C[i * n + j] + c1 * (pc[i] * pc[j] + (1 - hs) * cc * (2 - cc) * C[i * n + j]) + cmu * r;
        }
        sigma = Math.min(sigma * Math.exp(cs / ds * (pn / chi - 1)), 0.5);
      },
    };
  }

  // ------------------------------------------------------------------ 実測への合わせ込み（事前分布つき最小二乗 = MAP 推定）
  const FIT = {
    cdScale: { label: '抗力係数の倍率', x0: 1, sd: 0.3, lo: 0.4, hi: 3 }, dTail: { label: '尾翼（なければ舵）の角度のずれ (°)', x0: 0, sd: 1, lo: -6, hi: 6 },
    clMaxScale: { label: '最大揚力の倍率', x0: 1, sd: 0.15, lo: 0.5, hi: 1.6 },
    tauSep: { label: 'はく離の広がりの遅れ（c/V の倍数、動的失速エンジンのみ）', x0: 2, sd: 3, lo: 0, hi: 10 },
    tauLag: { label: 'はく離の始まりの遅れ（c/V の倍数、動的失速エンジンのみ）', x0: 3, sd: 3, lo: 0, hi: 12 },
    cp: { label: '主翼の揚力がかかる位置のずれ（翼弦の %、後ろが正、低速実験エンジンのみ）', x0: 0, sd: 3, lo: -10, hi: 10 },
  };
  const NOCAL = { cdScale: 1, clMaxScale: 1, dTail: 0, vScale: 1, tauSep: 2, tauLag: 3, cp: 0 };
  const has = v => v !== null && v !== undefined && v !== '' && isFinite(v);
  function flightDesign(d, f) {
    const c = clone(d); if (has(f.V)) c.launch.mode = 'speed';
    for (const k of ['V', 'elev', 'height']) if (has(f[k])) c.launch[k] = +f[k];
    if (has(f.wind)) { c.env.wind = Math.abs(+f.wind); c.env.windDir = +f.wind < 0 ? 180 : 0; }
    return c;
  }
  function interp(tr, t, k) {
    if (t <= tr[0].t) return tr[0][k];
    for (let i = 1; i < tr.length; i++) if (tr[i].t >= t) { const a = tr[i - 1], b = tr[i]; return a[k] + (b[k] - a[k]) * (t - a.t) / (b.t - a.t || 1); }
    return tr[tr.length - 1][k];
  }
  function fitCost(d, flights, ids, x) {
    let J = 0; const pred = [], cal = { ...d.cal };
    ids.forEach((k, i) => { const p = FIT[k]; cal[k] = clamp(x[i], p.lo, p.hi); J += ((x[i] - p.x0) / p.sd) ** 2; });
    for (const f of flights) {
      const c = flightDesign(d, f), tr = f.track && f.track.length; c.cal = cal;
      const s = simulate(buildVehicle(c, 'fast'), { lite: !tr });
      if (has(f.distance)) J += ((s.straight - f.distance) / Math.max(0.15, 0.05 * f.distance)) ** 2;
      if (has(f.time)) J += ((s.time - f.time) / Math.max(0.1, 0.05 * f.time)) ** 2;
      if (tr && s.track.length) { let e = 0; for (const [t, px, ph] of f.track) e += (interp(s.track, t, 'x') - px) ** 2 + (interp(s.track, t, 'h') - ph) ** 2; J += e / tr / 0.01; }
      pred.push({ distance: s.straight, time: s.time });
    }
    return { J, pred, cal };
  }
  function nelderMead(f, x0, step, iter) {
    const n = x0.length, by = (a, b) => a.f - b.f; let S = [x0, ...x0.map((_, i) => x0.map((v, j) => v + (i === j ? step[j] : 0)))].map(x => ({ x, f: f(x) }));
    for (let k = 0; k < iter; k++) {
      S.sort(by); if (S[n].f - S[0].f < 1e-5 * (1 + Math.abs(S[0].f))) break;
      const c = x0.map((_, j) => S.slice(0, n).reduce((a, s) => a + s.x[j], 0) / n), P = t => { const x = c.map((v, j) => v + t * (S[n].x[j] - v)); return { x, f: f(x) }; }, r = P(-1);
      if (r.f < S[0].f) { const e = P(-2); S[n] = e.f < r.f ? e : r; } else if (r.f < S[n - 1].f) S[n] = r;
      else { const q = r.f < S[n].f ? P(-0.5) : P(0.5); if (q.f < Math.min(r.f, S[n].f)) S[n] = q; else S = S.map((s, i) => { if (!i) return s; const x = s.x.map((v, j) => (v + S[0].x[j]) / 2); return { x, f: f(x) }; }); }
    }
    return S.sort(by)[0];
  }
  function fit(d, flights, ids) {
    let best = null; const x0 = ids.map(k => FIT[k].x0);
    for (const s of ids.includes('dTail') ? [-1.5, 0, 1.5] : [0]) { // 局所解を避けるため複数の初期値から探索
      const r = nelderMead(v => fitCost(d, flights, ids, v).J, ids.map((k, i) => x0[i] + (k === 'dTail' ? s : 0)), ids.map(k => FIT[k].sd * 0.6), 60);
      if (!best || r.f < best.f) best = r;
    }
    const a = fitCost(d, flights, ids, best.x), b = fitCost({ ...d, cal: NOCAL }, flights, [], []);
    return { cal: a.cal, J: a.J, pred: a.pred, before: b.pred };
  }

  const jobs = { // Worker から呼ぶ処理
    eval: a => evaluate(applyVars(a.base, a.ids, a.x), a.opt),
    sim: a => { const c = clone(a.design); for (const k in a.set || {}) path(k, c, a.set[k]); const s = simulate(buildVehicle(c, a.quality || 'fast'), { lite: true }); delete s.track; return s; },
    mc: a => { const s = simulate(buildVehicle(perturb(a.design, a.sigmas, a.seed), 'fast'), { lite: true }); delete s.track; return s; },
    fit: a => fit(a.design, a.flights, a.ids),
  };

  return { ENGINES, MATERIALS, CLIPS, clipMass, TEMPLATES, vars, designV2, convertV2, newSurface, newBody, active, isS, mainBody, part, movePart, slice, chordAt, vRange, maxChord, frame, overlaps, r4, SIGMAS, FIT, NOCAL, G, D2R, defaultDesign, clone, air, buildStrips, buildVehicle, aero, tunnel, coeffs, steady, polar, findTrim, neutralPoint, modes, derivatives,
    simulate, launchSpeed, structure, extents, summary, perturb, getVar, setVar, links, crossed, changesBody, applyVars, evaluate, cmaes, fit, flightDesign, jobs, rng, eig, cf, path, interp, has };
}
if (typeof module !== 'undefined') module.exports = createEngine;
