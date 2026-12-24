// 実行: node tests/test.js  計算エンジンを理論値・文献値・保存則と照合する
const E = require('../js/engine.js')();
let ng = 0;
// 照合に使う固定の機体。機体例/ は自由に入れ替えられるよう、ここには使わない
const SAMPLES = (() => { const S = require('../js/shared.js')(E), o = {}; for (const [k, d] of Object.entries(require('./gliders.json'))) o[k] = S.cleanDesign(d); return o; })(), sample = n => E.clone(SAMPLES[n]);
const GLIDERS = () => [...Object.values(E.TEMPLATES).map(t => ({ label: 'ひな形「' + t.label + '」', d: t.make() })), ...Object.keys(SAMPLES).map(n => ({ label: '照合用「' + n + '」', d: sample(n) }))];
// 理論照合に使う基準機（初速を与えて飛ばす）
const refDesign = k => { // 旧形式で書き、点・面・線へ変換して使う
  const d = E.designV2(); Object.assign(d.wing, { x: 62, z: 4, incidence: 1, camber: 3 }); for (const o of [d.wing, d.htail, d.vtail]) Object.assign(o, { material: 'kent', thickness: 0.24 }); d.mount.enabled = false;
  d.wing.sections = [{ y: 0, chord: 50, dx: 0, dihedral: 4, twist: 0 }, { y: 60, chord: 46, dx: 2, dihedral: 18, twist: 0 }, { y: 100, chord: 28, dx: 12, dihedral: 0, twist: -1 }];
  Object.assign(d.htail, { x: 166, z: 4, span: 76, root: 32, tip: 22, dx: 8, incidence: -0.5 }); Object.assign(d.vtail, { x: 164, z: 4, height: 32, root: 34, tip: 20, dx: 14 });
  Object.assign(d.fuselage, { length: 200, width: 2.4, height: 8, material: 'kent' }); d.clips.large = d.clips.jumbo = 0; d.ballast.mass = 2.2;
  Object.assign(d.launch, { mode: 'speed', V: 9, elev: 15, alpha: 2, height: 1.7 }); if (k) k(d); return E.convertV2(d);
};
function check(name, val, ref, tol) {
  const ok = Math.abs(val - ref) <= tol; if (!ok) ng++;
  console.log(`${ok ? ' OK ' : 'FAIL'}  ${name}: ${(+val).toPrecision(5)}  （基準 ${(+ref).toPrecision(5)} ± ${(+tol).toPrecision(2)}）`);
}
const wingOnly = (span, root, tip, dx, o = {}) => {
  return refDesign(d => { d.htail.enabled = d.vtail.enabled = false; d.fuselage.width = 0;
  Object.assign(d.wing, { profile: 'plate', camber: 0, incidence: 0, x: 0, z: 0 }, o);
  d.wing.sections = [{ y: 0, chord: root, dx: 0, dihedral: 0, twist: 0 }, { y: span / 2, chord: tip, dx, dihedral: 0, twist: 0 }]; });
};
// 非粘性の揚力・誘導抗力だけを取り出す
const inviscid = (veh, a) => {
  const x = [Math.cos(a), 0, Math.sin(a), 0, 0, 0], F = [0, 0, 0];
  for (let c = 0; c < 3; c++) for (let i = 0, k = 0; i < 6; i++) for (let j = i; j < 6; j++, k++) F[c] += veh.T[c * 21 + k] * x[i] * x[j];
  const q = 0.5 * veh.ref.S; return { CL: (F[0] * x[2] - F[2] * x[0]) / q, CDi: -(F[0] * x[0] + F[2] * x[2]) / q };
};

console.log('--- 揚力面理論');
{ // Bertin & Smith の例題: AR5・後退角45°・テーパなし, CLα = 3.443 /rad
  const v = E.buildVehicle(wingOnly(1000, 200, 200, 500), { w: [4, 1], h: [1, 1], v: [1, 1], uniform: true }), a = 0.001; // 文献と同じ半翼 4×1 格子
  check('後退翼 AR5 Λ45° の揚力傾斜 [1/rad]', inviscid(v, a).CL / a, 3.443, 0.01);
}
{ // 矩形翼 AR6: Helmbold 式
  const AR = 6, v = E.buildVehicle(wingOnly(600, 100, 100, 0), 'fine'), a = 0.03, r = inviscid(v, a);
  check('矩形翼 AR6 の揚力傾斜 [1/rad]（Helmbold 式）', r.CL / a, 2 * Math.PI * AR / (2 + Math.sqrt(AR * AR + 4)), 0.3);
  check('矩形翼 AR6 の翼効率 e', r.CL ** 2 / (Math.PI * AR * r.CDi), 0.97, 0.05);
}
{ // 低アスペクト比極限 πAR/2
  const AR = 0.3, v = E.buildVehicle(wingOnly(60, 200, 200, 0), 'fine'), a = 0.02;
  check('低AR (0.3) の揚力傾斜 [1/rad]（πAR/2）', inviscid(v, a).CL / a, Math.PI * AR / 2, 0.05);
}
{ // 高アスペクト比 → 薄翼理論: 2π と 零揚力角 -2f
  const v = E.buildVehicle(wingOnly(20000, 100, 100, 0, { profile: 'cambered', camber: 3 }), 'fine');
  const c0 = inviscid(v, 0).CL, c1 = inviscid(v, 0.01).CL, s = (c1 - c0) / 0.01;
  check('AR200 の揚力傾斜 [1/rad]（2π）', s, 2 * Math.PI, 0.2);
  check('キャンバー3% の零揚力角 [rad]（-2f）', -c0 / s, -0.06, 0.003);
}
{ // ロール減衰: 矩形翼 AR6 の揚力線理論の目安
  const v = E.buildVehicle(wingOnly(600, 100, 100, 0), 'fine'), w = 0.01 * 2 / v.ref.b, L = v.T[3 * 21 + 3] * w; // x=(u=1, p=w) の交差項
  check('矩形翼 AR6 のロール減衰 Clp', L / (0.5 * v.ref.S * v.ref.b) / 0.01, -0.45, 0.05);
}
check('層流平板の摩擦係数 Re=1e5', E.cf(1e5), 0.664 * 2 / Math.sqrt(1e5), 5e-5);

