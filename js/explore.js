/* 全形状の探索。いまの設計を出発点にせず、形の種類（主翼の配置 × 平面形 × 尾翼）を総当たりし、
 * どの種類にも同じ回数を割り当てて、寸法を全範囲から選ぶ。Worker にも関数ごと渡すので、外の変数は使わない */
function createExplorer(E) {
  'use strict';
  const { D2R, newSurface, newBody, clone, isS } = E, clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  // ------------------------------------------------------------------ 形の種類
  const WINGS = [['mono', '単葉', 1, 0], ['bi', '複葉（2段）', 2, 0], ['tri', '三葉（3段）', 3, 0], ['tandem', '串型（前後2枚）', 1, 1], ['bitandem', '串型の複葉（前後2段）', 2, 2]]; // 鍵、名前、前の段数、後ろの段数
  const PLANS = [['rect', '矩形'], ['taper', 'テーパー・楕円'], ['swept', '後退'], ['forward', '前進'], ['delta', 'デルタ']];
  const TAILS = [['none', '尾翼なし'], ['tail', '水平尾翼'], ['canard', '先尾翼'], ['both', '先尾翼＋水平尾翼']].flatMap(([t, l]) => [['none', 'なし'], ['center', '中央'], ['twin', '左右'], ['triple', '3枚']].map(([f, m]) => ({ tail: t, fin: f, group: l, sub: m })))
    .concat([{ tail: 't', fin: 'center', group: 'T字', sub: '中央' }, { tail: 'v', fin: 'none', group: 'V字', sub: '—' }]);
  const CATS = WINGS.flatMap((w, wi) => PLANS.flatMap((p, pi) => TAILS.map((t, ti) => ({ w: wi, p: pi, t: ti }))));
  const label = c => { const { w, p, t } = CATS[c], T = TAILS[t]; return `${WINGS[w][1]}・${PLANS[p][1]}・${T.group}${T.tail === 'v' || T.tail === 't' ? '' : `・垂直${T.fin === 'none' ? 'なし' : T.sub}`}`; };
  const STOCK = [['balsa', 1.5], ['balsa', 3], ['kent', 0.24], ['styrene', 1], ['styrene', 1.5], ['styrene', 3]]; // 使える素材と板厚 [mm]

  // 試す種類を選ぶ項目。T字は垂直尾翼が中央だけ、V字は垂直尾翼なしだけなので、垂直尾翼の選択は関係しない
  const GROUPS = [['w', '主翼', WINGS.map(w => [w[0], w[1]])], ['p', '平面形', PLANS], ['t', '尾翼', [['none', 'なし'], ['tail', '水平尾翼'], ['canard', '先尾翼'], ['both', '先尾翼＋水平尾翼'], ['t', 'T字'], ['v', 'V字']]], ['f', '垂直尾翼（T字・V字を除く）', [['none', 'なし'], ['center', '中央'], ['twin', '左右'], ['triple', '3枚']]]];
  const everything = () => Object.fromEntries(GROUPS.map(([k, , L]) => [k, L.map(o => o[0])]));
  const chosen = (c, sel) => { const q = CATS[c], T = TAILS[q.t]; return sel.w.includes(WINGS[q.w][0]) && sel.p.includes(PLANS[q.p][0]) && sel.t.includes(T.tail) && (T.tail === 't' || T.tail === 'v' || sel.f.includes(T.fin)); };

  // ------------------------------------------------------------------ 寸法（すべて 0～1 に正規化）
  const DIMS = ['size', 'ar', 'wmat', 'flat', 'camber', 'taper', 'bulge', 'sweep', 'dih', 'bend', 'bendOn', 'brk', 'twist', 'inc', 'gap', 'stagger', 'spanR', 'chordR', 'decal', 'strutY', 'strutC', 'rearGap', 'rearSpan', 'rearChord', 'rearSide', 'body', 'side', 'nose', 'aft', 'bw', 'bh',
    'tArea', 'tAr', 'tTaper', 'tSweep', 'tMat', 'tGap', 'vee', 'cArea', 'cAr', 'cTaper', 'cSweep', 'cMat', 'cGap', 'fArea', 'fAr', 'fTaper', 'fSweep', 'fMat', 'elev', 'elevSpan'], ND = DIMS.length, NT = 4;
  const hash = (...a) => { let h = 2166136261; for (const v of a) { h = Math.imul(h ^ (v + 0x9e37), 16777619); h ^= h >>> 13; } return h >>> 0; };
  /* 種類 c の i 番目の寸法。16個ごとに、どの寸法も範囲の16等分を1回ずつ通る（ラテン超方格）。番号だけで決まるので、途中で止めても続きから進められる */
  function sample(c, i) {
    const b = Math.floor(i / 16), j = i % 16, u = [], r = E.rng(hash(c, i, 7));
    for (let k = 0; k < ND; k++) { const q = E.rng(hash(c, b, k + 101)), o = Array.from({ length: 16 }, (_, n) => n); for (let n = 15; n > 0; n--) { const m = Math.floor(q.u() * (n + 1)); [o[n], o[m]] = [o[m], o[n]]; } u.push(Math.floor((o[j] + r.u()) / 16 * 1e4) / 1e4); }
    return u;
  }

  // 平面形。b: 翼幅（面に沿った長さ）、cm: 平均翼弦。前縁・後縁の [外向き, 後ろ向きの位置, 翼弦] を付け根・折れ目・翼端の順に返す
  function planform(kind, b, cm, u) {
    const s = b / 2, m = 0.3 + 0.5 * u.brk, d = kind === 'delta', tp = kind === 'rect' ? 1 : d ? 0.03 + 0.2 * u.taper : kind === 'taper' ? 0.15 + 0.75 * u.taper : 0.3 + 0.7 * u.taper, bg = kind === 'taper' ? 1 + 0.35 * u.bulge : 1;
    const cMid = (1 + (tp - 1) * m) * bg, mean = (1 + cMid) / 2 * m + (cMid + tp) / 2 * (1 - m), cr = cm / mean, ct = Math.max(4, tp * cr), c = [cr, cMid * cr, ct], y = [0, m * s, s];
    let x;
    if (kind === 'delta') { const te = Math.tan((-20 + 40 * u.sweep) * D2R); x = y.map((v, i) => cr + te * v - c[i]); }
    else { const a = kind === 'rect' ? 0 : kind === 'taper' ? -8 + 20 * u.sweep : kind === 'swept' ? 12 + 38 * u.sweep : -10 - 30 * u.sweep; x = y.map((v, i) => 0.25 * (cr - c[i]) + Math.tan(a * D2R) * v); }
    return y.map((v, i) => [v, x[i], c[i]]);
  }
  const simple = (area, ar, taper, sweep, pair) => { // 尾翼。pair なら左右1組の片側、そうでなければ1枚
    const b = Math.sqrt(area * ar), h = pair ? b / 2 : b, cr = 2 * area / b / (1 + taper), ct = Math.max(3, taper * cr), dx = Math.tan(sweep * D2R) * h + 0.25 * (cr - ct);
    return { points: { A: [0, 0], B: [Math.max(0, dx), h], C: [Math.max(0, dx) + ct, h], D: [cr, 0] }, cr, h, ct, dx: Math.max(0, dx) };
  };
  const over = (a, b) => { let m = 0; for (const p of a) for (const q of b) for (const o of E.overlaps({ parts: [{ ...p, role: 'wing' }, { ...q, role: 'tail' }] }, 15)) m = Math.max(m, o.len); return m; }; // 前後の重なり [mm]
  const yAt = (p, y) => { const F = E.frame(p), [a, b] = E.vRange(p); let lo = a, hi = b; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (F(m).y < y) lo = m; else hi = m; } return (lo + hi) / 2; }; // 左右位置 y になる、面の上の位置

  const drop = (s, u) => -u * Math.sin(s.place.incidence * D2R); // 取付角で、付け根の前縁から u 後ろの位置が下がる量

  // 倍率 k で部品を並べる。前から 先尾翼 → 主翼 → 後ろの主翼 → 水平尾翼 の順に、重ならないように後ろへ送る
  function layout(c, u, k, mats) {
    const { w, p, t } = CATS[c], [, , nF, nR] = WINGS[w], plan = PLANS[p][0], T = TAILS[t], L = (a, b, v) => a + (b - a) * v, mat = v => { const [material, thickness] = mats[Math.min(mats.length - 1, Math.floor(v * mats.length))]; return { material, thickness }; };
    const b = 180 * k, cm = b / Math.exp(L(Math.log(1.5), Math.log(10), u.ar)), S = b * cm, parts = [], hasTail = T.tail !== 'none', body = hasTail || nR > 0 || u.body < 0.5, bw = body ? L(3, 6, u.bw) : 0, bh = body ? L(3, 6, u.bh) : 0, up = body ? (u.side < 0.75 ? 1 : -1) * bh / 2 : 0;
    const camber = u.flat < 0.2 ? 0 : L(0.5, 10, u.camber), bend = u.bendOn < 0.4 ? 0 : L(-25, 35, u.bend), dih = L(-4, 25, u.dih), trimWing = !hasTail && !nR;
    const stack = (n, tag, name, x0, z0, sp, ch, role) => Array.from({ length: n }, (_, j) => {
      const f = planform(plan, b * sp * L(0.6, 1.2, u.spanR) ** j, cm * ch * L(0.6, 1.2, u.chordR) ** j, u), mid = bend || Math.abs(f[1][2] - (f[0][2] + (f[2][2] - f[0][2]) * f[1][0] / f[2][0])) > 0.05, P = { A: [f[0][1], 0], C: [f[2][1], f[2][0]], D: [f[2][1] + f[2][2], f[2][0]], F: [f[0][1] + f[0][2], 0] }, lines = [];
      if (mid) { P.B = [f[1][1], f[1][0]]; P.E = [f[1][1] + f[1][2], f[1][0]]; if (bend) lines.push({ type: 'fold', from: 'B', to: 'E', angle: bend, mode: 'same' }); }
      if (trimWing) { const fr = L(0.12, 0.4, u.elev), v0 = f[2][0] * (mid ? f[1][0] / f[2][0] : L(0, 0.7, u.elevSpan)), g = v => { const [q, r] = v <= f[1][0] ? [f[0], f[1]] : [f[1], f[2]], a = (v - q[0]) / (r[0] - q[0]); return q[1] + (r[1] - q[1]) * a + (q[2] + (r[2] - q[2]) * a) * (1 - fr); }; P.H = [g(v0), v0]; P.I = [g(f[2][0]), f[2][0]]; lines.push({ type: 'hinge', from: 'H', to: 'I', angle: 0, mode: 'same' }); }
      return newSurface({ id: tag + (j ? j + 1 : ''), name: name + (n > 1 ? `${j + 1}段目` : ''), role, ...mat(u.wmat), profile: camber ? 'cambered' : 'plate', camber, twist: L(-6, 3, u.twist), place: { x: x0 + j * L(-1, 1, u.stagger) * cm, z: z0 + j * Math.max(16, L(0.4, 1.8, u.gap) * cm), incidence: L(0, 8, u.inc) + (j ? L(-4, 4, u.decal) : 0), roll: dih }, points: P, outline: mid ? ['A', 'B', 'C', 'D', 'E', 'F'] : ['A', 'C', 'D', 'F'], lines });
    });
    const rootTE = q => Math.max(...q.map(s => s.place.x + s.points.F[0])), move = (q, dx) => q.forEach(s => { s.place.x += dx; }), trim = [];
    let x = L(0, 2.5, u.nose) * cm; if (!body) x = 0;
    if (T.tail === 'canard' || T.tail === 'both') {
      const q = simple(S * L(0.08, 0.6, u.cArea), L(1.5, 7, u.cAr), L(0.3, 1, u.cTaper), L(0, 35, u.cSweep), true); x = Math.min(x, 0.3 * cm);
      const s = newSurface({ id: 'canard', name: '先尾翼', role: 'tail', ...mat(u.cMat), place: { x, z: up, incidence: 0 }, points: q.points }); parts.push(s); trim.push(s); x += q.cr + L(0.1, 4, u.cGap) * cm;
    }
    const front = stack(nF, 'wing', '主翼', x, up, 1, 1, 'wing'); for (let i = 0; i < 4 && parts.length; i++) { const o = over(front, parts); if (!o) break; move(front, o + 1); } let end = rootTE(front), last = front, rear = [];
    if (nR) { const side = u.rearSide < 0.5 ? up : -up; rear = stack(nR, 'rear', '後ろの主翼', end + L(0.1, 3, u.rearGap) * cm, side, L(0.4, 1.2, u.rearSpan), L(0.5, 1.2, u.rearChord), 'tail'); for (let i = 0; i < 4; i++) { const o = over(front, rear); if (!o) break; move(rear, o + 1); } end = rootTE(rear); last = rear; }
    // 翼と翼の間の支柱（翼端に置けば箱型の翼になる）
    for (const [q, id] of [[front, 'strut'], [rear, 'rstrut']]) for (let j = 0; j + 1 < q.length; j++) {
      const lo = q[j], hi = q[j + 1], tip = Math.min(...[lo, hi].map(s => E.frame(s)(E.vRange(s)[1]).y)), y = tip * L(0.2, 0.999, u.strutY), vl = yAt(lo, y), vh = yAt(hi, y), cl = E.chordAt(lo, vl), ch = E.chordAt(hi, vh), z = lo.place.z + E.frame(lo)(vl).z + drop(lo, (cl[0] + cl[1]) / 2), h = hi.place.z + E.frame(hi)(vh).z + drop(hi, (ch[0] + ch[1]) / 2) - z; if (h < 3) return null;
      const cs = Math.max(4, L(0.15, 1, u.strutC) * Math.min(cl[1] - cl[0], ch[1] - ch[0])), xl = lo.place.x + (cl[0] + cl[1] - cs) / 2, xh = hi.place.x + (ch[0] + ch[1] - cs) / 2;
      parts.push(newSurface({ id: id + (j ? j + 1 : ''), name: '翼間の支柱', role: 'fin', ...mat(u.fMat), place: { x: xl, y, z, roll: 90 }, points: { A: [0, 0], B: [xh - xl, h], C: [xh - xl + cs, h], D: [cs, 0] } }));
    }
    parts.push(...front, ...rear);
    const nf = { none: 0, center: 1, twin: 2, triple: 3 }[T.fin], fq = nf ? simple(S * L(0.03, 0.3, u.fArea) / nf, L(0.6, 3.5, u.fAr), L(0.25, 1, u.fTaper), L(0, 45, u.fSweep), false) : null, fin = (id, name, mirror, place) => newSurface({ id, name, role: 'fin', mirror, ...mat(u.fMat), place: { roll: 90, ...place }, points: clone(fq.points) });
    let tail = null;
    if (['tail', 'both', 'v', 't'].includes(T.tail)) {
      const q = simple(S * L(0.08, 0.6, u.tArea), L(1.5, 7, u.tAr), L(0.3, 1, u.tTaper), L(0, 35, u.tSweep), true);
      if (T.tail === 't') { x = end + L(0.1, 4, u.tGap) * cm; tail = newSurface({ id: 'htail', name: '水平尾翼', role: 'tail', ...mat(u.tMat), place: { x: x + fq.dx, z: bh / 2 + fq.h }, points: q.points }); }
      else tail = newSurface({ id: 'htail', name: T.tail === 'v' ? 'V尾翼' : '水平尾翼', role: 'tail', ...mat(u.tMat), place: { x: end + L(0.1, 4, u.tGap) * cm, z: up, roll: T.tail === 'v' ? L(25, 55, u.vee) : 0 }, points: q.points });
      for (let i = 0; i < 4; i++) { const o = over([...front, ...rear], [tail]); if (!o) break; move([tail], o + 1); }
      parts.push(tail); trim.length = 0; trim.push(tail); end = Math.max(end, T.tail === 't' ? tail.place.x - fq.dx + fq.cr : tail.place.x + q.cr);
    } else if (body && !nR && !trim.length) end += L(0, 2, u.aft) * cm;
    if (!trim.length) trim.push(...rear);
    const top = last[last.length - 1];
    if (nf === 1 || nf === 3) {
      if (T.tail === 't') parts.push(fin('fin', '垂直尾翼', false, { x: tail.place.x - fq.dx, z: bh / 2 }));
      else if (body && (last.length === 1 || tail || T.tail === 'canard')) { const xf = !tail && last.length > 1 ? Math.max(end + 1, rootTE(last) + 1) : end - fq.cr; if (tail && last.length > 1 && xf < rootTE(last)) end = rootTE(last) + 1 + fq.cr; else end = Math.max(end, xf + fq.cr); parts.push(fin('fin', '垂直尾翼', false, { x: end - fq.cr, z: bh / 2 })); }
      else parts.push(fin('fin', '垂直尾翼', false, { x: top.place.x + top.points.F[0] - fq.cr, z: top.place.z + drop(top, top.points.F[0] - fq.cr / 2) }));
    }
    if (nf > 1) { const s = tail || top, vt = E.vRange(s)[1], g = E.frame(s)(vt), ct = E.chordAt(s, vt); parts.push(fin('tipfin', '左右の垂直翼', true, { x: s.place.x + ct[1] - fq.cr, y: g.y, z: s.place.z + g.z + drop(s, (ct[0] + ct[1]) / 2) })); }
    let x0 = 0; for (const s of parts) x0 = Math.min(x0, ...s.outline.map(n => s.place.x + s.points[n][0])); move(parts, -x0); end -= x0; // いちばん前を 0 にする
    if (body) parts.push(newBody({ from: [0, 0, 0], to: [end, 0, 0], width: bw, height: bh }));
    const root = front[0].place.x + front[0].points.A[0];
    return { parts, trim: trim.map(s => s.id), clip: body ? [0, end] : [Math.max(0, root), root + front[0].points.F[0] - front[0].points.A[0]] };
  }

  const r2 = o => { for (const k in o) if (typeof o[k] === 'number') o[k] = +o[k].toFixed(2); else if (o[k] && typeof o[k] === 'object') r2(o[k]); return o; };
  // 規定の大きさに合わせた機体。釣り合い（クリップ・角度）はまだ決めていない
  function shape(c, vec, ctx) {
    const u = {}; DIMS.forEach((n, i) => { u[n] = vec[i]; }); const target = (ctx.con.dist - 1.1) * (0.6 + 0.4 * u.size), d = clone(ctx.base); let k = 1, M;
    for (let i = 0; i < 12; i++) { M = layout(c, u, k, ctx.mats); if (!M) return null; d.parts = M.parts; const s = E.extents(d).dist; if (Math.abs(s - target) < 0.05) break; k *= target / s; }
    r2(d.parts); if (E.extents(d).dist > ctx.con.dist) return null; d.name = label(c).slice(0, 40); return { d, trim: M.trim, clip: M.clip };
  }

  // ------------------------------------------------------------------ 釣り合わせ（クリップの組み合わせと位置、尾翼か舵の角度、投下角度）
  function combos(q) { const o = []; for (let s = 0; s <= 4; s++) for (let l = 0; l <= 4; l++) for (let j = 0; j <= 3; j++) if (s + l + j) o.push({ s, l, j, m: s * q.mSmall + l * q.mLarge + j * q.mJumbo }); o.sort((a, b) => a.m - b.m || a.s + a.l + a.j - b.s - b.l - b.j); return o; }
  function tuner(H, ctx) {
    const d = H.d, C = combos(d.clips), len = d.clips.len, lo = H.clip[0] + len / 2, hi = Math.max(lo, H.clip[1] - len / 2), T = d.parts.filter(p => H.trim.includes(p.id)), rng = !T.length ? [-30, 8] : T[0].id === 'canard' ? [-2, 14] : [-10, 5], e = clone(d);
    Object.assign(e.clips, { small: 0, large: 0, jumbo: 0 }); const v = E.buildVehicle(e, 'fast'), M0 = v.mass.m * 1000, x0 = -v.mass.cg[0] * 1000, np = E.neutralPoint(v, 0, 4).xnp, c = v.ref.c * 1000;
    return t => { // 重心は迎角 0° の空力中心から決める。釣り合う迎角での安定余裕はこれより大きくなりやすいので、狙いは下限より下からにする
      const q = clone(d), a = ctx.con.smMin - 30, sm = a + (ctx.con.smMax - a) * t[2], xg = np - sm / 100 * c, tr = +(rng[0] + (rng[1] - rng[0]) * t[1]).toFixed(2);
      const need = x0 > xg ? (xg > lo ? M0 * (x0 - xg) / (xg - lo) : 1e9) : hi > xg ? M0 * (xg - x0) / (hi - xg) : 1e9, mx = C[C.length - 1].m, mt = Math.min(need, mx) + Math.max(0, mx - need) * t[3] ** 2; // この重心に置ける、いちばん軽い組み合わせから上
      const g = C.find(z => z.m >= mt - 1e-9) || C[C.length - 1]; Object.assign(q.clips, { small: g.s, large: g.l, jumbo: g.j, x: +(clamp((xg * (M0 + g.m) - M0 * x0) / g.m, lo, hi) - len / 2).toFixed(2), z: 0 });
      q.launch.elev = +(-90 + 90 * t[0]).toFixed(2); for (const p of q.parts) if (H.trim.includes(p.id)) p.place.incidence = +(p.place.incidence + tr).toFixed(2); else if (!T.length) for (const l of p.lines) if (l.type === 'hinge') l.angle = tr;
      return q;
    };
  }
  function strong(d) { // 主翼の強度とたわみの罰則（強度余裕 2 倍、たわみは翼幅の 8% まで）
    const v = E.buildVehicle(d, 'fast'), t = E.findTrim(v); if (!t) return 0; const f = E.simulate(v, { lite: true, coarse: true }), s = E.structure(v, t, Math.max(1, f.nMax));
    return 3 * Math.max(0, 2 - s.safety) + 40 * Math.max(0, s.deflection / (E.extents(d).span || 1) - 0.08);
  }
  /* 1つの形を評価する。t0 がなければ釣り合わせを全範囲から、あればその近くだけを探す */
  function trial({ c, u, t0, ctx }) {
    const bad = { s: -1e3 }; let H; try { H = shape(c, u, ctx); } catch { return bad; } if (!H) return bad;
    let make; try { make = tuner(H, ctx); } catch { return bad; }
    const o = { con: ctx.con, quality: 'fast' }, ev = t => { let q; try { q = make(t); } catch { return bad; } const r = E.evaluate(q, { ...o, robust: 0 }); return { s: r.error ? -1e3 : -r.cost, t, q }; }, r = E.rng(hash(c, Math.round(u[0] * 1e4), Math.round(u[1] * 1e4)));
    let b = t0 ? ev(t0) : bad; if (!t0) { const n = 16, P = Array.from({ length: NT }, () => { const a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const m = Math.floor(r.u() * (i + 1)); [a[i], a[m]] = [a[m], a[i]]; } return a; }); for (let i = 0; i < n; i++) { const q = ev(P.map(a => (a[i] + r.u()) / n)); if (q.s > b.s) b = q; } }
    if (!b.t) return bad; let sg = t0 ? 0.06 : 0.15; for (let i = 0; i < (t0 ? 10 : 20); i++) { const q = ev(b.t.map(v => clamp(v + sg * r.n(), 0, 1))); if (q.s > b.s) { b = q; sg *= 1.2; } else sg *= 0.9; }
    if (!(b.s > -5)) return { s: b.s };
    const f = E.evaluate(b.q, { ...o, robust: ctx.robust, sigmas: ctx.sigmas }); if (f.error) return bad; let p = 0; try { p = strong(b.q); } catch { return bad; }
    return { s: +(-f.cost - p).toFixed(4), t: b.t.map(v => +v.toFixed(4)), dist: +f.distance.toFixed(3), mean: +f.mean.toFixed(3), sd: +f.sd.toFixed(3), sm: +f.sm.toFixed(1), mass: +f.mass.toFixed(2), pen: +(f.pen + p).toFixed(3) };
  }
  const design = (c, rec, ctx) => tuner(shape(c, rec.u, ctx), ctx)(rec.t); // 記録から機体を作り直す

  // ------------------------------------------------------------------ 進行
  /* いまの設計からは、形以外の条件（投下高さ、気温、素材の密度、クリップの重さ、補正係数、計算方法）だけを使う */
  function context(st, mats, robust) {
    const base = clone(st.design); base.parts = []; base.extras = []; base.measured.use = false; base.ballast.mass = 0;
    return { base, con: { dist: st.rules.dist, massMin: st.rules.massMin, smMin: st.rules.smMin, smMax: st.rules.smMax }, sigmas: { ...st.sigmas }, mats: mats.map(i => STOCK[i]), robust };
  }
  const PRUNE = { on: true, every: 8, drop: 30, keep: 45 }; // 成績の悪い種類の除外: 何周ごとに、残りの何 % を、何種類になるまで除くか
  const start = (ctx, sel = everything(), prune = { ...PRUNE }) => ({ v: 1, ctx, sel, prune, cut: 0, todo: [], tot: 0, round: 0, n: 0, ok: 0, sec: 0, hist: [], cells: CATS.map(() => ({ n: 0, r: null, sig: 0.15 })) });
  const value = r => (r.chk ? r.chk[0] - r.chk[1] : r.s), fine = r => r && r.pen <= 0.05;
  const rank = S => S.cells.map((q, c) => ({ c, r: q.r })).filter(o => fine(o.r)).sort((a, b) => value(b.r) - value(a.r));
  const active = S => CATS.map((_, c) => c).filter(c => chosen(c, S.sel) && !S.cells[c].off);
  /* 除外の判断に使う点数: 自分の最良の値 ＋ 近い種類（主翼・平面形・尾翼のうち1つだけが違うもの）の平均。
   * 自分の値だけで切ると、まだ良い寸法に当たっていないだけの有望な種類を捨てやすい */
  function promise(S) {
    const v = S.cells.map(q => (fine(q.r) ? Math.max(0, q.r.s) : 0)), T = TAILS.length, P = PLANS.length, avg = L => { const o = L.filter(i => S.cells[i].n > 0); return o.length ? o.reduce((a, i) => a + v[i], 0) / o.length : 0; };
    return CATS.map((q, c) => v[c] + avg(TAILS.map((_, t) => (q.w * P + q.p) * T + t).filter(i => i !== c)) + avg(PLANS.map((_, p) => (q.w * P + p) * T + q.t).filter(i => i !== c)) + avg(WINGS.map((_, w) => (w * P + q.p) * T + q.t).filter(i => i !== c)));
  }
  function prune(S) { // 点数の低い種類を除く。結果は消さない。除いた数を返す
    const L = active(S), n = Math.min(Math.round(L.length * S.prune.drop / 100), L.length - S.prune.keep); S.cut = S.round; if (!(n > 0)) return 0;
    const f = promise(S), tried = c => S.cells[c].n - (S.cells[c].from || 0) >= Math.min(S.prune.every, 3), out = L.filter(tried).sort((a, b) => f[a] - f[b]).slice(0, n); // 戻したばかりの種類は、何回か試すまで除かない
    for (const c of out) S.cells[c].off = 1; S.todo = S.todo.filter(k => !S.cells[k >> 1].off); return out.length;
  }
  const setOff = (S, c, off) => { const q = S.cells[c]; if (off) q.off = 1; else { delete q.off; q.from = q.n; } };
  function upgrade(S) { // 除外の機能がなかったときの記録を、続きから使えるようにする
    if (S.sel) return S; const N = CATS.length; S.sel = everything(); S.prune = { ...PRUNE }; S.cut = 0; S.todo = []; S.tot = 2 * N; for (let k = S.pos; k > 0 && k < 2 * N; k++) S.todo.push((k * 101) % N * 2 + (k < N ? 1 : 0)); delete S.pos; return S;
  }
  function child(cell, c, n) { // いちばん良い形の寸法を少し変えたもの
    const r = E.rng(hash(c, n, 991)), fold = v => { v = ((v % 2) + 2) % 2; return v > 1 ? 2 - v : v; }, u = cell.r.u.slice(), m = 0.1 + 0.4 * r.u(); let k = 0; for (let i = 0; i < ND; i++) if (r.u() < m) { u[i] = +fold(u[i] + cell.sig * r.n()).toFixed(4); k++; } if (!k) { const i = Math.floor(r.u() * ND); u[i] = +fold(u[i] + cell.sig * r.n()).toFixed(4); } return u;
  }
  /* 1周: 試している種類すべてで「全範囲から新しい形を1つ」と「その種類の最良の形を少し変えたもの1つ」を試す。続いて上位10種類を追加で磨き、別の乱数200通りで検証する */
  async function run(S, { pool, stopped = () => false, progress = () => {}, rounds = Infinity }) {
    const step = Math.max(4, pool.n * 6), ctx = S.ctx; let t = Date.now(), done = 0;
    const tick = () => { const n = Date.now(); S.sec += (n - t) / 1000; t = n; };
    const work = async list => { // list: [種類, 新しい形か]
      const jobs = list.map(([c, fresh], i) => { const q = S.cells[c]; return fresh || !q.r ? { c, u: sample(c, q.n++), t0: null, ctx, fresh: true } : { c, u: child(q, c, S.n + i), t0: q.r.t, ctx }; }), R = await pool.map('explore', jobs, () => { tick(); });
      R.forEach((r, i) => { const j = jobs[i], q = S.cells[j.c]; S.n++; if (r.t && r.pen <= 0.05) S.ok++; const win = r.t && (!q.r || (fine(r) && !fine(q.r)) || (fine(r) === fine(q.r) && r.s > q.r.s)); if (win) q.r = { ...r, u: j.u }; if (!j.fresh) q.sig = clamp(q.sig * (win ? 1.4 : 0.95), 0.01, 0.3); }); tick();
      const b = rank(S)[0]; if (b) { const v = +b.r.s.toFixed(3), best = S.cells.reduce((m, q) => (fine(q.r) ? Math.max(m, q.r.s) : m), v), h = S.hist[S.hist.length - 1]; if (!h || best > h[1] + 0.005) S.hist.push([S.n, best]); }
      progress(S);
    };
    while (!stopped() && done < rounds) {
      S.todo = S.todo.filter(k => chosen(k >> 1, S.sel) && !S.cells[k >> 1].off); // 止めている間に外した種類を抜く
      if (!S.todo.length) { const L = active(S).sort((a, b) => hash(a, S.round) - hash(b, S.round)); if (!L.length) throw new Error('試す種類がありません。種類を選ぶか、除外した種類を戻してください'); S.todo = [...L.map(c => 2 * c + 1), ...L.map(c => 2 * c)]; S.tot = S.todo.length; } // 種類×2 ＋ 新しい形なら1。順を散らし、途中で止めても偏らないようにする
      while (S.todo.length && !stopped()) await work(S.todo.splice(0, step).map(k => [k >> 1, k % 2 === 1]));
      if (S.todo.length) break;
      const live = new Set(active(S)), top = rank(S).filter(o => live.has(o.c)).slice(0, 10).map(o => o.c); for (let i = 0; i < 8 && top.length && !stopped(); i++) await work(top.map(c => [c, false]));
      for (const { r, c } of rank(S).slice(0, 10)) if (!r.chk && !stopped()) await verify(S, c, pool).then(() => { tick(); progress(S); });
      if (stopped()) break; S.round++; done++; if (S.prune.on && S.round - S.cut >= S.prune.every) prune(S); progress(S);
    }
    tick(); return S;
  }
  async function verify(S, c, pool) { // 探索に使っていない乱数200通り
    const r = S.cells[c].r, d = design(c, r, S.ctx), o = await pool.map('mc', Array.from({ length: 200 }, (_, i) => ({ design: d, sigmas: S.ctx.sigmas, seed: 5001 + i }))), v = o.map(x => x.distance || 0), m = v.reduce((a, b) => a + b, 0) / v.length;
    r.chk = [+m.toFixed(3), +Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)).toFixed(3)];
  }
  const valid = S => !!(S && S.v === 1 && S.ctx && Array.isArray(S.cells) && S.cells.length === CATS.length && S.cells.every(q => q && (!q.r || (Array.isArray(q.r.u) && q.r.u.length === ND && Array.isArray(q.r.t))))); // 保存した記録を読めるか
  return { GROUPS, PRUNE, everything, chosen, active, promise, prune, setOff, upgrade, WINGS, PLANS, TAILS, CATS, STOCK, DIMS, label, sample, shape, design, trial, context, start, run, rank, value, fine, verify, valid, jobs: { explore: trial } };
}
if (typeof module !== 'undefined') module.exports = createExplorer;
