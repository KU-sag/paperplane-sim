/* 画面と MCP サーバーで共通に使う処理（保存データの検査、入力項目の定義、点検、最適化、型紙） */
function createShared(E) {
  'use strict';
  const KEY = 'glider-sim-v3', V2 = 'glider-sim-v2', OLD = 'glider-sim-v1', num = (v, d = 2) => Number.isFinite(v) ? v.toFixed(d) : '—';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const RULES = { dist: 200, massMin: 0, smMin: 5, smMax: 40 };

  // 読み込んだデータは既定値と同じ型の項目だけを採用する（壊れたファイルや不正な値を防ぐ）
  function merge(base, src) {
    if (Array.isArray(base)) return base;
    const o = {};
    for (const k in base) {
      const b = base[k], s = src ? src[k] : undefined;
      if (b && typeof b === 'object') o[k] = merge(b, s && typeof s === 'object' ? s : {});
      else o[k] = typeof s === typeof b && (typeof s !== 'number' || isFinite(s)) ? s : b;
    }
    return o;
  }
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v), MAT = m => (Object.hasOwn(E.MATERIALS, m) ? m : 'kent'), one = (v, list, def) => (list.includes(v) ? v : def), text = (v, n, def) => (typeof v === 'string' && v.trim() ? v.slice(0, n) : def);
  const NAME = /^[A-Za-z][A-Za-z0-9]{0,5}$/, ID = /^[A-Za-z][\w-]{0,23}$/, xyz = (v, def) => (Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) ? v.slice() : def);
  function cleanPart(q, used) {
    const body = q.type === 'body', p = merge(body ? E.newBody({}) : E.newSurface({}), q); delete p.points;
    let id = typeof q.id === 'string' && ID.test(q.id) ? q.id : body ? 'body' : 'part'; for (let i = 2, b = id.slice(0, 20); used.has(id); i++) id = b + i; used.add(id);
    Object.assign(p, { id, type: body ? 'body' : 'surface', name: text(q.name, 20, body ? '胴体' : '翼'), material: MAT(p.material) });
    if (body) { p.role = one(p.role, ['body', 'mount'], 'body'); p.from = xyz(q.from, [0, 0, 0]); p.to = xyz(q.to, [185, 0, 0]); p.follow = typeof q.follow === 'string' ? q.follow : ''; return p; }
    p.role = one(p.role, ['wing', 'tail', 'fin'], 'wing'); p.profile = one(p.profile, ['plate', 'cambered', 'airfoil'], 'plate'); p.points = {};
    for (const [k, v] of Object.entries(isObj(q.points) ? q.points : {}).slice(0, 40)) if (NAME.test(k) && Array.isArray(v) && v.length === 2 && v.every(u => Number.isFinite(u) && Math.abs(u) <= 1000)) p.points[k] = v.slice();
    const has = k => typeof k === 'string' && Object.hasOwn(p.points, k);
    p.outline = [...new Set((Array.isArray(q.outline) ? q.outline : Object.keys(p.points)).filter(has))]; if (p.outline.length < 3) { const n = E.newSurface({}); p.points = n.points; p.outline = n.outline; }
    p.lines = (Array.isArray(q.lines) ? q.lines : []).filter(l => isObj(l) && has(l.from) && has(l.to) && l.from !== l.to).slice(0, 12).map(l => ({ type: one(l.type, ['fold', 'hinge'], 'fold'), from: l.from, to: l.to, angle: Number.isFinite(l.angle) ? l.angle : 0, mode: one(l.mode, ['same', 'opposite'], 'same') }));
    return p;
  }
  function cleanV2(src) { // 旧形式（主翼・尾翼・胴体の固定枠）
    const d = merge(E.designV2(), src), S = src.wing && src.wing.sections, z = { y: 0, chord: 40, dx: 0, dihedral: 0, twist: 0 };
    if (Array.isArray(S) && S.length >= 2) d.wing.sections = S.slice(0, 8).map(s => merge(z, s));
    for (const o of [d.wing, d.htail, d.vtail, d.fuselage, d.mount]) o.material = MAT(o.material);
    d.wing.profile = one(d.wing.profile, ['plate', 'cambered', 'airfoil'], 'cambered'); return E.convertV2(d);
  }
  function cleanDesign(src) {
    if (!isObj(src)) src = E.defaultDesign(); const raw = src; if (!Array.isArray(src.parts)) src = isObj(src.wing) ? { ...cleanV2(src), extras: raw.extras } : E.defaultDesign();
    const { parts, ...rest } = E.defaultDesign(), d = { name: '', parts: [], ...merge(rest, src) }, used = new Set();
    d.parts = src.parts.filter(isObj).slice(0, 20).map(p => cleanPart(p, used)); if (!d.parts.length) d.parts = parts;
    if (Array.isArray(raw.extras)) d.extras = raw.extras.filter(isObj).slice(0, 20).map(x => merge({ name: '追加', mass: 0, x: 0, z: 0 }, x));
    Object.assign(d.launch, { mode: 'drop', V: 0, alpha: 0, beta: 0, elev: Math.min(0, Math.max(-90, d.launch.elev)) }); d.engine = one(d.engine === 'lowre' ? 'lowre11' : d.engine, Object.keys(E.ENGINES), 'std'); d.cal.vScale = 1; d.error.clipScale = 1; d.error.tail = 0; d.error.cg = 0; // 規定: 初速 0 の投下のみ
    return d;
  }
  const numOr = v => (E.has(v) ? +v : null);
  const cleanFlight = f => ({ elev: numOr(f.elev), height: numOr(f.height), wind: numOr(f.wind), distance: numOr(f.distance), time: numOr(f.time),
    track: Array.isArray(f.track) ? f.track.filter(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)).slice(0, 2000) : [] });
  function cleanState(s) {
    s = s && typeof s === 'object' ? s : {};
    return { design: cleanDesign(s.design), rules: merge(RULES, s.rules), sigmas: merge(E.SIGMAS, s.sigmas), flights: (Array.isArray(s.flights) ? s.flights : []).filter(f => f && typeof f === 'object').slice(0, 200).map(cleanFlight),
      saved: (Array.isArray(s.saved) ? s.saved : []).filter(x => x && typeof x === 'object').slice(0, 30).map(x => ({ design: cleanDesign(x.design), show: !!x.show })) };
  }
  // 旧版の設計は比較リストへ引き継ぐ（旧版にない部品は「なし」として扱う）
  const fromOld = d => { const o = { ...d, mount: { enabled: false }, clips: { small: 0, large: 0, jumbo: 0 } }; o.name = (d.name || '設計') + '（旧版）'; return { design: o, show: false }; };
  const upgrade = s => ({ design: s.design && fromOld(s.design).design, saved: (Array.isArray(s.saved) ? s.saved : []).filter(x => x && x.design).map(x => fromOld(x.design)) });

  // ------------------------------------------------------------------ 並列計算
  const createPool = () => {
    const n = Math.max(1, Math.min(12, (navigator.hardwareConcurrency || 4) - 1)); let ws = null, id = 0; const wait = new Map();
    function start() {
      if (ws) return;
      const src = `const E=(${createEngine.toString()})();${typeof createExplorer === 'function' ? `Object.assign(E.jobs,(${createExplorer.toString()})(E).jobs);` : ''}onmessage=e=>{const{id,job,arg}=e.data;try{postMessage({id,r:E.jobs[job](arg)})}catch(x){postMessage({id,e:x.message})}}`;
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      ws = Array.from({ length: n }, () => { const w = new Worker(url); w.onmessage = m => { const p = wait.get(m.data.id); wait.delete(m.data.id); m.data.e ? p.no(new Error(m.data.e)) : p.ok(m.data.r); }; return w; });
    }
    const run = (w, job, arg) => new Promise((ok, no) => { wait.set(++id, { ok, no }); w.postMessage({ id, job, arg }); });
    return { n, async map(job, args, prog) { start(); const out = new Array(args.length); let k = 0, done = 0; await Promise.all(ws.map(async w => { while (k < args.length) { const i = k++; out[i] = await run(w, job, args[i]).catch(e => ({ error: e.message })); done++; if (prog) prog(done, args.length); } })); return out; } };
  };

  // ------------------------------------------------------------------ 入力項目
  const mats = Object.entries(E.MATERIALS).map(([k, m]) => [k, m.label]);
  const F = (p, label, unit, step, when, lim) => ({ p, label, unit, step, when, ...lim }), Sel = (p, label, opts, when) => ({ p, label, opts, when }), Chk = (p, label) => ({ p, label, chk: 1 });
  const at0 = { min: 0 };
  const GROUPS = [
    ['計算エンジン', 1, [Sel('engine', '計算方法', Object.entries(E.ENGINES))]],
    ['投下条件（初速 0 m/s）', 1, [F('launch.elev', '投下角度（0=水平、−90=真下）', '°', 5, null, { min: -90, max: 0 }), F('launch.height', '投下高さ（重心）', 'm', 0.1, null, { min: 0.01 }), F('launch.bank', '左右の傾き（右が正）', '°', 1), F('launch.rate', '離す瞬間の回転（機首上げが正）', '°/s', 5)]],
    ['ゼムクリップ（コクヨ）', 1, [F('clips.small', '小（23mm）', '本', 1, null, { min: 0, int: 1 }), F('clips.large', '大（28mm）', '本', 1, null, { min: 0, int: 1 }), F('clips.jumbo', '特大（約34mm）', '本', 1, null, { min: 0, int: 1 }), F('clips.x', '前端の位置（機首から）', 'mm', 1), F('clips.len', '前後方向の取付長さ', 'mm', 1, null, { min: 0.1 }), F('clips.z', '取付高さ', 'mm', 1)]],
    ['実測した質量と密度', 0, [Chk('measured.use', '実測した全体の質量と重心を使う'), F('measured.mass', '全体の質量', 'g', 0.05, d => d.measured.use, at0), F('measured.cg', '重心（機首から）', 'mm', 0.5, d => d.measured.use), F('clips.mSmall', 'クリップ小 1本', 'g', 0.01, null, at0), F('clips.mLarge', 'クリップ大 1本', 'g', 0.01, null, at0), F('clips.mJumbo', 'クリップ特大 1本', 'g', 0.01, null, at0), F('density.balsa', 'バルサの密度', 'kg/m³', 5, null, at0), F('density.kent', 'ケント紙の密度', 'kg/m³', 10, null, at0), F('density.styrene', 'スチレンペーパーの密度', 'kg/m³', 5, null, at0), F('ballast.mass', '接着剤など', 'g', 0.05, null, at0), F('ballast.x', '接着剤などの位置', 'mm', 1)]],
    ['環境と誤差', 0, [F('env.temp', '気温', '℃', 1), F('env.pressure', '気圧', 'hPa', 1), F('env.wind', '風速（高さ2m）', 'm/s', 0.1), F('env.windDir', '風向（0=追い風、180=向かい風）', '°', 10), F('env.ceiling', '天井高さ（0=なし）', 'm', 0.5), F('error.twistAsym', '主翼の左右ねじれ差（右−左）', '°', 0.1)]],
    ['規定と補正係数', 0, [F('@dist', '最も離れた2点間の上限', 'mm', 5), F('cal.cdScale', '抗力係数の倍率', '倍', 0.05), F('cal.clMaxScale', '最大揚力の倍率', '倍', 0.05), F('cal.dTail', '尾翼（なければ舵）の角度のずれ', '°', 0.1), F('cal.tauSep', 'はく離の広がりの遅れ（動的失速のみ）', 'c/V', 0.5), F('cal.tauLag', 'はく離の始まりの遅れ（動的失速のみ）', 'c/V', 0.5), F('cal.cp', '主翼の揚力がかかる位置のずれ（後ろが正、低速実験のみ）', '% 翼弦', 0.5)]],
  ];
  const ROLES = [['wing', '主翼'], ['tail', '水平尾翼・先尾翼・V尾翼'], ['fin', '垂直尾翼・翼端板']];
  const thick = p => F('thickness', '板厚', 'mm', 0.01, null, { min: 0.01, stock: E.MATERIALS[p.material].stock }); // stock があれば画面では選択式
  // 部品ごとの入力項目。p は部品からの相対パス
  const partFields = (p, d) => (E.isS(p) ? [Sel('role', '役割', ROLES), Sel('material', '素材', mats), thick(p), Chk('mirror', '左右対称に複製する'),
    F('place.x', '取付位置 前後（機首から）', 'mm', 1), F('place.y', '取付位置 左右（右が正）', 'mm', 1), F('place.z', '取付位置 上下（上が正）', 'mm', 0.5), F('place.incidence', '取付角（前縁上げが正）', '°', 0.25, null, { min: -45, max: 45 }), F('place.roll', '傾き（上反角。90=垂直）', '°', 1, null, { min: -180, max: 180 }),
    Sel('profile', '断面', [['plate', '平板'], ['cambered', '湾曲した薄板'], ['airfoil', '翼型（厚みあり）']]), F('camber', 'キャンバー', '%', 0.5, p.profile !== 'plate' ? null : () => false, { min: -15, max: 15 }), F('twist', '翼端のねじり', '°', 0.5, null, { min: -20, max: 20 })]
    : [Sel('role', '役割', [['body', '胴体・棒'], ['mount', '主翼台（胴体に接する台）']]), Sel('material', '素材', mats), F('from.0', '前端の位置（機首から）', 'mm', 1), F('to.0', '後端の位置（機首から）', 'mm', 1), F('from.2', '前端の高さ', 'mm', 0.5), F('to.2', '後端の高さ', 'mm', 0.5), F('from.1', '前端の左右', 'mm', 1), F('to.1', '後端の左右', 'mm', 1),
      F('width', '幅', 'mm', 0.5, null, { min: 0.1 }), F('height', '高さ', 'mm', 0.5, null, { min: 0.1 }), F('fill', '充填率（中空なら<1）', '', 0.05, null, { min: 0, max: 1 }), Chk('mirror', '左右対称に複製する'), Sel('follow', '一緒に動く翼', [['', 'なし'], ...d.parts.filter(E.isS).map(q => [q.id, q.name])])]);

  // 設計の点検。cur は E.summary の結果に sim を加えたもの
  function advice(d, R, cur) {
    const a = [], t = cur.trim, s = cur.sim, A = (k, m) => a.push([k, m]);
    const E2 = cur.ext, pair = `${E2.a.n}と${E2.b.n}の間`;
    if (E2.dist > R.dist) A('bad', `最も離れた2点間が ${num(E2.dist, 1)} mm で、上限 ${R.dist} mm を超えています（${pair}）。`);
    else if (E2.dist > R.dist - 1) A('warn', `最も離れた2点間が ${num(E2.dist, 1)} mm（${pair}）で、上限まで 1 mm 未満です。板厚と工作誤差を見込んで余裕を取ってください。`);
    for (const q of E.overlaps(d, 3)) A('bad', `${q.a}と${q.b}が前後に ${num(q.len, 1)} mm 重なっています。`);
    const tail = E.active(d, 'tail').length > 0, front = tail && E.active(d, 'tail')[0].place.x < E.active(d, 'wing')[0].place.x, up = !tail ? '後縁の舵を上げる' : front ? '先尾翼の取付角を増やす' : '水平尾翼の後縁を上げる（取付角を減らす）', dn = !tail ? '後縁の舵を下げる' : front ? '先尾翼の取付角を減らす' : '水平尾翼の取付角を増やす';
    if (!tail && !E.active(d, 'wing').some(p => p.lines.some(l => l.type === 'hinge'))) A('warn', '尾翼も舵もありません。主翼の後縁に舵（エレボン）を付けると釣り合いを調整できます。');
    if (!d.parts.some(p => p.enabled && E.isS(p) && (p.role === 'fin' || Math.abs(Math.sin(E.frame(p)(E.vRange(p)[1]).roll * E.D2R)) > 0.4))) A('warn', '垂直な面がありません。左右に向きが乱れたときに戻す力が弱くなります。');
    if (cur.np.sm < 0) A('bad', `重心が空力中心（${num(cur.np.xnp, 1)} mm）より後ろにあり、縦に不安定です。クリップを増やすか、主翼を後ろへ移してください。`);
    else if (cur.np.sm < 5) A('warn', `安定余裕が ${num(cur.np.sm, 1)}% と小さく、工作や離し方の誤差に敏感です。`);
    else if (cur.np.sm > 30) A('warn', `安定余裕が ${num(cur.np.sm, 1)}% と大きめです。速度が付いたときに機首を強く上げやすくなります。`);
    if (!t) A('bad', `安定して滑空できる迎角がありません。重心を見直すか、${up}と釣り合うことがあります。`);
    else {
      if (t.alpha > 17) A('warn', `釣り合い迎角が ${num(t.alpha, 1)}° と大きく、計算の根拠にした風洞データの範囲（0～17°）を超えています。滑空比と飛距離は実際より良く出ている可能性があります。`);
      if (t.stall > 0.2) A('bad', `釣り合い迎角で主翼が失速しています。${dn}か、重心を前へ移してください。`);
      const best = E.polar(cur.veh, -2, 12, 0.5).reduce((p, q) => q.LD > p.LD ? q : p); if (t.LD < best.LD * 0.9) A('warn', `滑空比は最大 ${num(best.LD, 1)}（迎角 ${num(best.alpha, 1)}°）まで出せますが、今の釣り合いでは ${num(t.LD, 1)} です。`);
      const m = t.stall > 0.2 ? { lat: [], lon: [] } : E.modes(cur.veh, t); /* 失速中の線形化は意味を持たない */ for (const r of m.lat) if (!r.stable && r.im) A('warn', `${r.name}が発散します（振幅倍増 ${num(r.t2, 2)} 秒）。`); else if (!r.stable && r.t2 < 2) A('warn', `スパイラル不安定です（傾きの倍増 ${num(r.t2, 2)} 秒）。上反角を増やすか垂直尾翼を小さくしてください。`);
      for (const r of m.lon) if (!r.stable && r.im) A('warn', `${r.name}が発散します（振幅倍増 ${num(r.t2, 2)} 秒）。`);
      const q = E.structure(cur.veh, t, Math.max(1, s.nMax)); if (q.safety < 2) A('bad', `飛行中の最大荷重に対する主翼の強度余裕が ${num(q.safety, 1)} 倍しかありません。`); else if (q.deflection > 0.08 * cur.ext.span) A('warn', `荷重で翼端が約 ${num(q.deflection, 0)} mm たわみます。この計算は翼を変形しないものとして扱うため、誤差が大きくなります。`);
    }
    if (s.end === 'ceiling') A('warn', '天井に接触します。');
    if (s.track.some(p => p.t > 0.15 && p.theta > 60)) A('warn', '飛行中に機首が大きく上がり、失速か宙返りに入ります。飛行タブで軌跡を確認してください。');
    if (s.distance < 0) A('bad', '投下した向きと逆側に着地します。');
    for (const p of d.parts) { const m = E.MATERIALS[p.material]; if (p.enabled && E.isS(p) && m.stock && !m.stock.includes(p.thickness)) A('warn', `${p.name}の板厚 ${+p.thickness.toFixed(2)} mm は、使える${m.label}の板厚（${m.stock.join('・')} mm）にありません。`); }
    if (E.clipMass(d) === 0) A('warn', 'ゼムクリップが付いていません。');
    if (d.measured.use) A('warn', '実測した質量と重心を使用中のため、素材やクリップ、寸法を変えても質量と重心は変わりません。');
    if (!a.length) A('good', '規定・安定性・強度に問題は見つかりませんでした。');
    return a;
  }
  /* 最適化。p: {design, vars, con, metric, robust, sigmas, gens, pool, progress(割合, 文, 履歴), stopped()} */
  async function optimize(p) {
    const vs = p.vars, base = E.clone(p.design);
    const opt = { con: p.con, metric: p.metric, robust: p.robust, sigmas: p.sigmas, quality: 'fast' }, ids = vs.map(v => v.id), dec = x => x.map((u, i) => vs[i].lo + u * (vs[i].hi - vs[i].lo)), x0 = vs.map(v => Math.min(1, Math.max(0, (E.getVar(base, v.id) - v.lo) / (v.hi - v.lo))));
    const seed = Date.now() & 0xffff, R0 = E.rng(seed), hist = [], t0 = Date.now(), tell = p.progress || (() => {}), stopped = p.stopped || (() => false);
    const evalAll = (X, o, prog) => p.pool.map('eval', X.map(x => ({ base, ids, x: dec(x), opt: o })), prog).then(R => R.map(r => (r.cost === undefined ? { cost: 1e3 } : r)));
    const [r0] = await p.pool.map('eval', [{ base, ids: [], x: [], opt }]); let best = { x: null, r: r0 }, gen = 0;
    // 第1段階: 広い範囲を無作為に調べ、良かった案を絞り込みの出発点にする
    const X0 = [x0, ...Array.from({ length: 800 }, () => ids.map(() => R0.u()))], Q = await evalAll(X0, { ...opt, robust: 0 }, (k, m) => { if (k % 20 === 0) tell(k / m * 0.2, `出発点を探索中 ${k} / ${m}`, hist); });
    const top = Q.map((r, i) => i).sort((a, b) => Q[a].cost - Q[b].cost).slice(0, 12).map(i => X0[i]), Q2 = await evalAll(top, opt); let n = X0.length + top.length, s = 0;
    Q2.forEach((r, i) => { if (r.cost < Q2[s].cost) s = i; if (r.cost < best.r.cost) best = { x: top[i], r }; });
    const es = E.cmaes(top[s], 0.15, { lambda: 24, seed, ints: vs.map((v, i) => (v.int ? i : -1)) });
    const t1 = Date.now();
    for (; gen < p.gens && !stopped();) {
      const X = es.ask(), R = await evalAll(X, opt); R.forEach((r, i) => { if (r.cost < best.r.cost) best = { x: X[i].slice(), r }; }); es.tell(R.map(r => r.cost)); n += X.length; gen++;
      hist.push([gen, -best.r.cost]); const left = (Date.now() - t1) / gen * (p.gens - gen) / 1000; tell(0.2 + 0.8 * gen / p.gens, `${gen} 世代、${n} 案を評価。評価値 ${num(-best.r.cost, 2)} m。残り 最大 ${left < 90 ? Math.ceil(left) + ' 秒' : Math.ceil(left / 60) + ' 分'}`, hist);
      if (es.sigma < 0.002) break;
    }
    const out = { gen, n, seconds: (Date.now() - t0) / 1000, improved: !!best.x, r0, r: best.r, base }; if (!best.x) return out;
    out.estimated = base.measured.use && E.changesBody(ids); // 質量と重心は「実測値 + 形の変更ぶんの計算値」
    const val = dec(best.x).map((v, i) => (vs[i].int ? Math.round(v) : v)), d = E.applyVars(base, ids, val); d.name = (p.design.name || '設計').replace(/ 最適化$/, '').slice(0, 34) + ' 最適化';
    (function round(o) { for (const k in o) if (typeof o[k] === 'number') o[k] = +o[k].toFixed(2); else if (o[k] && typeof o[k] === 'object') round(o[k]); })(d.parts); for (const i of ids) if (!i.includes(':') && i !== 'bodyLength') E.path(i, d, +E.path(i, d).toFixed(2));
    if (out.estimated) { d.measured.mass = +d.measured.mass.toFixed(3); d.measured.cg = +d.measured.cg.toFixed(2); }
    const fresh = q => p.pool.map('mc', Array.from({ length: 200 }, (_, i) => ({ design: q, sigmas: opt.sigmas, seed: 5001 + i }))).then(o => stats(o.map(x => x[opt.metric] || 0))); // 探索に使っていない乱数で検証
    return { ...out, design: d, vars: vs.map((v, i) => ({ id: v.id, label: v.label, unit: v.unit, before: E.getVar(base, v.id), after: E.getVar(d, v.id) })), nominal: [E.simulate(E.buildVehicle(p.design, 'std'))[opt.metric], E.simulate(E.buildVehicle(d, 'std'))[opt.metric]], check: [await fresh(base), await fresh(d)], feasible: best.r.pen <= 0.05 };
  }
  function stats(v) {
    const n = v.length, s = v.slice().sort((a, b) => a - b), mean = v.reduce((a, b) => a + b, 0) / n, q = p => s[Math.min(n - 1, Math.floor(p * n))];
    return { mean, sd: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1)), min: s[0], p10: q(0.1), median: q(0.5), p90: q(0.9), max: s[n - 1], sorted: s };
  }

  // ------------------------------------------------------------------ 実寸型紙
  // 面は平らな板なので、点の座標がそのまま切り出す形になる。紙の横=翼幅方向、縦=前後方向（上が前）
  function templateSVG(d, cg) {
    const main = E.mainBody(d), g = [], M = 12, n1 = v => (+v).toFixed(1); let y = M, W = 120; const text = (x, y, t, a) => g.push(`<text transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(.1)" font-size="34" ${a || ''}>${esc(t)}</text>`), seg = (a, b, c) => g.push(`<path d="M${a.map(v => v.toFixed(2)).join()}L${b.map(v => v.toFixed(2)).join()}" class="${c}"/>`);
    const poly = (p, c = 'cut') => g.push(`<path d="M${p.map(q => q.map(v => v.toFixed(2)).join()).join('L')}Z" class="${c}"/>`), on = d.parts.filter(p => p.enabled), mat = p => E.MATERIALS[p.material].label;
    // 寸法。細い線で、0.1 mm 単位（端数がなければ整数）
    const mm = v => String(+(+v).toFixed(1)), dot = (x, y) => g.push(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r=".5"/>`), clipSay = Object.entries(E.CLIPS).filter(([c]) => d.clips[c]).map(([c, o]) => `${o.label}${d.clips[c]}`).join('・');
    const tick = (x, y) => seg([x - 0.8, y + 0.8], [x + 0.8, y - 0.8], 'dim');
    const hDim = (a, b, y, t) => { seg([a, y], [b, y], 'dim'); tick(a, y); tick(b, y); text((a + b) / 2, y - 0.7, t, 'text-anchor="middle"'); };
    const wide = t => [...t].reduce((s, c) => s + (c > '\u00ff' ? 3.4 : 1.95), 0), vDim = (x, a, b, t, right) => { seg([x, a], [x, b], 'dim'); tick(x, a); tick(x, b); if (b - a >= 2 * String(t).length) g.push(`<text transform="translate(${(x - 0.7).toFixed(2)} ${((a + b) / 2).toFixed(2)}) rotate(-90) scale(.1)" font-size="34" text-anchor="middle">${esc(t)}</text>`); else text(x + (right ? 1.4 : -1.4), (a + b) / 2 + 1.2, t, right ? '' : 'text-anchor="end"'); };
    const uniq = a => [...new Set(a.map(v => +v.toFixed(2)))].sort((p, q) => p - q);
    // 寸法を入れる位置。点が多い曲線の輪郭では、両端と折り線・舵を優先して間引く
    const pick = (all, first) => { const gap = all.length > 8 ? Math.max(8, (all[all.length - 1] - all[0]) / 6) : 3, out = []; for (const v of [...first, ...all]) if (!out.some(o => Math.abs(o - v) < gap)) out.push(v); return out.sort((p, q) => p - q); };
    text(M, y, `${d.name}　実寸型紙（印刷は倍率100%、寸法は mm）　実線=切る　破線=折る　一点鎖線=舵の線　細線=寸法`); W = Math.max(W, 2 * M + wide(`${d.name}　実寸型紙（印刷は倍率100%、寸法は mm）　実線=切る　破線=折る　一点鎖線=舵の線　細線=寸法`)); y += 10;
    for (const p of on.filter(E.isS)) {
      const P = p.outline.map(k => p.points[k]), [v0, v1] = E.vRange(p), u0 = Math.min(...P.map(q => q[0])), u1 = Math.max(...P.map(q => q[0])), n = P.length, joint = p.mirror && Math.abs(p.place.y) < 1 && P.findIndex((q, i) => q[1] < 0.05 && P[(i + 1) % n][1] < 0.05), one = joint !== false && joint >= 0;
      const vs = uniq([...P.map(q => q[1]), ...p.lines.flatMap(l => [p.points[l.from][1], p.points[l.to][1]])]), lv = p.lines.flatMap(l => [p.points[l.from][1], p.points[l.to][1]]), st = pick(vs, uniq([v0, v1, ...lv])), chord = v => { try { return E.chordAt(p, v); } catch { return null; } };
      const le = uniq(st.filter(v => P.some(q => Math.abs(q[1] - v) < 0.05)).map(v => (chord(v) || [u0])[0])).filter(u => u - u0 >= 1).reduceRight((o, u) => (o.length && (o[0] - u < 6 || u - u0 < 6) ? o : [u, ...o]), []), side = (one ? 4 : 9) + 5 * le.length, ox = one ? M + v1 + side : M - Math.min(0, v0) + 5, at = (q, s = 1) => [ox + s * q[1], y + q[0] - u0];
      text(M, y - 1.5, `${p.name}　${mat(p)} ${p.thickness}mm${p.mirror && !one ? '　右用。左用は裏返して、合わせて2枚' : ''}`); y += 1.5;
      if (one) { const C = Array.from({ length: n }, (_, i) => P[(joint + 1 + i) % n]); poly([...C.map(q => at(q)), ...C.slice().reverse().map(q => at(q, -1))]); const [a, b] = E.chordAt(p, 0); if (p.place.roll) { seg(at([a, 0]), at([b, 0]), 'fold'); text(ox + 1.5, y + a + (b - a) * 0.72 - u0, `上反角 ${n1(p.place.roll)}°`); } } else poly(P.map(q => at(q)));
      const f = one ? -1 : 1, yb = y + u1 - u0, low = !one && p.lines.some(l => l.type === 'hinge') ? 4 : 0; let more = ''; // 中央でつながる面は、前後の寸法を左半分に、点の名前と舵の角度を右半分に書く
      for (const v of st) { const c = chord(v); if (!c || c[1] - c[0] < 1) continue; const x = ox + f * v + (Math.abs(v) < 0.05 ? (one ? -8 : -3) : one ? 6 : v < 0 ? 4 : v === v1 ? 5 : -2); if (Math.abs(v) < 0.05 || v === st[0] || P.some(q => Math.abs(q[1] - v) < 0.05)) { for (const u of c) seg([ox + f * v, at([u, 0])[1]], [x, at([u, 0])[1]], 'ext'); vDim(x, at([c[0], 0])[1], at([c[1], 0])[1], mm(c[1] - c[0])); } }
      const flap = (q, c, x) => { const a = at(q)[1], b = at([c[1], 0])[1]; for (const e of [a, b]) seg([ox + f * q[1], e], [x, e], 'ext'); seg([x, a], [x, b], 'dim'); tick(x, a); tick(x, b); text(x, b + 4, '舵 ' + mm(c[1] - q[0]), 'text-anchor="middle"'); };
      for (const l of p.lines) if (l.type === 'hinge') for (const k of [l.from, l.to]) { const q = p.points[k], c = chord(q[1]); if (c && c[1] - q[0] >= 1) flap(q, c, ox + f * q[1] + (one ? Math.abs(q[1]) < 0.05 ? -13 : (Math.abs(q[1] - v1) < 8 || lv.some(v => v !== q[1] && v > q[1] && v - q[1] < 8) || P.some(o => Math.abs(o[1] - q[1]) < 0.05) ? 12 : 0) : P.some(o => Math.abs(o[1] - q[1]) < 0.05) ? (q[1] - v0 < 3 ? 5 : -8) : 0)); }
      le.forEach((u, i) => { const x = one ? ox - v1 - 4 - 5 * i : ox + v1 + 10 + 5 * i, v = st.find(v => Math.abs((chord(v) || [NaN])[0] - u) < 0.02), e = at([u, 0])[1]; seg([x, e], [ox + f * v, e], 'ext'); vDim(x, y, e, mm(u - u0)); }); if (le.length) seg([one ? ox - v1 - side : ox + v1 + side, y], [ox + f * (st.find(v => Math.abs((chord(v) || [NaN])[0] - u0) < 0.02) || 0), y], 'ext');
      const named = [...new Set([...p.outline, ...p.lines.flatMap(l => [l.from, l.to])])], mid = [0, 1].map(i => P.reduce((s, q) => s + q[i], 0) / n); if (named.length <= 16) for (const k of named) { const q = p.points[k], a = at(q), r = Math.hypot(mid[0] - q[0], mid[1] - q[1]) || 1; dot(...a); text(a[0] + 3.6 * (mid[1] - q[1]) / r, a[1] + 3.6 * (mid[0] - q[0]) / r + 1.2, k, 'text-anchor="middle"'); }
      const sp = st.filter(v => Math.abs(v) > 0.05); sp.forEach((v, i) => { const Y = yb + low + 6 + 4.8 * i, c = chord(v); if (c) seg([ox + v, at([c[1], 0])[1]], [ox + v, Y], 'ext'); hDim(...(v > 0 ? [ox, ox + v] : [ox + v, ox]), Y, mm(Math.abs(v))); }); let rows = sp.length; if (one) { const Y = yb + 6 + 4.8 * rows++; for (const s of [-1, 1]) seg([ox + s * v1, yb], [ox + s * v1, Y], 'ext'); hDim(ox - v1, ox + v1, Y, `全幅 ${mm(2 * v1)}（折る前）`); } { const t = chord(0); seg([ox, t && v0 <= 0 ? at([t[1], 0])[1] : yb], [ox, yb + low + 6 + 4.8 * (rows - (one ? 2 : 1))], 'ext'); }
      if (!main && p === on.find(E.isS) && one) { // 胴体のない機体では、クリップと重心を面の上に示す
        const X = p.place.x, Y = x => at([x - X, 0])[1]; if (clipSay) { g.push(`<rect x="${(ox - 4).toFixed(2)}" y="${Y(d.clips.x).toFixed(2)}" width="8" height="${d.clips.len}" class="fold"/>`); const e = d.clips.x + d.clips.len; text(ox + 5, cg !== undefined && Math.abs(cg + 1.7 - e) < 4 ? Y(d.clips.x) + 2.5 : Y(e) - 0.5, 'クリップ'); } if (cg !== undefined) { seg([ox - 3, Y(cg)], [ox + 3, Y(cg)], 'cut'); text(ox + 5.5, Y(cg) + 1.2, `重心 ${n1(cg)}`); } }
      for (const l of p.lines) for (const s of one ? [1, -1] : [1]) { const a = at(p.points[l.from], s), b = at(p.points[l.to], s); seg(a, b, l.type === 'fold' ? 'fold' : 'hinge'); const fo = l.type === 'fold', k = fo ? 0.45 : 0.25; const say = `${l.type === 'fold' ? (l.angle >= 0 ? '上へ折る' : '下へ折る') : (l.angle >= 0 ? '舵 下げ' : '舵 上げ') + (l.mode === 'opposite' ? '（左は逆）' : '')} ${n1(Math.abs(l.angle))}°`; if (s < 0) continue; if (!fo && Math.abs(b[0] - a[0]) < 35) more += '　' + say; else text(a[0] + (b[0] - a[0]) * k + (fo ? -1 : 1), a[1] + (b[1] - a[1]) * k - 1, say, fo ? 'text-anchor="end"' : ''); }
      W = Math.max(W, ox + v1 + (one ? 4 : side) + 4); y += u1 - u0 + low + 4.8 * rows + 9; text(M, y, `取付角 ${n1(p.place.incidence)}°${p.profile === 'plate' ? '' : '　キャンバー ' + n1(p.camber) + '%（中心で高さ ' + n1(Math.abs(p.camber) / 100 * Math.max(...st.map(v => (v >= -0.05 && chord(v) ? chord(v)[1] - chord(v)[0] : 0)).slice(0, 1))) + '）'}${p.twist ? '　翼端ねじり ' + n1(p.twist) + '°' : ''}${!one && p.place.roll ? '　傾き ' + n1(p.place.roll) + '°' : ''}${more}`); y += 5;
      let row = '点（後ろ, 外）'; const room = Math.max(W, 190) - 2 * M; for (const k of [...new Set([...p.outline, ...p.lines.flatMap(l => [l.from, l.to])])]) { const t = `　${k} ${mm(p.points[k][0])}, ${mm(p.points[k][1])}`; if (wide(row + t) > room) { text(M, y, row); y += 4.5; row = ''; } row += t; } text(M, y, row); y += 9;
    }
    for (const f of on.filter(p => !E.isS(p))) {
      const L = Math.hypot(f.to[0] - f.from[0], f.to[2] - f.from[2], f.to[1] - f.from[1]); text(M, y - 1.5, `${f.name}（側面）　${mat(f)}　幅 ${n1(f.width)} mm${f.mirror ? '　左右2本' : ''}${f.role === 'mount' ? '　前端は機首から ' + n1(f.from[0]) + ' mm' : ''}`); y += f === main ? 5 : 1;
      const w = f.role === 'mount' && f.follow && d.parts.find(p => p.id === f.follow), drop = w && w.place ? Math.min(f.height, Math.max(0, L * Math.sin(w.place.incidence * E.D2R))) : 0; poly([[M, y], [M + L, y + drop], [M + L, y + f.height], [M, y + f.height]]);
      if (f === main) {
        const mk = (x, t, dy) => { seg([M + x - f.from[0], y - 2], [M + x - f.from[0], y + f.height + 2], 'fold'); text(M + x - f.from[0], y + f.height + dy, t, 'text-anchor="middle"'); }; let k = 0; on.filter(E.isS).forEach(p => { const x = p.place.x + E.chordAt(p, 0)[0]; if (x >= f.from[0] && x <= f.to[0]) mk(x, p.name + '前縁 ' + n1(x), 6 + 4.5 * (k++ % 3)); });
        if (cg !== undefined) mk(cg, `重心 ${n1(cg)}`, 19.5); const cl = Object.entries(E.CLIPS).filter(([c]) => d.clips[c]).map(([c, o]) => `${o.label}${d.clips[c]}`).join('・');
        if (cl) { g.push(`<rect x="${(M + d.clips.x - f.from[0]).toFixed(2)}" y="${y - 1}" width="${d.clips.len}" height="${f.height + 2}" class="fold"/>`); text(M + d.clips.x - f.from[0], y + f.height + 24, `クリップ ${cl}（機首から ${mm(d.clips.x)}～${mm(d.clips.x + d.clips.len)}）`); } y += 24;
      }
      { const b = y + f.height, top = f === main ? y - 24 : y; hDim(M, M + L, b + (f === main ? 5 : 5.5), mm(L)); vDim(M - 2, top, top + f.height, mm(f.height)); if (drop > 0.05) vDim(M + L + 2.5, y + drop, b, mm(f.height - drop), true); }
      W = Math.max(W, L + 2 * M); y += f.height + 15;
    }
    if (!main) { const t = `クリップ ${clipSay ? `${clipSay}　機首から ${mm(d.clips.x)}～${mm(d.clips.x + d.clips.len)} mm` : 'なし'}${cg !== undefined ? '　重心 ' + n1(cg) + ' mm' : ''}`; const beside = W >= 2 * M + 125 + wide(t); text(beside ? M + 125 : M, y + 1.2, t); if (!beside) y += 6.5; }
    g.push(`<path d="M${M},${y.toFixed(2)}h50m-50,-1.5v3m50,-3v3" class="cut"/>`); text(M + 53, y + 1.2, 'ここが 50 mm になっているか定規で確認'); y += 6;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W.toFixed(1)}mm" height="${y.toFixed(1)}mm" viewBox="0 0 ${W.toFixed(1)} ${y.toFixed(1)}"><style>.cut{fill:none;stroke:#000;stroke-width:.25}.fold{fill:none;stroke:#000;stroke-width:.2;stroke-dasharray:2 1.2}.hinge{fill:none;stroke:#000;stroke-width:.2;stroke-dasharray:4 1 .6 1}.dim{fill:none;stroke:#000;stroke-width:.13}.ext{fill:none;stroke:#777;stroke-width:.1}text{font-family:sans-serif}</style><rect width="100%" height="100%" fill="#fff"/>${g.join('')}</svg>`;
  }
  // 保存ファイルの文字列 → 状態。空なら既定値、別のファイルなら例外
  function parseFile(text) {
    if (!text || !text.trim()) return cleanState(null);
    const j = JSON.parse(text); if (!j || ![KEY, V2, OLD].includes(j.app)) throw new Error('設計ファイルではありません');
    return cleanState(j.app === OLD ? upgrade(j) : j);
  }
  const fileText = st => JSON.stringify({ app: KEY, ...st }, null, 1);
  // 「開く」。設計だけのファイル（版や AI の提案）なら、比較リスト・飛行記録などは今のものを残す
  function openFile(text, now) { const s = parseFile(text), j = JSON.parse(text); for (const k of ['saved', 'flights', 'sigmas', 'rules']) if (j[k] === undefined) s[k] = now[k]; return s; }

  // ------------------------------------------------------------------ 版。1つの版を1つのファイルにする。list は [{file, text}]
  function versions(list) {
    return list.map(({ file, text }) => { try { const j = JSON.parse(text); if (j.app !== KEY || !j.version || !Number.isInteger(j.version.no)) return null; const v = j.version, n = k => (Number.isFinite(v[k]) ? v[k] : null); return { file, no: v.no, time: String(v.time || ''), note: String(v.note || ''), distance: n('distance'), mass: n('mass'), cg: n('cg'), sm: n('sm'), dist: n('dist'), design: cleanDesign(j.design) }; } catch { return null; } }).filter(Boolean).sort((a, b) => b.no - a.no || (a.time < b.time ? 1 : -1));
  }
  // 版を1つ作る。cur は解析結果（なければ数値なし）。直前の版と同じ設計でメモもなければ null
  function newVersion(list, st, cur, note) {
    const V = versions(list), d = cleanDesign(st.design), t = new Date(), p = (v, n = 2) => String(v).padStart(n, '0'); if (V.length && !note && JSON.stringify(V[0].design) === JSON.stringify(d)) return null;
    const no = V.length ? V[0].no + 1 : 1, day = [t.getFullYear(), p(t.getMonth() + 1), p(t.getDate())], clock = [p(t.getHours()), p(t.getMinutes())], r = (v, k) => (Number.isFinite(v) ? +v.toFixed(k) : undefined);
    const version = { no, time: day.join('-') + ' ' + clock.join(':'), note: (note || '').slice(0, 100), ...(cur ? { distance: r(cur.sim.distance, 2), mass: r(cur.veh.mass.m * 1000, 3), cg: r(cur.cg, 1), sm: r(cur.np.sm, 1), dist: r(cur.ext.dist, 1) } : {}) };
    const name = `v${p(no, 3)}_${(d.name || '設計').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')}${cur ? '_' + num(cur.sim.distance, 1) + 'm' : ''}_${day.join('')}-${clock.join('')}.json`; return { no, name, text: JSON.stringify({ app: KEY, version, design: d, rules: st.rules }, null, 1) };
  }
  return { openFile, versions, newVersion, KEY, V2, OLD, RULES, GROUPS, ROLES, NAME, ID, partFields, thick, cleanPart, num, cleanDesign, cleanFlight, cleanState, upgrade, createPool, advice, optimize, stats, templateSVG, parseFile, fileText };
}
if (typeof module !== 'undefined') module.exports = createShared;