console.log('--- 質量特性');
{ // 矩形平板 200×50×1mm バルサ
  const d = wingOnly(200, 50, 50, 0, { material: 'balsa', thickness: 1 }); d.ballast.mass = 0;
  const m = E.buildVehicle(d, 'fine').mass, M = 0.2 * 0.05 * 0.001 * 140;
  check('平板の質量 [g]', m.m * 1000, M * 1000, 1e-9);
  check('平板の Ixx 比', m.I[0] / (M * 0.04 / 12), 1, 1e-6);
  check('平板の Iyy 比', m.I[4] / (M * 0.0025 / 12), 1, 1e-6);
  check('平板の重心 [mm]', -m.cg[0] * 1000, 25, 1e-9);
}

console.log('--- 運動方程式');
{ // 空気力なし: 放物運動の厳密解と角運動量保存
  const d = refDesign(); Object.assign(d.launch, { V: 8, elev: 35, alpha: 0, height: 1.5 });
  const v = E.buildVehicle(d, 'fast'), r = E.simulate(v, { noAero: true, omega: [6, 9, -4] });
  const vz = 8 * Math.sin(35 * E.D2R), T = (vz + Math.sqrt(vz * vz + 2 * E.G * 1.5)) / E.G;
  check('放物運動の飛距離 [m]', r.distance, 8 * Math.cos(35 * E.D2R) * T, 2e-3);
  const H = k => { const I = v.mass.I, w = [k.p, k.q, k.r], h = [0, 1, 2].map(i => I[3 * i] * w[0] + I[3 * i + 1] * w[1] + I[3 * i + 2] * w[2]); return [0, 1, 2].map(i => k.R[3 * i] * h[0] + k.R[3 * i + 1] * h[1] + k.R[3 * i + 2] * h[2]); };
  const a = H(r.track[0]), b = H(r.track[r.track.length - 1]), n = Math.hypot(...a);
  check('角運動量ベクトルの相対変化', Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / n, 0, 1e-4);
}
{ // 釣り合い状態で放すと、滑空比が静的解析の L/D に一致する
  const d = refDesign(), s = E.summary(d, 'std'), t = s.trim;
  Object.assign(d.launch, { V: t.V, elev: t.gamma, alpha: t.alpha, height: 20 });
  const r = E.simulate(E.buildVehicle(d, 'std')), k = r.track, a = k[0], b = k[Math.floor(k.length * 0.8)];
  check('定常滑空比（シミュレーション vs 静的解析）', (b.x - a.x) / (a.h - b.h), t.LD, 0.03 * t.LD);
  check('左右対称機の横ずれ [m]', r.lateral, 0, 1e-6);
  const m = E.modes(s.veh, t); check('縦モードがすべて安定', m.lon.filter(x => !x.stable).length, 0, 0);
}
{ // 時間刻みの収束
  const d = refDesign(), v = E.buildVehicle(d, 'fast'), a = E.simulate(v).distance, b = E.simulate(v, { dt: 5e-4 }).distance;
  check('時間刻みを1/6以下にしたときの飛距離差 [m]', a - b, 0, 0.02);
}
{ // 風: 一様な追い風は、対気運動にそのまま加算される
  const d = refDesign(); d.env.shear = 0; const t = E.summary(d, 'fast').trim;
  Object.assign(d.launch, { V: t.V, elev: t.gamma, alpha: t.alpha, height: 2 }); const a = E.simulate(E.buildVehicle(d, 'fast'));
  d.env.wind = 1; const g = t.gamma * E.D2R, vx = t.V * Math.cos(g) + 1, vz = t.V * Math.sin(g);
  Object.assign(d.launch, { V: Math.hypot(vx, vz), elev: Math.atan2(vz, vx) / E.D2R }); d.launch.alpha = t.alpha + t.gamma - d.launch.elev;
  const b = E.simulate(E.buildVehicle(d, 'fast')); check('追い風1m/s の飛距離増分 [m]', b.distance - a.distance, a.time, 0.02);
}

console.log('--- 左右の符号');
{ const f = k => { const d = refDesign(); d.launch.V = 5; d.launch.elev = 0; k(d); return E.simulate(E.buildVehicle(d, 'fast')).lateral; };
  check('右に傾けて発射すると右へ曲がる', Math.sign(f(d => { d.launch.bank = 15; })), 1, 0);
  check('方向舵を右に切ると右へ曲がる', Math.sign(f(d => { E.part(d, 'vtail').place.incidence = 4; })), 1, 0);
  check('右翼の取付角が大きいと左へ曲がる', Math.sign(f(d => { d.error.twistAsym = 1; })), -1, 0); }

console.log('--- 図面の機体と投下');
{ const d = E.defaultDesign(), e = E.extents(d), s = E.summary(d, 'std');
  check('最も離れた2点間の距離 [mm]（図面 194）', e.dist, 194, 0.6);
  check('重心 [mm]（図面の重心記号から読んだ 52）', s.cg, 52, 4);
  check('静止投下の初速 [m/s]', s.V0, 0, 0);
  const b = 0.18 * 0.036 / Math.cos(5 * E.D2R) * 0.001 * 60 * 1000; check('主翼（スチレンペーパー1mm）の質量 [g]', s.veh.mass.breakdown['主翼'], b, 1e-6);
  E.part(d, 'wing').material = 'balsa'; check('主翼をバルサ1mmに替えた質量 [g]', E.buildVehicle(d, 'std').mass.breakdown['主翼'], b / 60 * 140, 1e-6);
  const v = a => { const q = E.defaultDesign(); Object.assign(q.launch, { elev: a, height: 3 }); return E.simulate(E.buildVehicle(q, 'fast'), { tMax: 0.02, dt: 1e-3 }); };
  check('真下向きに離した直後の落下加速度 / g', v(-90).state[7] / 0.02 / E.G, 1, 0.02); check('真下向きの初期姿勢 [°]', v(-90).track[0].theta, -90, 1e-3);
  check('水平に離した直後の加速度 / g（付加質量ぶん小さい）', v(0).state[9] / 0.02 / E.G, s.mass / (s.mass + s.veh.added * 1000), 0.03);
  const q = E.defaultDesign(); for (const h of [2, 5]) for (const a of [0, -45, -90]) { Object.assign(q.launch, { elev: a, height: h }); const w = E.buildVehicle(q, 'fast'), x = E.simulate(w), y = E.simulate(w, { dt: 5e-4 }); check('投下 ' + h + 'm ' + a + '° の刻み依存 [m]', x.distance - y.distance, 0, 0.02);
    const k = x.track[x.track.length - 1]; check('　力学的エネルギーが増えない [J/kg]', Math.max(0, k.V ** 2 / 2 + E.G * k.h - E.G * h), 0, 1e-9); } }

