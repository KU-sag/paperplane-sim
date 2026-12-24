/* MCP サーバー本体（JSON-RPC 2.0、1行1メッセージ）。入出力と保存先は呼び出し側から渡す
 * env: {E, S, pool, store: {read(), write(text, ver)}, send(line)} */
function createMcp({ E, S, pool, store, send }) {
  const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'], r = (v, d = 3) => (Number.isFinite(v) ? +v.toFixed(d) : null);
  const fail = m => { throw new Error(m); };

  // ---------------------------------------------------------------- 項目の定義と検査
  const FIELDS = new Map(); // パス → {label, unit, type, min, max, options}
  const def = (f, group) => ({ group, label: f.label, unit: f.unit || undefined, type: f.chk ? 'boolean' : f.opts ? 'string' : f.int ? 'integer' : 'number', min: f.min, max: f.max, available_mm: f.stock, options: f.opts && f.opts.map(([v, l]) => ({ value: v, label: l })) });
  for (const [group, , fs] of S.GROUPS) for (const f of fs) FIELDS.set(f.p[0] === '@' ? 'rules.' + f.p.slice(1) : f.p, def(f, group));
  const partDefs = (p, d) => Object.fromEntries([...S.partFields(p, d).map(f => [f.p, def(f)]), ['enabled', { label: 'この部品を使う', type: 'boolean' }]]);
  function checkValue(key, v, def) {
    const f = def || FIELDS.get(key); if (!f) fail(`項目 ${key} はありません。get_schema で名前を確認してください`);
    if (f.type === 'boolean') { if (typeof v !== 'boolean') fail(`${key} は true か false で指定してください`); return; }
    if (f.options) { if (!f.options.some(o => o.value === v)) fail(`${key} は ${f.options.map(o => o.value).join(', ')} のどれかです`); return; }
    if (typeof v !== 'number' || !Number.isFinite(v)) fail(`${key} は数値で指定してください`);
    if (f.type === 'integer' && !Number.isInteger(v)) fail(`${key} は整数で指定してください`);
    if (v < f.min || v > f.max) fail(`${key} は ${f.min ?? '−∞'} ～ ${f.max ?? '∞'} の範囲です`);
  }
  function applyChanges(st, changes) { // 1つでも不正なら全体を取りやめる
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) fail('changes は {"項目": 値} の形で指定してください');
    if (changes.engine === 'lowre') changes = { ...changes, engine: 'lowre11' }; // 廃止した名前の読み替え
    for (const [k, v] of Object.entries(changes)) {
      if (k === 'name') { if (typeof v !== 'string' || !v.trim() || v.length > 40) fail('name は1～40文字です'); st.design.name = v; continue; }
      const m = /^parts\.([\w-]+)\.(.+)$/.exec(k);
      if (m) { partChange(st.design, m[1], m[2], v, changes, k); continue; }
      checkValue(k, v);
      if (k.startsWith('rules.')) st.rules[k.slice(6)] = v; else E.path(k, st.design, v);
    }
    E.buildVehicle(st.design, 'fast'); return st;
  }

  const point = (v, n) => { if (!Array.isArray(v) || v.length !== 2 || !v.every(u => Number.isFinite(u) && Math.abs(u) <= 1000)) fail(`${n} は [後ろ向き mm, 外向き mm] の数値2つです`); return v.slice(); };
  function partChange(d, id, key, v, changes, full) {
    const p = E.part(d, id) || fail(`部品 ${id} はありません（${d.parts.map(q => q.id).join(', ')}）`);
    if (key === 'name') { if (typeof v !== 'string' || !v.trim() || v.length > 20) fail('部品の name は1～20文字です'); p.name = v; return; }
    if (E.isS(p)) {
      const m = /^points\.([^.]+)$/.exec(key); if (m) { if (!S.NAME.test(m[1])) fail('点の名前は英字で始まる6文字以内の英数字です'); p.points[m[1]] = point(v, full); return; }
      const a = /^lines\.(\d+)\.angle$/.exec(key); if (a) { if (!p.lines[+a[1]]) fail(`${full} はありません`); if (!Number.isFinite(v)) fail(`${full} は数値で指定してください`); p.lines[+a[1]].angle = v; return; }
      if (key === 'points' || key === 'outline' || key === 'lines') { replacePart(d, { ...p, [key]: v }); return; }
    }
    const f = partDefs(p, d)[key]; if (!f) fail(`項目 ${full} はありません。get_schema で名前を確認してください`); checkValue(full, v, f);
    if (key === 'place.x' || key === 'place.z') { E.movePart(d, id, key === 'place.x' ? v - p.place.x : 0, key === 'place.z' ? v - p.place.z : 0); p.place[key.slice(6)] = v; return; }
    E.path(key, p, v); if (key === 'material' && E.isS(p) && changes[`parts.${id}.thickness`] === undefined) p.thickness = E.MATERIALS[v].t; // 素材だけ変えたら標準の板厚にする
  }
  // 部品を丸ごと追加・置換。読み飛ばされる値があれば拒否する
  function replacePart(d, q) {
    if (!q || typeof q !== 'object' || Array.isArray(q)) fail('part はオブジェクトです'); if (!S.ID.test(q.id)) fail('part.id は英字で始まる24文字以内の英数字です'); if (!['surface', 'body'].includes(q.type)) fail("part.type は 'surface' か 'body' です");
    const c = S.cleanPart(q, new Set()), same = (a, b, n) => { for (const k in a) { if (!b || typeof b !== 'object' || !Object.hasOwn(b, k)) fail(`${n}${k} は使えない項目か値です`); if (a[k] && typeof a[k] === 'object') same(a[k], b[k], n + k + '.'); else if (a[k] !== b[k]) fail(`${n}${k} の値 ${JSON.stringify(a[k])} は使えません`); } }; same(q, c, 'part.');
    for (const [k, f] of Object.entries(partDefs(c, d))) if (k !== 'follow') checkValue('part.' + k, E.path(k, c), f);
    const i = d.parts.findIndex(p => p.id === c.id); if (i >= 0) d.parts[i] = c; else { if (d.parts.length >= 20) fail('部品は20個までです'); d.parts.push(c); } return c;
  }

  // ---------------------------------------------------------------- 保存
  const load = async () => { const f = await store.read(); try { return { st: S.parseFile(f.text), ver: f.ver }; } catch (e) { fail('設計ファイルを読めません: ' + e.message); } };
  async function edit(fn) { // 読んでから書くまでに画面側で変更があれば、読み直してやり直す
    for (let i = 0; i < 5; i++) { const { st, ver } = await load(), out = await fn(st), w = await store.write(S.fileText(st), ver); if (w.status !== 'conflict') return out; }
    fail('ほかの操作と重なって保存できませんでした。もう一度実行してください');
  }

  // ---------------------------------------------------------------- 解析
  function analyze(d, rules, detail) {
    const c = E.summary(d, 'std'), t = c.trim; c.sim = E.simulate(c.veh); const s = c.sim;
    const out = {
      name: d.name, engine: d.engine, flight: { distance_m: r(s.distance), lateral_m: r(s.lateral), straight_m: r(s.straight), time_s: r(s.time), max_height_m: r(s.hMax), max_load_g: r(s.nMax, 2), end: s.end },
      drop: { angle_deg: d.launch.elev, height_m: d.launch.height, initial_speed_mps: 0 },
      glide: t && { ratio: r(t.LD, 2), speed_mps: r(t.V, 2), alpha_deg: r(t.alpha, 2), CL: r(t.CL), CD: r(t.CD, 4), stalled_fraction: r(t.stall, 2) },
      mass_g: r(c.mass), mass_breakdown_g: Object.fromEntries(Object.entries(c.veh.mass.breakdown).map(([k, v]) => [k, r(v)])), cg_mm: r(c.cg, 1), neutral_point_mm: r(c.np.xnp, 1), static_margin_percent: r(c.np.sm, 1),
      max_two_point: { distance_mm: r(c.ext.dist, 2), between: [c.ext.a.n, c.ext.b.n], limit_mm: rules.dist, ok: c.ext.dist <= rules.dist }, length_mm: r(c.ext.length, 1), span_mm: r(c.ext.span, 1), wing_loading_g_per_dm2: r(c.loading, 2),
      advice: S.advice(d, rules, c).map(([level, message]) => ({ level, message })),
    };
    if (detail && t) { out.modes = t.stall > 0.2 ? '釣り合い点が失速域のため省略' : (m => [...m.lon, ...m.lat].map(q => ({ name: q.name, stable: q.stable, period_s: r(q.period), damping: q.im ? r(q.zeta) : null, half_or_double_time_s: r(q.t2) })))(E.modes(c.veh, t)); const q = E.structure(c.veh, t, Math.max(1, s.nMax)); out.wing_strength = { safety_factor: r(q.safety, 1), tip_deflection_mm: r(q.deflection, 1) }; out.polar = E.polar(c.veh, -4, 12, 2).map(p => ({ alpha_deg: p.alpha, CL: r(p.CL), CD: r(p.CD, 4), Cm: r(p.Cm, 4), glide_ratio: r(p.LD, 2) })); }
    return { out, sim: s };
  }
  const trial = async changes => { const { st } = await load(); if (changes) applyChanges(st, changes); return st; };
  const brief = o => ({ engine: o.engine, distance_m: o.flight.distance_m, mass_g: o.mass_g, cg_mm: o.cg_mm, static_margin_percent: o.static_margin_percent, max_two_point_mm: o.max_two_point.distance_mm });
  const int = (v, d, lo, hi, n) => { if (v === undefined) return d; if (!Number.isInteger(v) || v < lo || v > hi) fail(`${n} は ${lo}～${hi} の整数です`); return v; };
  const ms = s => ({ mean_m: r(s.mean), sd_m: r(s.sd), min_m: r(s.min), p10_m: r(s.p10), median_m: r(s.median), p90_m: r(s.p90), max_m: r(s.max) });
  const index = (a, i) => { if (!Number.isInteger(i) || !a[i]) fail('その番号の項目はありません'); return i; };

  // ---------------------------------------------------------------- ツール
  const CH = { type: 'object', description: '変更する項目と値。例: {"parts.wing.material":"balsa","parts.wing.points.B":[10,88],"clips.large":2,"launch.elev":-45}。項目名は get_schema を参照', additionalProperties: true };
  const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false }), tools = [];
  const tool = (name, description, inputSchema, ro, run) => tools.push({ name, description, inputSchema, annotations: { readOnlyHint: ro, destructiveHint: !ro && /^(delete|reset|load)/.test(name), openWorldHint: false }, run });

  tool('get_schema', '設計の形式、全項目（名前・意味・単位・範囲・選択肢）、今の機体にある部品の項目、最適化で動かせる変数、ひな形、素材とクリップの一覧を返す。値を変える前に一度読む。', obj(), true, async () => { const { st } = await load(), d = st.design; return {
    fields: Object.fromEntries(FIELDS), name: '設計名（1～40文字）', parts: Object.fromEntries(d.parts.map(p => [p.id, { name: p.name, type: p.type, fields: partDefs(p, d) }])), part_paths: 'parts.部品のid.項目（例 parts.wing.place.x）。面はさらに parts.id.points.点の名前=[後ろ向き, 外向き]、parts.id.outline、parts.id.lines、parts.id.lines.番号.angle',
    geometry: {
      surface: "points は部品の平面上の点 {名前:[後ろ向き mm, 外向き mm]}、outline は輪郭を一周する点名の順。mirror が true なら右側だけを描き左へ複製。place は取付位置（原点の x,y,z）と incidence（取付角）、roll（傾き。上反角、90 で垂直）。点の原点は付け根の前縁にする",
      lines: "type 'fold' は折り線（前後方向にまっすぐ、外側を angle° 上へ）、'hinge' は舵（線より後ろを angle° 後縁下げ。上げは負）。mode は左右 same（エレベーター）/ opposite（エルロン、左は逆）", body: 'from, to は棒の両端 [x, y, z]。role mount は主翼台で、follow の翼と一緒に動く', role: 'wing は主翼（基準面積に使う。1つ以上必要）、tail は水平尾翼・先尾翼・V尾翼、fin は垂直尾翼・翼端板',
    },
    templates: Object.fromEntries(Object.entries(E.TEMPLATES).map(([k, t]) => [k, t.label])), optimize_vars: E.vars(d).map(v => ({ id: v.id, label: v.label, unit: v.unit, lo: v.lo, hi: v.hi, default: v.on })), materials: E.MATERIALS, clips: E.CLIPS,
    engines: '項目 engine で計算方法を選ぶ。std: 薄翼理論を土台にした標準。dyn: 動的失速。レイノルズ数 1,000〜21,000 の平板と反り板の風洞試験（揚力と抗力）に合わせた翼素の性質に、失速の時間遅れ（はく離の始まり cal.tauLag、広がり cal.tauSep。単位は翼弦を気流が通る時間 c/V）を加える。迎角が急に変わる宙返りや頂点での失速に効く。時定数は平板の実験値がなく仮の値（2 と 3）で、fit_to_flights の params に tauSep・tauLag を入れて動画の軌跡から推定する。lowre11: 低速実験。同じ風洞試験のピッチングモーメント（力のかかる前後位置）の測定値も使った計算で、釣り合いと機首の上げ下げが実験に近い。反りの揚力は std より小さく、失速後の揚力は大きい。主翼の力の位置のずれ cal.cp（% 翼弦、後ろが正）を fit_to_flights の params に cp を入れて推定できる。以前の lowre は廃止し、指定すると lowre11 になる。どれも実機とは未照合。analyze に changes {"engine":"lowre11"} を渡すと保存せずに比べられる。複数のエンジンで良い案を選ぶとよい。断面が airfoil の面は、どのエンジンでも標準の式を使う',
    conventions: 'x は機首から後方への距離、y は右、z は上向き（胴体の高さの中心が0）、長さ mm、質量 g、角度 °。初速は常に 0。投下角度は機体の姿勢で 0=水平、-90=機首が真下。',
  }; });
  tool('get_design', '画面で編集中の設計の全データと規定値を返す。', obj(), true, async () => { const { st } = await load(); return { design: st.design, rules: st.rules, sigmas: st.sigmas, saved_count: st.saved.length, flight_count: st.flights.length }; });
  tool('update_design', '編集中の設計を書き換えて保存する。開いているアプリの画面にもすぐ反映される。不正な値が1つでもあれば何も変更しない。変更前後の飛距離などを返す。', obj({ changes: CH }, ['changes']), false, a => edit(st => { const before = brief(analyze(st.design, st.rules).out); applyChanges(st, a.changes); const o = analyze(st.design, st.rules).out; return { before, after: brief(o), advice: o.advice }; }));
  tool('put_part', '部品を追加する。同じ id の部品があれば丸ごと置き換える。形は get_schema の geometry を参照。省略した項目は標準値になる。', obj({ part: { type: 'object', description: '例: {"id":"plate","name":"翼端板","type":"surface","role":"fin","mirror":true,"material":"styrene","thickness":1,"place":{"x":35,"y":90,"z":14,"roll":90},"points":{"A":[0,0],"B":[12,18],"C":[36,18],"D":[36,0]},"outline":["A","B","C","D"],"lines":[]}', additionalProperties: true } }, ['part']), false, a => edit(st => { const before = brief(analyze(st.design, st.rules).out); replacePart(st.design, a.part); E.buildVehicle(st.design, 'fast'); const o = analyze(st.design, st.rules).out; return { before, after: brief(o), advice: o.advice }; }));
  tool('delete_part', '部品を削除する。', obj({ id: { type: 'string' } }, ['id']), false, a => edit(st => { const d = st.design, i = d.parts.findIndex(p => p.id === a.id); if (i < 0) fail('その id の部品はありません'); const [p] = d.parts.splice(i, 1); for (const q of d.parts) if (q.follow === p.id) q.follow = ''; E.buildVehicle(d, 'fast'); return { deleted: p.name, after: brief(analyze(d, st.rules).out) }; }));
  tool('load_template', '編集中の設計をひな形（通常型・全翼機・全翼機1.1・先尾翼機・V尾翼機・双垂直尾翼機。一覧は get_schema の templates。全翼機は安定余裕が負、全翼機1.1 は安定な設計）に置き換える。投下条件・密度・計算エンジンは引き継ぐ（投下角だけは、そのひな形の値に置き換える）。', obj({ template: { type: 'string', enum: Object.keys(E.TEMPLATES) } }, ['template']), false, a => edit(st => { if (!Object.hasOwn(E.TEMPLATES, a.template)) fail('そのひな形はありません'); const o = st.design, d = E.TEMPLATES[a.template].make(); Object.assign(d, { engine: o.engine, launch: o.launch, density: o.density, env: o.env }); if (Number.isFinite(E.TEMPLATES[a.template].elev)) d.launch = { ...o.launch, elev: E.TEMPLATES[a.template].elev }; for (const k of ['mSmall', 'mLarge', 'mJumbo']) d.clips[k] = o.clips[k]; st.design = d; return brief(analyze(d, st.rules).out); }));
  tool('analyze', '飛距離・滑空性能・重心・安定性・規定・強度を計算する。changes を渡すと、保存せずに変更後を試算する。', obj({ changes: CH, detail: { type: 'boolean', description: 'true なら固有モード・強度・極曲線も返す' } }), true, async a => { const st = await trial(a.changes); return analyze(st.design, st.rules, a.detail).out; });
  tool('simulate', '飛行の軌跡を時系列で返す。changes を渡すと保存せずに試算する。', obj({ changes: CH, points: { type: 'integer', minimum: 2, maximum: 200, description: '返す点の数（既定 40）' } }), true, async a => {
    const n = int(a.points, 40, 2, 200, 'points'), st = await trial(a.changes), s = E.simulate(E.buildVehicle(st.design, 'std')), T = s.track;
    return { distance_m: r(s.distance), lateral_m: r(s.lateral), time_s: r(s.time), end: s.end, columns: ['t_s', 'x_m', 'y_m', 'h_m', 'V_mps', 'alpha_deg', 'pitch_deg', 'roll_deg'], track: Array.from({ length: Math.min(n, T.length) }, (_, i) => T[Math.round(i * (T.length - 1) / Math.max(1, Math.min(n, T.length) - 1))]).map(p => [p.t, p.x, p.y, p.h, p.V, p.alpha, p.theta, p.phi].map(v => r(v))) };
  });
  const axis = { type: 'object', properties: { path: { type: 'string' }, values: { type: 'array', minItems: 1, maxItems: 60, items: { type: ['number', 'string', 'boolean'] } } }, required: ['path', 'values'], additionalProperties: false };
  tool('sweep', '1つまたは2つの項目を振って飛距離を総当たりで計算する（保存しない、最大1500通り）。素材の比較にも使える。', obj({ x: axis, y: axis, changes: CH }, ['x']), true, async a => {
    const st = await trial(a.changes), ys = a.y ? a.y.values : [null], make = (x, y) => { const s = E.clone(st); applyChanges(s, { [a.x.path]: x, ...(a.y ? { [a.y.path]: y } : {}) }); return s.design; };
    if (a.x.values.length * ys.length > 1500) fail('組み合わせは1500通りまでです'); if (a.y && a.y.path === a.x.path) fail('x と y には別の項目を指定してください');
    const D = ys.flatMap(y => a.x.values.map(x => { try { return { design: make(x, y) }; } catch (e) { return { error: e.message }; } })), ok = D.filter(d => d.design), R = await pool.map('sim', ok.map(d => ({ design: d.design }))); ok.forEach((d, i) => { d.r = R[i]; });
    const rows = D.map((d, i) => ({ x: a.x.values[i % a.x.values.length], ...(a.y ? { y: ys[Math.floor(i / a.x.values.length)] } : {}), ...(d.error || d.r.error ? { error: d.error || d.r.error } : { distance_m: r(d.r.distance), time_s: r(d.r.time) }) })), good = rows.filter(q => q.distance_m !== undefined);
    return { x: a.x.path, y: a.y && a.y.path, results: rows, best: good.length ? good.reduce((p, q) => (q.distance_m > p.distance_m ? q : p)) : null };
  });
  tool('monte_carlo', '離し方・工作・風の誤差を与えて何度も飛ばし、飛距離の分布を返す（保存しない）。', obj({ runs: { type: 'integer', minimum: 20, maximum: 2000 }, changes: CH }), true, async a => {
    const N = int(a.runs, 300, 20, 2000, 'runs'), st = await trial(a.changes), o = await pool.map('mc', Array.from({ length: N }, (_, i) => ({ design: st.design, sigmas: st.sigmas, seed: i + 1 }))), bad = o.find(x => x.error); if (bad) fail(bad.error);
    return { runs: N, sigmas: st.sigmas, distance: ms(S.stats(o.map(x => x.distance))), lateral_sd_m: r(S.stats(o.map(x => x.lateral)).sd) };
  });
  tool('optimize', '規定の範囲で飛距離を最大にする寸法・クリップ・投下角度を探す（数秒～1分程度）。素材と投下高さは固定。apply が true のときだけ結果を編集中の設計に保存する。', obj({
    vars: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, lo: { type: 'number' }, hi: { type: 'number' } }, required: ['id'], additionalProperties: false }, description: '動かす変数と範囲。省略すると標準の組み合わせ（get_schema の optimize_vars で default が true のもの）' },
    robust: { type: 'boolean', description: 'true（既定）なら誤差込みの平均−標準偏差、false なら誤差なしの飛距離を最大化' }, generations: { type: 'integer', minimum: 5, maximum: 200, description: '既定 30' }, apply: { type: 'boolean', description: '既定 false' }, changes: CH,
  }), false, async (a, progress) => {
    const gens = int(a.generations, 30, 5, 200, 'generations'), st = await trial(a.changes), VARS = E.vars(st.design);
    const vars = a.vars ? a.vars.map(v => { const b = VARS.find(q => q.id === v.id) || fail(`変数 ${v.id} はありません`), o = { ...b, lo: v.lo ?? b.lo, hi: v.hi ?? b.hi }; if (!(o.hi > o.lo)) fail(`${v.id} の上限は下限より大きくしてください`); return o; }) : VARS.filter(v => v.on);
    if (vars.length < 2 || new Set(vars.map(v => v.id)).size !== vars.length) fail('変数は重複なしで2つ以上指定してください');
    const f = k => VARS.find(v => v.id === k); for (const v of vars) if (f(v.id).int && (!Number.isInteger(v.lo) || !Number.isInteger(v.hi) || v.lo < 0)) fail(`${v.id} の範囲は0以上の整数です`);
    const R = st.rules, o = await S.optimize({ design: st.design, vars, con: { dist: R.dist, massMin: R.massMin, smMin: R.smMin, smMax: R.smMax }, metric: 'distance', robust: a.robust === false ? 0 : 10, sigmas: st.sigmas, gens, pool, progress });
    if (!o.improved) return { improved: false, evaluated: o.n, applied: false };
    let applied = false; if (a.apply) { await edit(s => { s.design = S.cleanDesign(o.design); }); applied = true; }
    const t = analyze(o.design, R).out;
    return { improved: true, applied, feasible: o.feasible, evaluated: o.n, seconds: r(o.seconds, 1), vars: o.vars.map(v => ({ ...v, before: r(v.before), after: r(v.after) })), nominal_distance_m: { before: r(o.nominal[0]), after: r(o.nominal[1]) }, mass_note: o.estimated ? '質量と重心は、実測値に変更ぶんの計算値を加えた推定。製作後に測り直して measured.mass と measured.cg に入れる' : undefined, with_errors_200_runs: { before: ms(o.check[0]), after: ms(o.check[1]) }, result: t, design: o.design };
  });
  tool('list_saved', '比較リストに残した設計案の一覧と飛距離を返す。', obj(), true, async () => { const { st } = await load(); return { designs: st.saved.map((s, i) => { try { return { index: i, name: s.design.name, ...brief(analyze(s.design, st.rules).out) }; } catch (e) { return { index: i, name: s.design.name, error: e.message }; } }) }; });
  tool('save_design', '編集中の設計を比較リストに追加する（最大30件）。大きく変える前の控えに使う。', obj({ name: { type: 'string', description: '省略すると現在の設計名' } }), false, a => edit(st => { if (st.saved.length >= 30) fail('比較リストは30件までです'); const d = E.clone(st.design); if (a.name !== undefined) { if (!a.name.trim() || a.name.length > 40) fail('name は1～40文字です'); d.name = a.name; } st.saved.push({ design: d, show: false }); return { index: st.saved.length - 1, name: d.name }; }));
  const vno = { no: { type: 'integer', description: 'list_versions の no' } };
  tool('save_version', '編集中の設計を、版として1つのファイルに残す（件数の上限なし）。最適化や形の変更の前後に使う。', obj({ note: { type: 'string', description: '変更点などのメモ（100文字まで）' } }), false, async a => { const { st } = await load(), n = (a.note || '').trim(); if (n.length > 100) fail('note は100文字までです'); let c = null; try { c = E.summary(st.design, 'std'); c.sim = E.simulate(c.veh); } catch { /* 計算できない形でも残す */ } const v = S.newVersion(await store.versions(), st, c, n); if (!v) return { saved: false, reason: '直前の版から変わっていません' }; await store.saveVersion(v.name, v.text); return { saved: true, no: v.no, file: v.name }; });
  tool('list_versions', '保存した版の一覧（新しい順）と、保存時の飛距離などを返す。', obj(), true, async () => ({ versions: S.versions(await store.versions()).map(v => ({ no: v.no, time: v.time, name: v.design.name, note: v.note, engine: v.design.engine, distance_m: v.distance, mass_g: v.mass, cg_mm: v.cg, static_margin_percent: v.sm, max_two_point_mm: v.dist })) }));
  tool('load_version', '版を編集中の設計に読み込む。現在の編集内容は置き換わるので、必要なら先に save_version で残す。', obj(vno, ['no']), false, async a => { const v = S.versions(await store.versions()).find(q => q.no === a.no) || fail('その番号の版はありません'); return edit(st => { st.design = E.clone(v.design); return brief(analyze(st.design, st.rules).out); }); });
  tool('load_saved', '比較リストの案を編集中の設計に読み込む。現在の編集内容は置き換わる。', obj({ index: { type: 'integer' } }, ['index']), false, a => edit(st => { st.design = E.clone(st.saved[index(st.saved, a.index)].design); return brief(analyze(st.design, st.rules).out); }));
  tool('delete_saved', '比較リストの案を削除する。', obj({ index: { type: 'integer' } }, ['index']), false, a => edit(st => ({ deleted: st.saved.splice(index(st.saved, a.index), 1)[0].design.name })));
  tool('reset_design', '編集中の設計を最初の「図面の機体」に戻す。比較リストと飛行記録は残る。', obj(), false, () => edit(st => { st.design = E.defaultDesign(); return brief(analyze(st.design, st.rules).out); }));
  tool('list_flights', '試験飛行の記録を返す。', obj(), true, async () => ({ flights: (await load()).st.flights.map((f, i) => ({ index: i, ...f })) }));
  const nn = d => ({ type: 'number', description: d });
  tool('add_flight', '試験飛行の記録を追加する。飛距離・滞空時間・軌跡のどれかが必要。', obj({ elev: nn('投下角度 °（0～-90）'), height: nn('投下高さ m'), wind: nn('風 m/s（追い風が正）'), distance: nn('実測の飛距離 m'), time: nn('滞空時間 s'), track: { type: 'array', description: '[時刻 s, 前方距離 m, 高さ m] の配列', items: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 } } }, ['elev', 'height']), false, a => edit(st => {
    if (!(a.elev >= -90 && a.elev <= 0)) fail('elev は -90～0 です'); if (!(a.height > 0)) fail('height は正の値です'); if (a.distance === undefined && a.time === undefined && !(a.track && a.track.length)) fail('distance・time・track のどれかを指定してください'); if (st.flights.length >= 200) fail('記録は200件までです');
    st.flights.push(S.cleanFlight(a)); return { index: st.flights.length - 1 };
  }));
  tool('delete_flight', '試験飛行の記録を削除する。', obj({ index: { type: 'integer' } }, ['index']), false, a => edit(st => ({ deleted: st.flights.splice(index(st.flights, a.index), 1)[0] })));
  tool('fit_to_flights', '試験飛行の記録に計算が合うよう補正係数を推定する。apply が true のときだけ設計に保存する。', obj({ params: { type: 'array', items: { type: 'string', enum: Object.keys(E.FIT) }, minItems: 1, description: '既定は cdScale と dTail' }, apply: { type: 'boolean' } }), false, async a => {
    const { st } = await load(), ids = a.params || ['cdScale', 'dTail']; if (!ids.length || !ids.every(i => Object.hasOwn(E.FIT, i))) fail('params は ' + Object.keys(E.FIT).join(', ') + ' から選んでください');
    const fl = st.flights.filter(f => E.has(f.elev) && E.has(f.height) && (E.has(f.distance) || E.has(f.time) || f.track.length)); if (!fl.length) fail('使える飛行記録がありません');
    const d = E.clone(st.design); d.cal = { ...E.NOCAL }; const [o] = await pool.map('fit', [{ design: d, flights: fl, ids }]); if (o.error) fail(o.error);
    if (a.apply) await edit(s => { s.design.cal = o.cal; });
    return { applied: !!a.apply, calibration: Object.fromEntries(ids.map(i => [i, { label: E.FIT[i].label, value: r(o.cal[i]) }])), flights: fl.map((f, i) => ({ measured_m: f.distance, before_m: r(o.before[i].distance), after_m: r(o.pred[i].distance) })), note: fl.length < 3 ? '記録が少ないため、推定値は一般的な範囲に引き寄せられています' : undefined };
  });
  tool('export_template', '実寸型紙を SVG の文字列で返す（mm 単位、倍率100%で印刷）。', obj(), true, async () => { const { st } = await load(); return S.templateSVG(st.design, E.summary(st.design, 'std').cg); });

  // ---------------------------------------------------------------- JSON-RPC
  const INSTR = '2点間200mm以下の小型滑空機を初速0で投下したときの飛距離を解析・設計するサーバー。最初に get_schema と get_design を読む。試算は analyze / sweep（保存されない）、書き換えは update_design、部品の追加・置換は put_part。機体は点・輪郭・折り線・舵で表す部品の集まり。大きく変える前に save_version で版を残す。計算は実機の記録で補正するまで、案どうしの比較に使う。';
  const reply = o => send(JSON.stringify({ jsonrpc: '2.0', ...o })), err = (id, code, message) => reply({ id, error: { code, message } });
  async function handle(line) {
    if (!line.trim()) return; let q; try { q = JSON.parse(line); } catch { return err(null, -32700, 'Parse error'); }
    if (!q || typeof q !== 'object' || Array.isArray(q) || q.jsonrpc !== '2.0' || typeof q.method !== 'string') { if (q && (q.result !== undefined || q.error !== undefined)) return; return err((q && q.id) ?? null, -32600, 'Invalid Request'); }
    const { id, method } = q, p = q.params || {}; if (id === undefined) return; // 通知には応答しない
    if (method === 'initialize') return reply({ id, result: { protocolVersion: VERSIONS.includes(p.protocolVersion) ? p.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'glider-sim', title: '小型滑空機 飛行解析', version: '2.0.0' }, instructions: INSTR } });
    if (method === 'ping') return reply({ id, result: {} });
    if (method === 'tools/list') return reply({ id, result: { tools: tools.map(({ run, ...t }) => t) } });
    if (method !== 'tools/call') return err(id, -32601, 'Method not found: ' + method);
    const t = tools.find(x => x.name === p.name); if (!t) return err(id, -32602, 'Unknown tool: ' + p.name);
    const a = p.arguments || {}, tok = p._meta && p._meta.progressToken; let last = -1;
    try {
      for (const k in a) if (!Object.hasOwn(t.inputSchema.properties, k)) fail(`引数 ${k} はありません`); for (const k of t.inputSchema.required) if (a[k] === undefined) fail(`引数 ${k} が必要です`);
      const o = await t.run(a, (f, message) => { if (tok !== undefined && f > last + 0.02) { last = f; send(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: tok, progress: f, total: 1, message } })); } });
      reply({ id, result: { content: [{ type: 'text', text: typeof o === 'string' ? o : JSON.stringify(o) }] } });
    } catch (e) { reply({ id, result: { content: [{ type: 'text', text: 'エラー: ' + e.message }], isError: true } }); }
  }
  return { handle, tools };
}
if (typeof module !== 'undefined') module.exports = createMcp;