console.log('--- 点・面・線');
{ const S = require('../js/shared.js')(E), bad = t => { const q = E.defaultDesign(); E.part(q, 'wing').thickness = t; const c = E.summary(q, 'std'); c.sim = E.simulate(c.veh); return S.advice(q, S.RULES, c).filter(a => a[1].includes('使えるスチレン')).length; }; check('使えない板厚 2mm を警告', bad(2), 1, 0); check('使える板厚 1.5mm は警告しない', bad(1.5), 0, 0); }
{ const S = require('../js/shared.js')(E), d = S.cleanDesign({ parts: [{ type: 'surface' }, { type: 'body' }, { type: 'surface' }] }); check('id のない部品も読み込み、別々の名前を付ける', new Set(d.parts.map(p => p.id)).size, 3, 0); }
{ // 旧エンジン（固定枠の形式）で計算した値との一致
  const c = E.summary(E.defaultDesign(), 'std'), s = E.simulate(c.veh); check('変換後の飛距離 [m]（改修前 4.7701）', s.distance, 4.7701, 2e-4); check('変換後の安定余裕 [%]（改修前 13.263）', c.np.sm, 13.2633, 1e-3);
  const base = o => { const d = E.defaultDesign(); d.parts = [E.newSurface({ id: 'wing', name: '主翼', role: 'wing', ...o })]; return d; }, L = (d, a = 0) => inviscid(E.buildVehicle(d, 'fine'), a), R = { A: [0, 0], B: [0, 300], C: [100, 300], D: [100, 0] };
  const full = base({ mirror: false, points: { A: [0, -300], B: [0, 300], C: [100, 300], D: [100, -300] } }); check('左右対称の複製と、全幅の1枚が同じ揚力', L(full, 0.05).CL, L(base({ points: R }), 0.05).CL, 0.006);
  const extra = base({ points: { ...R, E: [0, 150], F: [100, 120] }, outline: ['A', 'E', 'B', 'C', 'F', 'D'] }); check('辺の途中に点を足しても揚力が変わらない', L(extra, 0.05).CL, L(base({ points: R }), 0.05).CL, 0.003);
  const hinge = (fr, ang, mode = 'same', b = 10000) => base({ points: { A: [0, 0], B: [0, b], C: [100, b], D: [100, 0], E: [100 * (1 - fr), 0], F: [100 * (1 - fr), b] }, outline: ['A', 'B', 'C', 'D'], lines: [{ type: 'hinge', from: 'E', to: 'F', angle: ang, mode }] });
  for (const fr of [0.1, 0.25, 0.4]) { const t = Math.acos(2 * fr - 1), k = L(hinge(fr, 0), E.D2R).CL; check(`舵（弦長の${fr * 100}%）の効き τ（薄翼理論）`, L(hinge(fr, 1)).CL / k, 1 - (t - Math.sin(t)) / Math.PI, 0.01); }
  const roll = d => { const v = E.buildVehicle(d, 'std'), F = [0, 0, 0, 0, 0, 0]; E.aero(v, [5, 0, 0.2], [0, 0, 0], null, F, null); return F; };
  check('エレベーター上げで機首上げ', Math.sign(roll(hinge(0.25, -5, 'same', 90))[4] - roll(hinge(0.25, 0, 'same', 90))[4]), 1, 0); check('エルロン（右下げ・左上げ）で左へ傾く', Math.sign(roll(hinge(0.25, 5, 'opposite', 90))[3]), -1, 0); check('左右同じ舵では傾かない', roll(hinge(0.25, 5, 'same', 90))[3], 0, 1e-12);
  const fold = base({ points: { A: [0, 0], B: [0, 100], C: [30, 100], D: [30, 0], E: [0, 60], F: [30, 60] }, outline: ['A', 'B', 'C', 'D'], lines: [{ type: 'fold', from: 'E', to: 'F', angle: 90 }] }), e = E.extents(fold); check('翼端60mmから90°折ったときの全幅 [mm]', e.span, 120, 1e-9); check('　折っても質量は変わらない [g]', E.buildVehicle(fold, 'std').mass.breakdown['主翼'], 2 * 0.1 * 0.03 * 0.001 * 60 * 1000, 1e-9);
  const tri = base({ points: { A: [0, 0], B: [80, 80], C: [80, 0] } }); check('三角翼の質量 [g]（面積 64 cm²）', E.buildVehicle(tri, 'std').mass.breakdown['主翼'], 0.0064 * 0.001 * 60 * 1000, 1e-9);
  const sym = E.defaultDesign(), a = E.part(sym, 'vtail'); a.mirror = true; a.place.y = 20; check('双垂直尾翼は左右対称（横ずれ 0）', E.simulate(E.buildVehicle(sym, 'fast')).lateral, 0, 1e-6);
  for (const { label, d } of GLIDERS()) { const c = E.summary(d, 'std'), s = E.simulate(c.veh); check(`${label}の2点間 [mm] が 200 以下`, Math.max(0, c.ext.dist - 200), 0, 0); if (d.name === '全翼機') check('　安定余裕（利用者の設計をそのまま収録。負）[%]', c.np.sm, -11.7, 0.1); else if (d.name === '全翼機 舵-20') check('　安定余裕が 3～30%（ユーザーの機体をそのまま収録。基準の5%未満）', Math.min(Math.max(c.np.sm, 3), 30), c.np.sm, 0); else check('　安定余裕が 5～30%', Math.min(Math.max(c.np.sm, 5), 30), c.np.sm, 0); check('　左右にずれない [m]', s.lateral, 0, 1e-6); const x = E.simulate(c.veh, { dt: 5e-4 }); check('　刻み依存 [m]', s.distance - x.distance, 0, 0.04); }
}

console.log('--- 風洞');
{ // 翼だけの機体で、流れの計算が理論の関係を満たすか（失速で渦を弱める処理が働かない小さい迎角）
  const al = 1 * E.D2R, V = 5, v = [V * Math.cos(al), 0, V * Math.sin(al)], d = wingOnly(300, 50, 50, 0), veh = E.buildVehicle(d, 'fine'), w = E.tunnel(veh, v, 0, false), { pan } = veh.lattice, o = [0, 0, 0]; let leak = 0;
  for (const p of pan) { const s = veh.strips[p.si]; w.velocity(p.cp, o); leak = Math.max(leak, Math.abs(o[1] * s.n0[1] * Math.cos(s.theta) + o[2] * s.n0[2] * Math.cos(s.theta) - o[0] * Math.sin(s.theta)) / V); } check('翼面を貫く流れ（風速比）', leak, 0, 1e-9);
  const si = veh.strips.findIndex(s => s.part === 1), s = veh.strips[si], y = s.mid[1], G = pan.reduce((t, p, i) => t + (p.si === si ? w.gam[i] : 0), 0), C = [[0.03, -0.03], [-0.08, -0.03], [-0.08, 0.03], [0.03, 0.03]]; let loop = 0;
  for (let i = 0; i < 4; i++) { const a = C[i], b = C[(i + 1) % 4], n = 400; for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; w.velocity([a[0] + (b[0] - a[0]) * t, y, a[1] + (b[1] - a[1]) * t], o); loop += (o[0] * (b[0] - a[0]) + o[2] * (b[1] - a[1])) / n; } } check('翼断面を囲む循環（渦の合計との比）', Math.abs(loop / G), 1, 0.01);
  let L = 0; veh.strips.forEach((q, i) => { for (let k = 0; k < q.nc; k++) L += 0.5 * veh.air.rho * V * V * w.cp(i, (k + 0.5) / q.nc) * q.area / q.nc; }); const F = w.F, lift = F[0] * Math.sin(al) - F[2] * Math.cos(al); check('圧力差の合計と揚力の比', L / lift, 1, 0.03);
  { const a = 8 * E.D2R, u = [V * Math.cos(a), 0, V * Math.sin(a)], on = E.tunnel(veh, u), off = E.tunnel(veh, u, 0.5, false), p = [0, 0, 0], q = [0, 0, 0]; on.velocity([0.02, 0.03, 0.01], p); off.velocity([0.02, 0.03, 0.01], q); check('渦を風下へ伸ばしても翼の前の流れはほぼ同じ（風速比の差）', Math.hypot(...p.map((x, i) => x - q[i])) / V, 0, 0.01);
    const low = z => { on.velocity([-0.5 * Math.cos(a) + z * Math.sin(a), 0.01, -0.5 * Math.sin(a) - z * Math.cos(a)], p); return p[0] * Math.sin(a) - p[2] * Math.cos(a); }; const te = -0.05 * Math.sin(a); check('0.5 m 後ろの吹き下ろしは、風下に伸びた渦の高さで上下対称（上下の比）', low(te + 0.04) / low(te - 0.04), 1, 0.02); }
  w.velocity([2, 0, 0], o); check('はるか風上では一様な風', Math.hypot(...o) / V, 1, 1e-3); w.velocity([-0.1, 0.17, 0], o); check('翼端の外側は吹き上げ（+1）', Math.sign(-(o[2] + v[2])), 1, 0); w.velocity([-0.1, 0.1, 0], o); check('翼の後ろは吹き下ろし（-1）', Math.sign(-(o[2] + v[2])), -1, 0);
}

console.log('--- 動的失速の土台 lowre（風洞試験の図からの読み取り値と照合）');
{ const wing = (engine, h, t, AR) => { const c = 30, b = AR * c / 2, d = E.defaultDesign(); d.engine = engine; d.parts = [E.newSurface({ id: 'wing', name: '翼', role: 'wing', material: 'kent', thickness: t * c, profile: h ? 'cambered' : 'plate', camber: h * 100, points: { A: [0, 0], B: [0, b], C: [c, b], D: [c, 0] }, outline: ['A', 'B', 'C', 'D'] })]; d.clips = { ...d.clips, small: 0, large: 0, jumbo: 0 }; return E.buildVehicle(d, 'std'); };
  const at = (v, a, Re) => E.coeffs(v, a, Re * v.air.mu / v.air.rho / 0.03), err = { std: 0, lowre: 0 };
  for (const [name, h, t, Re, pts] of [['平板', 0, 0.01, 1.3e4, [[0, 0, 0.029], [4.5, 0.36, 0.048], [8.5, 0.67, 0.105], [12, 0.72, 0.18], [16, 0.76, 0.25]]], ['6%反り板', 0.06, 0.01, 1.3e4, [[0, 0.30, 0.053], [4, 0.61, 0.061], [8, 0.97, 0.112], [15, 1.02, 0.25]]]])
    for (const [a, CL, CD] of pts) { const s = at(wing('std', h, t, 6), a, Re), r = at(wing('lowre', h, t, 6), a, Re); err.std += (s.CL - CL) ** 2; err.lowre += (r.CL - CL) ** 2; check(`${name} AR6 迎角${a}° CL（Okamoto ほか 1996）`, r.CL, CL, 0.09); check(`${name} AR6 迎角${a}° CD`, r.CD, CD, 0.023); }
  check('標準エンジンより揚力の誤差が小さい（比）', Math.sqrt(err.lowre / err.std), 0, 0.5);
  for (const [name, h, t, Re, CD] of [['平板', 0, 0.017, 1e3, 0.101], ['平板', 0, 0.017, 1e4, 0.036], ['3%反り板', 0.03, 0.01, 5e3, 0.055], ['12%反り板', 0.12, 0.01, 1e4, 0.099]]) { const v = wing('lowre', h, t, 48); let m = 9; for (let a = -4; a <= 6; a++) m = Math.min(m, at(v, a, Re).CDv); check(`${name} Re=${Re} 最小抗力（Okamoto & Ebina 2016）`, m, CD, 0.004); }
  const up = wing('lowre', 0.04, 0.01, 6), dn = wing('lowre', -0.04, 0.01, 6); check('反りと迎角の符号を反転すると揚力も反転', at(up, 7, 1e4).CL + at(dn, -7, 1e4).CL, 0, 1e-9); check('〃 抗力は同じ', at(up, 12, 1e4).CD - at(dn, -12, 1e4).CD, 0, 1e-9);
  const q = E.clone(refDesign()); delete q.engine; check('指定がなければ標準で計算する', E.coeffs(E.buildVehicle(q, 'fast'), 5, 5).CL - E.coeffs(E.buildVehicle({ ...q, engine: 'std' }, 'fast'), 5, 5).CL, 0, 0); }

console.log('--- 低速実験エンジン（Okamoto & Ebina 2016 の図形データから取り出した値と照合）');
{ const wing = (engine, h, t, AR, cal) => { const c = 30, b = AR * c / 2, d = E.defaultDesign(); d.engine = engine; Object.assign(d.cal, cal || {}); d.parts = [E.newSurface({ id: 'wing', name: '翼', role: 'wing', material: 'kent', thickness: t * c, profile: h ? 'cambered' : 'plate', camber: h * 100, points: { A: [0, 0], B: [0, b], C: [c, b], D: [c, 0] }, outline: ['A', 'B', 'C', 'D'] })]; d.clips = { ...d.clips, small: 0, large: 0, jumbo: 0 }; return E.buildVehicle(d, 'fast'); };
  const sec = (v, a, Re) => { const V = Re * v.air.mu / v.air.rho / 0.03, r = a * Math.PI / 180, F = [0, 0, 0, 0, 0, 0], cg = v.mass.cg, p = v.strips[0].qc, q = 0.5 * v.air.rho * V * V * v.ref.S; E.aero(v, [V * Math.cos(r), 0, V * Math.sin(r)], [0, 0, 0], null, F, null); return { cl: (F[0] * Math.sin(r) - F[2] * Math.cos(r)) / q, cm: (F[4] + (cg[2] * F[0] - cg[0] * F[2]) - (p[2] * F[0] - p[0] * F[2])) / (q * 0.03) }; }; // cm は 25% 翼弦まわり
  const err = { lowre: [0, 0], lowre11: [0, 0] };
  for (const [name, h, t, pts] of [['平板', 0, 0.017, [[2, 0.246, 0.013], [6, 0.717, -0.037], [8, 0.781, -0.062], [10, 0.785, -0.078], [14, 0.796, -0.085], [20, 0.899, -0.100]]], ['3%反り板', 0.03, 0.01, [[0, 0.176, -0.068], [4, 0.591, -0.061], [6, 0.890, -0.067], [8, 1.020, -0.094], [10, 1.055, -0.128], [14, 0.958, -0.149], [20, 0.997, -0.156]]]])
    for (const [a, cl, cm] of pts) { const n = sec(wing('lowre11', h, t, 60), a, 1e4); for (const e in err) { const s = sec(wing(e, h, t, 60), a, 1e4); err[e][0] += (s.cl - cl) ** 2; err[e][1] += (s.cm - cm) ** 2; } check(`${name} 迎角${a}° 揚力係数`, n.cl, cl, 0.1); check(`${name} 迎角${a}° モーメント係数`, n.cm, cm, 0.02); }
  check('土台 lowre に対する揚力の誤差の比', Math.sqrt(err.lowre11[0] / err.lowre[0]), 0, 0.5); check('土台 lowre に対するモーメントの誤差の比', Math.sqrt(err.lowre11[1] / err.lowre[1]), 0, 0.4);
  for (const [a, CL] of [[4.5, 0.36], [8.5, 0.67], [12, 0.72], [16, 0.76]]) check(`合わせ込みに使っていない値: 平板 AR6 迎角${a}° CL（Okamoto ほか 1996）`, sec(wing('lowre11', 0, 0.01, 6), a, 1.3e4).cl, CL, 0.09);
  for (const a of [3, 9, 25]) { const u = sec(wing('lowre11', 0.04, 0.01, 6), a, 1e4), d = sec(wing('lowre11', -0.04, 0.01, 6), -a, 1e4); check(`反りと迎角の符号を反転すると、揚力とモーメントも反転（${a}°）`, Math.abs(u.cl + d.cl) + Math.abs(u.cm + d.cm), 0, 1e-9); }
  { const a = sec(wing('lowre11', 0.03, 0.01, 6), 6, 1e4), b = sec(wing('lowre11', 0.03, 0.01, 6, { cp: 5 }), 6, 1e4); check('位置のずれ 5% で、揚力は変わらない', b.cl - a.cl, 0, 1e-12); check('　モーメントは揚力の約 5% ぶん機首下げになる', (b.cm - a.cm) / a.cl, -0.05, 0.004); }
  { let m = 0, p = null; for (let a = -10; a <= 30; a += 0.05) { const s = sec(wing('lowre11', 0.03, 0.01, 6), a, 8e3); if (p) m = Math.max(m, Math.abs(s.cl - p.cl), Math.abs(s.cm - p.cm)); p = s; } check('迎角を 0.05° ずつ変えたときの最大の段差', m, 0, 0.012); }
  { const d = E.defaultDesign(); d.engine = 'lowre11'; const T = E.clone(d); T.cal.cp = -4; const fl = [[-35, 2.25], [-20, 2], [-60, 2.25]].map(([elev, height]) => { const c = E.clone(T); Object.assign(c.launch, { elev, height }); const r = E.simulate(E.buildVehicle(c, 'fast')); return { elev, height, distance: r.straight, time: r.time, track: r.track.filter((q, i) => i % 3 === 0).map(q => [q.t, q.x, q.h]) }; });
    const r = E.fit(d, fl, ['cp', 'cdScale']); check('合わせ込み: 揚力の位置のずれの復元 [% 翼弦]', r.cal.cp, -4, 0.5); check('　推定後の飛距離 [m]', r.pred[0].distance, fl[0].distance, 0.05); } }

console.log('--- 動的失速エンジン');
{ const mk = (eng, cal) => { const d = sample('低速実験で選んだ全翼機'); d.launch.elev = -45; d.engine = eng; Object.assign(d.cal, cal || {}); return d; }, run = (d, o) => E.simulate(E.buildVehicle(d, 'std'), o);
  const lo = run(mk('lowre')), z = run(mk('dyn', { tauSep: 0, tauLag: 0 })), dy = run(mk('dyn'));
  check('時定数 0 なら土台 lowre と同じ飛距離 [m]', z.distance - lo.distance, 0, 1e-9);
  { const a = E.coeffs(E.buildVehicle(mk('dyn'), 'std'), 30, 1e4), b = E.coeffs(E.buildVehicle(mk('lowre'), 'std'), 30, 1e4); check('時間を含まない空力係数は土台 lowre と同じ（迎角30°の CL）', a.CL - b.CL, 0, 1e-12); }
  const onset = r => { const p = r.track.find(p => p.t > 0.3 && p.stall > 0.1); return p ? p.t : 99; };
  check('迎角が上がる頂点で、失速が始まる時刻が遅れる [s]', Math.min(0, onset(dy) - onset(lo) - 0.05), 0, 0);
  check('失速の割合の最大は静的な計算より小さい（はく離が育ちきる前に迎角が戻る）', Math.max(0, Math.max(...dy.track.filter(p => p.t > 0.3).map(p => p.stall)) - Math.max(...lo.track.filter(p => p.t > 0.3).map(p => p.stall))), 0, 0);
  check('刻み依存 [m]', dy.distance - run(mk('dyn'), { dt: 5e-4 }).distance, 0, 0.04);
  { const d = mk('dyn'), T = E.clone(d); T.cal.tauSep = 5; T.cal.tauLag = 1; // 既知の遅れを与えた仮想機の動画軌跡から推定できるか
    const fl = [[-35, 2.25], [-20, 2.25], [-50, 2]].map(([elev, height]) => { const c = E.clone(T); Object.assign(c.launch, { elev, height }); const r = E.simulate(E.buildVehicle(c, 'fast')); return { elev, height, distance: r.straight, time: r.time, track: r.track.filter((p, i) => i % 3 === 0).map(p => [p.t, p.x, p.h]) }; });
    const r = E.fit(d, fl, ['tauSep', 'tauLag']); check('合わせ込み: はく離の始まりの遅れの復元', r.cal.tauLag, 1, 0.4); check('合わせ込み: 推定後の飛距離 [m]', r.pred[0].distance, fl[0].distance, 0.05); }
  const big = run(mk('dyn', { tauSep: 10, tauLag: 12 })); check('時定数を最大にしても発散しない', +(big.end === 'ground'), 1, 0); }

console.log('--- 実測した質量と重心');
{ const d = E.defaultDesign(); Object.assign(d.measured, { use: true, mass: 2.3, cg: 49 });
  const prop = q => { const m = E.buildVehicle(q, 'fast').mass; return [m.m * 1000, -m.cg[0] * 1000]; }, calc = q => prop({ ...q, measured: { use: false } });
  const same = E.applyVars(d, ['wing:x'], [E.getVar(d, 'wing:x')]); check('形を変えなければ実測の質量のまま [g]', prop(same)[0], 2.3, 1e-9); check('　実測の重心のまま [mm]', prop(same)[1], 49, 1e-9);
  const n = E.applyVars(d, ['clips.jumbo', 'wing:x'], [2, 40]), [m0, x0] = calc(d), [m1, x1] = calc(n); check('変数で形を変えても実測値を使い続ける', +n.measured.use, 1, 0);
  check('　質量は、実測値 + 計算値の増減 [g]', prop(n)[0], 2.3 + m1 - m0, 1e-9); check('　重心も、実測との差を引き継ぐ [mm]', prop(n)[1], (2.3 * 49 + m1 * x1 - m0 * x0) / (2.3 + m1 - m0), 1e-9);
  const e = E.applyVars(d, ['launch.elev'], [-30]); check('投下条件だけなら実測値は変わらない', Math.abs(e.measured.mass - 2.3) + Math.abs(e.measured.cg - 49), 0, 0);
  const zero = Object.fromEntries(Object.keys(E.SIGMAS).map(k => [k, 0])), diff = (q, s) => { const c = E.perturb(q, { ...zero, ...s }, 2), a = prop(q), b = prop(c); return [b[0] - a[0], b[1] - a[1], c]; }, off = E.defaultDesign();
  const [dm, , c] = diff(d, { mass: 10 }), k = c.error.clipScale - 1; check('実測値を使っても、クリップ質量のばらつきが質量に出る [g]', dm, E.clipMass(d) * k, 1e-9); check('　実測値を使わないときと同じ増減 [g]', dm, diff(off, { mass: 10 })[0], 1e-9);
  check('重心の位置のばらつきが効く（実測・計算値とも同じ）[mm]', diff(d, { cg: 1 })[1], diff(off, { cg: 1 })[1], 1e-9); check('　ばらつきの大きさが 0 でない', +(Math.abs(diff(d, { cg: 1 })[1]) > 0.01), 1, 0); }

console.log('--- 最適化で形を変えても、部品のつながりを保つ');
{ // engine.js の links とは別の方法で、付け根の線から、ほかの部品までのいちばん近い距離を測る
  const cloud = p => {
    if (!E.isS(p)) return Array.from({ length: 61 }, (_, i) => i / 60).flatMap(t => [-1, 0, 1].flatMap(y => [-1, 0, 1].map(z => [p.from[0] + (p.to[0] - p.from[0]) * t, p.from[1] + (p.to[1] - p.from[1]) * t + y * p.width / 2, p.from[2] + (p.to[2] - p.from[2]) * t + z * p.height / 2])));
    const [a, b] = E.vRange(p); return Array.from({ length: 41 }, (_, i) => line(p, a + (b - a) * i / 40)).flat();
  };
  const line = (p, v) => { const g = E.frame(p)(v), [a, b] = E.chordAt(p, v), si = p.place.roll < 45 ? Math.sin(p.place.incidence * Math.PI / 180) : 0; return Array.from({ length: 21 }, (_, i) => a + (b - a) * i / 20).map(u => [p.place.x + u, p.place.y + g.y, p.place.z + g.z - u * si]); };
  const apart = d => { // いちばん離れている面の、すき間 [mm]
    const P = d.parts.filter(p => p.enabled), C = new Map(P.map(p => [p, cloud(p)])); let worst = 0;
    for (const p of P) { if (!E.isS(p)) continue; const [lo] = E.vRange(p); if (p.mirror && p.place.y === 0) worst = Math.max(worst, 2 * lo); if (P.length < 2) continue; let m = 1e9; for (const a of line(p, Math.max(0, lo))) for (const q of P) if (q !== p) for (const b of C.get(q)) m = Math.min(m, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])); worst = Math.max(worst, m); }
    return worst;
  };
  const r = E.rng(11);
  for (const k in E.TEMPLATES) {
    const d = E.TEMPLATES[k].make(), V = E.vars(d), ids = V.map(v => v.id); let worst = 0;
    for (let i = 0; i < 25; i++) worst = Math.max(worst, apart(E.applyVars(d, ids, V.map(v => v.lo + r.u() * (v.hi - v.lo)))));
    check(`${E.TEMPLATES[k].label}: 全項目を無作為に動かしたときの、最大のすき間 [mm]`, worst, 0, 4);
    const s = E.applyVars(d, ids, ids.map(i => E.getVar(d, i))); let e = 0; const cmp = (a, b) => { for (const q in a) if (a[q] && typeof a[q] === 'object') cmp(a[q], b[q]); else if (typeof a[q] === 'number') e = Math.max(e, Math.abs(a[q] - b[q])); }; cmp(d, s);
    check('　同じ値を当てはめても形は変わらない', e, 0, 1e-9);
  }
  const d = E.TEMPLATES.normal.make(), w = d.parts.find(p => p.id === 'wing'), t = E.clone(w); [t.points[t.outline[0]], t.points[t.outline[1]]] = [t.points[t.outline[1]], t.points[t.outline[0]]];
  check('ねじれた輪郭を見分ける', +E.crossed(t) - +E.crossed(w), 1, 0); }

console.log('--- 2段の主翼（Prandtl の複葉理論との比較）');
{ const w = (id, z) => E.newSurface({ id, name: id, role: 'wing', place: { x: 40, z }, points: { A: [0, 0], B: [0, 90], C: [30, 90], D: [30, 0] } });
  const k = z => { const d = E.defaultDesign(); d.parts = z ? [w('w1', 0), w('w2', z)] : [w('w1', 0)]; const v = E.buildVehicle(d, { w: [12, 4], h: [5, 2], v: [5, 2] }), a = E.coeffs(v, 1, 5), b = E.coeffs(v, 3, 5); return (b.CDi - a.CDi) / (b.CL ** 2 - a.CL ** 2); }, k1 = k(0);
  for (const g of [0.1, 0.2, 0.3]) check(`間隔が翼幅の ${g} 倍: 同じ揚力での誘導抗力（単葉を1とする）`, k(g * 180) / k1 / 2, (1 + (1 - 0.66 * g) / (1.05 + 3.7 * g)) / 2, 0.012); }

console.log('--- 全形状の探索');
{ const SH = require('../js/shared.js')(E), X = require('../js/explore.js')(E), st = SH.cleanState(null), all = [0, 1, 2, 3, 4, 5], ctx = X.context(st, all, 0), other = SH.cleanState({ design: E.TEMPLATES.canard.make() });
  check('形の種類の数（主翼5 × 平面形5 × 尾翼18）', new Set(X.CATS.map((_, c) => X.label(c))).size, 450, 0);
  other.design.launch = E.clone(st.design.launch); const strip = c => { const q = E.clone(c); Object.assign(q.base, { name: '', clips: 0 }); return JSON.stringify(q); }; check('いまの設計の形を使わない', +(strip(X.context(other, all, 0)) === strip(ctx)), 1, 0);
  const B = Array.from({ length: 16 }, (_, i) => X.sample(123, i)); check('16形ごとに、すべての寸法が全範囲を1回ずつ通る', Math.min(...X.DIMS.map((_, k) => new Set(B.map(u => Math.min(15, Math.floor(u[k] * 16)))).size)), 16, 0);
  const D2 = Math.PI / 180, cloud = p => { // 部品の点群
    if (!E.isS(p)) return Array.from({ length: 81 }, (_, i) => i / 80).flatMap(t => [-0.5, 0, 0.5].flatMap(y => [-0.5, 0, 0.5].map(z => [p.from[0] + (p.to[0] - p.from[0]) * t, y * p.width, p.from[2] + z * p.height])));
    const [a, b] = E.vRange(p), F = E.frame(p), si = p.place.roll < 60 ? Math.sin(p.place.incidence * D2) : 0; return Array.from({ length: 41 }, (_, i) => a + (b - a) * i / 40).flatMap(v => { const g = F(v), c = E.chordAt(p, v); return Array.from({ length: 17 }, (_, j) => c[0] + (c[1] - c[0]) * j / 16).map(u => [p.place.x + u, p.place.y + g.y, p.place.z + g.z - u * si]); });
  };
  const joined = d => { const C = d.parts.map(cloud), seen = new Set([0]), q = [0], near = (P, Q) => P.some(a => Q.some(b => Math.abs(a[0] - b[0]) < 3 && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 3)); while (q.length) { const i = q.pop(); C.forEach((c, j) => { if (!seen.has(j) && near(C[i], c)) { seen.add(j); q.push(j); } }); } return seen.size === C.length; };
  let bad = 0, big = 0, n = 0, twist = 0, same = 0; for (let c = 0; c < X.CATS.length; c += 2) { const H = X.shape(c, X.sample(c, c % 5), ctx); n++; if (!H) { bad++; continue; } if (!joined(H.d)) bad++; big = Math.max(big, E.extents(H.d).dist); if (H.d.parts.some(p => E.isS(p) && E.crossed(p))) twist++; if (JSON.stringify(E.extents(SH.cleanDesign(H.d))) === JSON.stringify(E.extents(H.d))) same++; }
  check(`${n}機の無作為な形のうち、部品が離れたもの`, bad, 0, 0); check('　輪郭がねじれたもの', twist, 0, 0); check('　最も離れた2点間の最大 [mm]', big, 190, 10); check('　保存と読み込みで形が変わらないもの', same, n, 0);
  const u = X.sample(98, 1), r = X.trial({ c: 98, u, t0: null, ctx }), d = X.design(98, { ...r, u }, ctx); check('複葉（2段）: 記録から作り直した機体の飛距離 [m]', E.simulate(E.buildVehicle(d, 'fast'), { lite: true, coarse: true }).distance, r.dist, 1e-3);
  { let n = 0, ng = 0; for (let c = 0; c < 360; c += 18) for (let i = 0; i < 6; i++) { const u = X.sample(c, i), H = X.shape(c, u, ctx); if (!H || !H.d.parts.some(p => p.type === 'body')) continue; n++; try { X.design(c, { u, t: [0.5, 0.5, 0.5, 0.5] }, ctx); } catch { ng++; } } check(`尾翼がなく胴体のある ${n} 機のうち、釣り合わせられないもの`, n > 10 ? ng : -1, 0, 0); }
  { const Q = X.start(ctx, { w: ['mono', 'bi'] }); check('主翼の選択（2 × 平面形5 × 尾翼18）', X.active(Q).length, 180, 0);
    const P = X.start(ctx), good = X.CATS.findIndex(q => q.w === 0 && q.p === 2 && q.t === 0), lone = X.CATS.findIndex(q => q.w === 4 && q.p === 0 && q.t === 16); P.round = 8;
    P.cells.forEach((q, c) => { q.n = 8; const near = X.CATS[c].w === 0 && X.CATS[c].p === 2; q.r = { u: [], t: [], pen: 0, s: c === good ? 0.8 : near ? 6 : c === lone ? 1.2 : 1 }; });
    check('除外: 残りの30%を除く', X.prune(P), 135, 0); check('　自分の値が低くても、近い種類が良ければ残す', P.cells[good].off || 0, 0, 0); check('　除外しても結果は残る', P.cells.filter(q => q.r).length, 450, 0);
    X.setOff(P, P.cells.findIndex(q => q.off), false); check('　戻せる', X.active(P).length, 316, 0); let k = 0; while (X.prune(P) && k < 50) k++; check('　残す数より減らさない', X.active(P).length, 45, 0);
    const O = { v: 1, ctx, round: 3, pos: 890, n: 5, ok: 1, sec: 1, hist: [], cells: X.CATS.map(() => ({ n: 3, r: null, sig: 0.15 })) }; check('前の版の記録も続きから使える（周の残り）', +X.valid(O) * X.upgrade(O).todo.length, 10, 0); }
  const S0 = X.start(ctx); check('保存した記録を読める', +X.valid(JSON.parse(JSON.stringify(S0))), 1, 0); check('壊れた記録は読まない', +X.valid({ v: 1, ctx, cells: [] }), 0, 0); }

console.log('--- 釣り合いの探索と、探索用の粗い刻み');
{ for (const q of ['fast', 'std', 'fine']) { const d = sample('低速実験で選んだ全翼機'); d.engine = 'lowre'; const t = E.findTrim(E.buildVehicle(d, q)); check(`18°付近の釣り合いを、格子 ${q} でも見つける [°]`, t ? t.alpha : 99, 18.3, 1); }
  for (const e of Object.keys(E.ENGINES)) { let m = 0; for (const { d } of GLIDERS()) { if (e === 'dyn' && d.name === '全翼機') continue; /* 転げ回って落ちるので、わずかな差が飛距離に出る。粗い刻みは最適化の探索中だけに使う */ d.engine = e; const v = E.buildVehicle(d, 'fast'); m = Math.max(m, Math.abs(E.simulate(v, { lite: true, coarse: true }).distance - E.simulate(v, { lite: true }).distance)); } check(`粗い刻みの飛距離の差の最大（${E.ENGINES[e]}）[m]`, m, 0, e === 'dyn' ? 0.05 : 0.005); } }

console.log('--- 最適化・合わせ込み');
{ const c = E.cmaes([0.9, 0.1, 0.5, 0.2], 0.3); let best = 1e9;
  for (let g = 0; g < 150; g++) { const J = c.ask().map(x => x.reduce((s, v, i) => s + 10 ** i * (v - 0.3 - 0.1 * i) ** 2, 0)); best = Math.min(best, ...J); c.tell(J); }
  check('CMA-ES: 4次元・条件数1000 の2次関数', best, 0, 1e-8); }
{ const d = refDesign(), T = E.clone(d); T.cal.cdScale = 1.35; T.cal.dTail = -0.6; // 既知の誤差を与えた仮想機を復元できるか
  const fl = [[5, 0], [6, 5], [7, 15], [9, 10], [9, 30], [4.5, -5]].map(([V, elev]) => { const c = E.clone(T); Object.assign(c.launch, { V, elev }); const r = E.simulate(E.buildVehicle(c, 'fast')); return { V, elev, height: c.launch.height, distance: r.straight, time: r.time }; });
  const r = E.fit(d, fl, ['cdScale', 'dTail']); check('合わせ込み: 抗力倍率の復元', r.cal.cdScale, 1.35, 0.05); check('合わせ込み: 尾翼角の復元 [°]', r.cal.dTail, -0.6, 0.1); }

{ const S = require('../js/shared.js')(E), en = e => S.cleanDesign({ ...E.defaultDesign(), engine: e }).engine; check('選べるエンジンは 標準・動的失速・低速実験', +(Object.values(E.ENGINES).join() === '標準,動的失速,低速実験'), 1, 0); check('前の低速実験のファイルは、今の低速実験で開く', +(en('lowre') === 'lowre11' && en('lowre11') === 'lowre11' && en('dyn') === 'dyn'), 1, 0); }
{ const S = require('../js/shared.js')(E), fs = require('fs'), dir = require('path').join(__dirname, '..', '機体例'); for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')) : []) { let ok = 0; try { ok = +Number.isFinite(E.simulate(E.buildVehicle(S.parseFile(fs.readFileSync(dir + '/' + f, 'utf8')).design, 'fast'), { lite: true }).distance); } catch { /* 不合格として示す */ } check(`機体例「${f}」を開いて飛ばせる`, ok, 1, 0); } }
{ check('ひな形は6種', +(Object.keys(E.TEMPLATES).join() === 'normal,flyingwing,flyingwing11,canard,vtail,twinfin'), 1, 0);
  for (const [k, elev, m] of [['normal', -45, 4.77], ['flyingwing', -56.85, 5.14], ['flyingwing11', -45, 10.24], ['canard', -45, 0.99], ['vtail', -45, 5.47], ['twinfin', -45, 5]]) { const t = E.TEMPLATES[k], d = t.make(); check(`ひな形「${t.label}」の投下角 [°]`, t.elev, elev, 0); d.launch.elev = t.elev; check('　飛距離 [m]', E.simulate(E.buildVehicle(d, 'std')).distance, m, 0.02); } }

console.log(ng ? `\n${ng} 件失敗` : '\nすべて合格'); process.exit(ng ? 1 : 0);
