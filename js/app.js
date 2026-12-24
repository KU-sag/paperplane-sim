/* 画面の制御 */
(() => {
  'use strict';
  const E = createEngine(), $ = id => document.getElementById(id), { esc, num } = Charts, S = createShared(E), { KEY, V2, OLD, GROUPS, cleanDesign, cleanState, upgrade } = S, pool = S.createPool();
  // ------------------------------------------------------------------ 状態と保存
  let st, cur = null, tab = 'design', storeOK = true;
  const host = typeof Host !== 'undefined' && Host.on ? Host : null; // デスクトップ版では共有ファイルに保存する
  const note = m => { $('sync').textContent = m; };
  let persist;
  if (!host) {
    try {
      const now = localStorage.getItem(KEY) || localStorage.getItem(V2), old = localStorage.getItem(OLD);
      if (now || !old) st = cleanState(JSON.parse(now));
      else { const u = upgrade(JSON.parse(old)); st = cleanState({ saved: [...(u.design ? [{ design: u.design, show: false }] : []), ...u.saved] }); }
    } catch { st = cleanState(null); }
    persist = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); storeOK = true; } catch { storeOK = false; } };
  } else {
    st = cleanState(null);
    let ver = null, last = '', busy = false;       // ver が null の間（読み込み前・読み込み失敗時）は書き込まない
    const take = (text, v, m) => { st = S.parseFile(text); last = text ? S.fileText(st) : ''; if (ver === null) histReset(); ver = v; buildInputs(); buildSig(); buildFlights(); update(); note(m); }; // 起動時の仮の設計には戻さない
    const fail = e => { ver = null; note('設計ファイルを扱えません: ' + e.message + '（自動保存を停止中）'); };
    const open = () => host.read().then(r => take(r.text, r.ver, '')).catch(fail);
    persist = async () => {
      if (ver === null || busy) return;
      const text = S.fileText(st); if (text === last) return;
      busy = true;
      try {
        const r = await host.write(text, ver);
        if (r.status === 'conflict') take(r.text, r.ver, 'ほかで更新された内容を読み込みました（直前の入力は反映されていません）');
        else { ver = r.ver; last = text; }
      } catch (e) { fail(e); }
      busy = false; if (ver !== null && S.fileText(st) !== last) persist();
    };
    host.changed((text, v) => { if (v === ver) return; if (busy) { setTimeout(resync, 100); return; } try { take(text, v, `AI などの変更を反映しました（${new Date().toLocaleTimeString()}）`); } catch (e) { fail(e); } });
    const resync = () => (busy ? setTimeout(resync, 100) : host.read().then(r => { if (!busy && ver !== null && r.ver !== ver) take(r.text, r.ver, 'ほかで更新された内容を読み込みました'); }).catch(fail));
    setTimeout(open, 0);
  }
  const download = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  // 版の保存先。デスクトップ版はドキュメントの「版」フォルダー、ブラウザで開いたときはブラウザの中
  const VKEY = 'glider-sim-versions', vstore = host ? { list: host.versions, save: host.saveVersion } : { list: async () => JSON.parse(localStorage.getItem(VKEY) || '[]'), save: async (file, text) => { const L = JSON.parse(localStorage.getItem(VKEY) || '[]'); localStorage.setItem(VKEY, JSON.stringify([...L, { file, text }])); return ''; } };
  let vbusy = false;
  async function saveVersion() {
    if (vbusy) return; vbusy = true;
    try {
      let c = null; try { c = E.summary(st.design, 'std'); c.sim = E.simulate(c.veh); } catch { /* 計算できない形でも控えは残す */ }
      const v = S.newVersion(await vstore.list(), st, c, $('verNote').value.trim()); if (!v) note('直前の版から変わっていないので、保存していません'); else { await vstore.save(v.name, v.text); $('verNote').value = ''; note(`版 v${String(v.no).padStart(3, '0')} を保存しました（${new Date().toLocaleTimeString()}）`); }
      if (tab === 'ver') await drawVersions();
    } catch (e) { note('版を保存できません: ' + e.message); } vbusy = false;
  }
  let vlist = [];
  async function drawVersions() {
    try { vlist = S.versions(await vstore.list()); } catch (e) { $('vers').innerHTML = `<p class="err">版を読めません: ${esc(e.message)}</p>`; return; }
    const f = (v, d) => (v === null ? '—' : num(v, d)); $('vers').innerHTML = vlist.length ? `<table class="data"><thead><tr>${['版', '日時', '名前', 'メモ', 'エンジン', '飛距離 [m]', '質量 [g]', '重心 [mm]', '安定余裕 [%]', '2点間 [mm]', ''].map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${vlist.map((v, i) => `<tr><td>v${String(v.no).padStart(3, '0')}</td><td style="white-space:nowrap">${esc(v.time)}</td><td>${esc(v.design.name)}</td><td>${esc(v.note)}</td><td>${E.ENGINES[v.design.engine]}</td><td>${f(v.distance, 1)}</td><td>${f(v.mass, 2)}</td><td>${f(v.cg, 1)}</td><td>${f(v.sm, 0)}</td><td>${f(v.dist, 1)}</td><td style="white-space:nowrap"><button class="mini" data-back="${i}">この版に戻す</button> <button class="mini" data-cmp="${i}">比較に追加</button></td></tr>`).join('')}</tbody></table>` : '<p class="empty">まだ版がありません。画面上部の「版を保存」か Ctrl+S で残せます。</p>';
  }
  const fileName = () => (st.design.name || '設計').replace(/[\\/:*?"<>|]/g, '_');

  // ------------------------------------------------------------------ 入力欄
  const get = p => p[0] === '@' ? st.rules[p.slice(1)] : E.path(p, st.design);
  const set = (p, v) => p[0] === '@' ? (st.rules[p.slice(1)] = v) : E.path(p, st.design, v);
  const $$ = p => 'i-' + p.replace(/[@.]/g, '-');
  function fieldHTML(f, v, pre) { // 入力欄1行
    const id = pre ? pre + '-' + f.p.replace(/\./g, '-') : $$(f.p); if (f.chk) return `<div class="f check"><input type="checkbox" id="${id}" data-p="${f.p}" ${v ? 'checked' : ''}><label for="${id}">${f.label}</label></div>`;
    const L = f.stock && (f.stock.includes(v) ? f.stock : [v, ...f.stock]);
    const c = L ? `<select id="${id}" data-p="${f.p}" data-num="1">${L.map(t => `<option value="${t}" ${t === v ? 'selected' : ''}>${+(+t).toFixed(3)} mm${f.stock.includes(t) ? '' : '（一覧外）'}</option>`).join('')}</select>` : f.opts ? `<select id="${id}" data-p="${f.p}">${f.opts.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : `<input type="number" id="${id}" data-p="${f.p}" step="${f.step}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} value="${+(+v).toFixed(4)}"><span>${f.unit}</span>`;
    return `<div class="f" data-w="${f.p}"><label for="${id}">${esc(f.label)}</label>${c}</div>`;
  }
  // 部品ごとの素材は、今ある部品から作る
  const matGroup = () => ['部位ごとの素材', 1, st.design.parts.filter(p => p.enabled).flatMap(p => [{ p: `parts.${p.id}.material`, label: p.name, opts: Object.entries(E.MATERIALS).map(([k, m]) => [k, m.label]) }, ...(E.isS(p) ? [{ ...S.thick(p), p: `parts.${p.id}.thickness`, label: `${p.name}の板厚` }] : [])])];
  const groups = () => [GROUPS[0], GROUPS[1], matGroup(), ...GROUPS.slice(2)];
  // ほかのエンジンの飛距離も並べる（入力が落ち着いてから計算する）
  const ENGNOTE = { std: '薄翼理論と一般的な目安の値による計算です。', dyn: '低速の風洞データ（揚力と抗力）に、失速の時間遅れ（仮の値。実測合わせで推定）を加えた計算です。', lowre11: '平板と反り板の、低速の風洞データ（揚力・抗力・力のかかる前後位置）に合わせた計算です。' };
  let engT = 0;
  function engineNote() {
    clearTimeout(engT); const el = $('engNote'); if (!el) return; if (!cur) { el.textContent = ''; return; }
    const fit = Object.keys(E.NOCAL).some(k => st.design.cal[k] !== E.NOCAL[k]) ? '補正係数が入っています。エンジンを切り替えたら、実測合わせをやり直してください。' : '', show = o => { el.innerHTML = `<table class="data"><tbody>${Object.entries(E.ENGINES).map(([k, l]) => `<tr class="${k === st.design.engine ? 'on' : ''}"><td>${l}</td><td>${o[k] === undefined ? '…' : num(o[k], 1) + ' m'}</td></tr>`).join('')}</tbody></table>${ENGNOTE[st.design.engine]}${fit}`; };
    const o = { [st.design.engine]: cur.sim.distance }; if (!el.textContent) show(o);
    engT = setTimeout(() => { for (const k in E.ENGINES) if (o[k] === undefined) try { o[k] = E.simulate(E.buildVehicle({ ...st.design, engine: k }, 'std'), { lite: true }).distance; } catch { return; } show(o); }, 250);
  }
  function buildInputs(keep) {
    const open = {}; document.querySelectorAll('#inputs details').forEach(d => { open[d.dataset.g] = d.open; });
    $('name').value = st.design.name;
    $('inputs').innerHTML = '<button id="goShape" class="primary" style="margin:10px 0 4px;width:100%">部品の形を編集</button>' + groups().map(([g, o, fs]) => `<details data-g="${g}" ${(open[g] ?? o) ? 'open' : ''}><summary>${g}</summary>${fs.map(f => fieldHTML(f, get(f.p))).join('')}${g === '計算エンジン' ? '<div class="note" id="engNote" role="status"></div>' : ''}</details>`).join('');
    toggles(); if (!keep && shape) shape.render();
  }
  function toggles() { for (const [, , fs] of GROUPS) for (const f of fs) if (f.when) { const el = document.querySelector(`[data-w="${f.p}"]`); if (el) el.style.display = f.when(st.design) ? '' : 'none'; } }
  let timer; const later = () => { clearTimeout(timer); timer = setTimeout(update, 60); };
  $('inputs').addEventListener('input', e => {
    const p = e.target.dataset.p; if (!p) return;
    if (e.target.type === 'number') { const v = e.target.valueAsNumber, f = groups().flatMap(g => g[2]).find(x => x.p === p) || {}, ok = isFinite(v) && !(v < f.min) && !(v > f.max) && !(f.int && !Number.isInteger(v)); e.target.classList.toggle('bad', !ok); if (!ok) return; set(p, v); }
    else if (e.target.type === 'checkbox') { if (p === 'measured.use' && e.target.checked && cur) { st.design.measured.mass = +cur.mass.toFixed(2); st.design.measured.cg = +cur.cg.toFixed(1); } set(p, e.target.checked); if (p === 'measured.use') buildInputs(); }
    else { set(p, e.target.dataset.num ? +e.target.value : e.target.value); const m = /^parts\.([\w-]+)\.material$/.exec(p), o = m && E.part(st.design, m[1]); if (o) { if (E.isS(o)) o.thickness = E.MATERIALS[o.material].t; buildInputs(); } }
    toggles(); later();
  });
  $('inputs').addEventListener('click', e => { if (e.target.id === 'goShape') selectTab('shape'); });
  $('name').oninput = e => { st.design.name = e.target.value; persist(); };
  const load = d => { st.design = d; buildInputs(); update(); };
  let shape = null;
  // ------------------------------------------------------------------ 元に戻す・やり直す
  // 設計の控えを積む。点のドラッグは離すまでを1回分、入力欄の打ち込みなど短い間隔の変更も1回分にまとめる
  const past = [], future = []; let lastD = null, lastT = 0, dragging = false, dragStep = false;
  function histButtons() { $('undo').disabled = !past.length; $('redo').disabled = !future.length; }
  function histReset() { past.length = future.length = 0; lastD = null; lastT = 0; histButtons(); }
  function remember() {
    const j = JSON.stringify(st.design), now = Date.now(), ended = dragStep && !dragging;
    if (j !== lastD) {
      if (lastD !== null && !dragStep && (dragging || now - lastT > 700)) { past.push(lastD); if (past.length > 100) past.shift(); }
      if (dragging) dragStep = true;
      future.length = 0; lastD = j; lastT = now; histButtons();
    }
    if (ended) { dragStep = false; lastT = 0; } // 次の変更は、すぐ続けても別の1回分にする
  }
  function travel(from, to) {
    if (dragging) return; clearTimeout(timer); remember(); // 反映待ちの変更も1回分として残す
    if (!from.length) return; to.push(lastD); lastD = from.pop(); lastT = 0;
    const id = document.activeElement && document.activeElement.id; load(JSON.parse(lastD)); histButtons(); if (id && $(id)) $(id).focus({ preventScroll: true });
  }
  $('undo').onclick = () => travel(past, future); $('redo').onclick = () => travel(future, past);
  addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return; const k = e.key.toLowerCase(), redo = k === 'y' || (k === 'z' && e.shiftKey); if (!redo && k !== 'z') return;
    const t = e.target, typing = t.matches && t.matches('textarea, input[type=text], input[type=number]'), design = typing && t.type === 'number' && t.closest('#inputs, #ptable, #pfields');
    if (typing && !design) return; e.preventDefault(); // 名前やメモなどの文字入力では、ブラウザーの「元に戻す」に任せる
    if (design && t.classList.contains('bad')) return buildInputs(); // 打ちかけの使えない値は、元の値に戻すだけ
    redo ? travel(future, past) : travel(past, future);
  });

  // ------------------------------------------------------------------ 計算と表示
  const v3 = View3D($('v3d'), { labels: true }), v3s = View3D($('v3s')), att = View3D($('att'), { az: 0, el: 0.12 });
  const kv = rows => `<table class="data"><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  const END = { ground: '着地', ceiling: '天井に接触', timeout: '30秒で打ち切り', diverged: '計算が発散' };
  function update() {
    persist(); remember();
    try { cur = E.summary(st.design, 'std'); cur.sim = E.simulate(cur.veh); $('error').textContent = storeOK ? '' : 'ブラウザに自動保存できません。「ファイルに保存」を使ってください。'; }
    catch (err) { $('error').textContent = err.message; cur = null; $('kpis').style.opacity = 0.4; engineNote(); return; }
    $('kpis').style.opacity = 1;
    const t = cur.trim, s = cur.sim, K = (l, v, u, m) => `<div class="kpi ${m || ''}"><span>${l}</span><b>${v}<small> ${u}</small></b></div>`;
    $('kpis').innerHTML = K('飛距離（投下方向）', num(s.distance, 1), 'm', 'main') + K('滞空時間', num(s.time, 2), 's') + K('最高高度', num(s.hMax, 1), 'm') + K('滑空比', t ? num(t.LD, 1) : '—', '') + K('滑空速度', t ? num(t.V, 1) : '—', 'm/s') + K('最大2点間', num(cur.ext.dist, 1), 'mm') + K('質量', num(cur.mass, 2), 'g') + K('重心', num(cur.cg, 1), 'mm') + K('安定余裕', num(cur.np.sm, 0), '%');
    engineNote(); render();
  }
  const draws = {};
  function render() { if (cur && draws[tab]) draws[tab](); }

  draws.design = () => {
    const g = cur.veh.mass.cg, xn = -cur.np.xnp / 1000; v3.model(cur.veh, [{ p: g, t: `重心 ${num(cur.cg, 1)} mm` }, { p: [xn, 0, g[2]], t: `空力中心 ${num(cur.np.xnp, 1)} mm` }], { a: cur.ext.a.p, b: cur.ext.b.p, t: `最大 ${num(cur.ext.dist, 1)} mm` });
    $('advice').innerHTML = S.advice(st.design, st.rules, cur).map(([k, m]) => `<li class="${k}">${esc(m)}</li>`).join('');
    const what = k => { const p = st.design.parts.find(q => q.enabled && q.name === k); return p ? E.MATERIALS[p.material].label : k === 'クリップ' ? Object.entries(E.CLIPS).filter(([c]) => st.design.clips[c]).map(([c, o]) => `${o.label}${st.design.clips[c]}`).join('・') : ''; };
    const b = cur.veh.mass.breakdown, tot = Object.values(b).reduce((x, y) => x + y, 0); $('massTable').innerHTML = kv([...Object.entries(b).map(([k, v]) => [k, what(k), num(v, 2) + ' g', num(v / tot * 100, 0) + ' %']), ['合計（計算値）', '', num(tot, 2) + ' g', '']]);
    const r = cur.veh.ref, I = cur.veh.mass.I, vol = (i, main) => cur.veh.strips.reduce((s, q) => s + (main(q) ? q.area * Math.abs(q.s[i]) * (-q.qc[0] * 1000 - cur.cg) : 0), 0), VH = vol(1, q => q.p.role === 'tail') / (r.S * r.c * 1e3), VV = vol(2, q => q.p.role !== 'wing') / (r.S * r.b * 1e3);
    $('geoTable').innerHTML = kv([['最も離れた2点間', `${num(cur.ext.dist, 1)} mm（${cur.ext.a.n} – ${cur.ext.b.n}）`], ['全長 × スパン', `${num(cur.ext.length, 1)} × ${num(cur.ext.span, 1)} mm`], ['主翼面積', num(r.S * 1e4, 1) + ' cm²'], ['アスペクト比', num(r.AR, 2)], ['平均空力翼弦', num(r.c * 1000, 1) + ' mm'], ['翼面荷重', num(cur.loading, 2) + ' g/dm²'], ['水平／垂直尾翼容積比', `${num(VH, 2)} ／ ${num(VV, 3)}`], ['レイノルズ数（滑空時）', cur.trim ? Math.round(cur.veh.air.rho * cur.trim.V * r.c / cur.veh.air.mu).toLocaleString() : '—'], ['慣性モーメント Ixx / Iyy / Izz', [0, 4, 8].map(i => num(I[i] * 1e9, 0)).join(' / ') + ' g·mm²'], ['付加質量（上下方向）', num(cur.veh.added * 1000, 2) + ' g']]);
  };
  draws.aero = () => {
    const P = E.polar(cur.veh, -5, 14, 0.5), t = cur.trim, ref = t ? [{ x: t.alpha, label: `釣り合い ${num(t.alpha, 1)}°` }] : [], s = (n, k, c) => ({ name: n, color: c, pts: P.map(p => [p.alpha, p[k]]) });
    Charts.line($('c-ld'), { title: '滑空比 L/D', sub: '各迎角で定常滑空したときの値', x: '迎角 [°]', y: 'L/D', series: [s('L/D', 'LD')], refs: ref, zeroY: true });
    Charts.line($('c-cm'), { title: '縦揺れモーメント係数', sub: '右下がりで 0 を横切る点が安定な釣り合い', x: '迎角 [°]', y: 'Cm（重心まわり）', yd: 3, series: [s('Cm', 'Cm')], refs: ref, zeroY: true });
    Charts.line($('c-cl'), { title: '揚力係数', x: '迎角 [°]', y: 'CL', yd: 3, series: [s('CL', 'CL')], refs: ref, zeroY: true });
    Charts.line($('c-cd'), { title: '抗力係数の内訳', x: '迎角 [°]', y: 'CD', yd: 4, series: [s('合計', 'CD'), s('粘性・失速', 'CDv'), s('誘導抗力', 'CDi')], refs: ref, zeroY: true });
    const a = (t ? t.alpha : 3) * E.D2R, V = t ? t.V : 6, inf = { strips: [] }; E.aero(cur.veh, [V * Math.cos(a), 0, V * Math.sin(a)], [0, 0, 0], null, [0, 0, 0, 0, 0, 0], inf);
    const w = inf.strips.filter(q => q.main).sort((p, q) => p.y - q.y); Charts.line($('c-span'), { title: '翼幅方向の局所揚力係数', sub: '最大値に近い場所から失速が始まる', x: '翼幅位置 [mm]', y: '局所 cl', xd: 0, yd: 3, series: [{ name: 'cl', pts: w.map(q => [q.y * 1000, q.cl]) }], zeroY: true });
    if (!t) { for (const i of ['modes', 'derivs', 'struct']) $(i).innerHTML = '<p class="empty">釣り合い点がないため計算できません</p>'; return; }
    const m = E.modes(cur.veh, t), row = r => [r.name, r.stable ? '安定' : '不安定', r.period ? num(r.period, 2) + ' s' : '—', r.im ? num(r.zeta, 2) : '—', num(r.t2, 2) + ' s'];
    $('modes').innerHTML = Charts.tableHTML(['運動モード', '判定', '周期', '減衰比', '振幅の半減／倍増'], [...m.lon, ...m.lat].map(row)) + (t.stall > 0.2 ? '<p class="err">釣り合い点が失速域にあるため、この表と微係数は参考になりません。</p>' : '');
    const D = E.derivatives(cur.veh, t); $('derivs').innerHTML = kv([['CLα', num(D.CLa, 3), 'Cmα', num(D.Cma, 3), 'Cmq', num(D.Cmq, 2)], ['CYβ', num(D.CYb, 3), 'Clβ', num(D.Clb, 4), 'Cnβ', num(D.Cnb, 4)], ['Clp', num(D.Clp, 3), 'Cnp', num(D.Cnp, 4), '', ''], ['Clr', num(D.Clr, 3), 'Cnr', num(D.Cnr, 4), '', '']]);
    const q = E.structure(cur.veh, t, Math.max(1, cur.sim.nMax)); $('struct').innerHTML = kv([['飛行中の最大荷重倍数', num(q.n, 1) + ' G'], ['翼根の曲げモーメント', num(q.rootMoment * 1000, 2) + ' mN·m'], ['最大曲げ応力 ／ 強さの目安', `${num(q.stress, 1)} ／ ${num(q.allow, 1)} MPa`], ['強度余裕', num(q.safety, 1) + ' 倍'], ['翼端たわみの目安', num(q.deflection, 1) + ' mm']]);
  };
  draws.shape = () => { const g = cur.veh.mass.cg; v3s.model(cur.veh, [{ p: g, t: '' }], { a: cur.ext.a.p, b: cur.ext.b.p, t: `最大 ${num(cur.ext.dist, 1)} mm` }); };
  let side = null, playing = null;
  draws.flight = () => {
    const T = cur.sim.track, ov = st.saved.filter(s => s.show).slice(0, 2).map((s, i) => { try { return { name: s.design.name || `案${i + 1}`, color: i + 1, T: E.simulate(E.buildVehicle(s.design, 'std')).track }; } catch { return null; } }).filter(Boolean);
    const heat = $('trSpeed').checked ? { lo: Math.min(...T.map(p => p.V)), hi: Math.max(...T.map(p => p.V)), label: '速度 [m/s]' } : null;
    const S = (fx, fy) => [{ name: '現在の案', color: 0, vals: T.map(p => p.V), pts: T.map(p => [fx(p), fy(p), `t = ${num(p.t, 2)} s、V = ${num(p.V, 1)} m/s`]) }, ...ov.map(o => ({ name: o.name, color: o.color, pts: o.T.map(p => [fx(p), fy(p), `t = ${num(p.t, 2)} s`]) }))], L = T[T.length - 1];
    side = Charts.line($('c-side'), { title: '横から見た軌跡', sub: `縦横同縮尺。${END[cur.sim.end]}`, x: '前方距離 [m]', y: '高さ [m]', heat, series: S(p => p.x, p => p.h), equal: true, near: true, zeroY: true, marks: [{ x: L.x, y: L.h, label: `${num(L.x, 2)} m` }] });
    Charts.line($('c-top'), { title: '上から見た軌跡', sub: `横ずれ ${num(cur.sim.lateral, 2)} m（右が正）`, x: '前方距離 [m]', y: '右方向 [m]', heat, series: S(p => p.x, p => p.y), equal: true, near: true, maxH: 260 });
    Charts.line($('c-v'), { title: '対気速度', x: '時刻 [s]', y: '速度 [m/s]', series: S(p => p.t, p => p.V), zeroY: true, refs: cur.trim ? [{ y: cur.trim.V, label: `滑空速度 ${num(cur.trim.V, 1)}` }] : [] });
    Charts.line($('c-al'), { title: '迎角', x: '時刻 [s]', y: '迎角 [°]', series: S(p => p.t, p => p.alpha) });
    Charts.line($('c-ang'), { title: '姿勢角（現在の案）', x: '時刻 [s]', y: '角度 [°]', series: [{ name: 'ピッチ', color: 0, pts: T.map(p => [p.t, p.theta]) }, { name: 'ロール', color: 1, pts: T.map(p => [p.t, p.phi]) }] });
    Charts.line($('c-n'), { title: '荷重倍数', x: '時刻 [s]', y: '荷重 [G]', series: S(p => p.t, p => p.n), zeroY: true });
    Charts.line($('c-st'), { title: '主翼の失速した割合', sub: E.ENGINES[st.design.engine] + 'エンジンの計算。面積の割合', x: '時刻 [s]', y: '失速 [%]', series: S(p => p.t, p => 100 * p.stall), zeroY: true });
    { const T0 = [T, ...ov.map(o => o.T)].flat(), size = Math.max(1, ...T0.map(p => p.x), ...T0.map(p => p.h)); K3 = Math.max(1, Math.round(size * 0.1 / 0.2)); // 機体が場面の約 10% の大きさに見える拡大率
      tr3.set(cur.veh, [{ T, color: 0, name: '現在の案' }, ...ov.map(o => ({ T: o.T, color: o.color, name: o.name }))], K3, heat); $('tr3Ramp').innerHTML = heat ? Charts.rampKey(heat.lo, heat.hi, heat.label) : ''; $('tr3Note').textContent = `ドラッグで回転、ホイールで拡大します。機体は見やすいように ${K3} 倍の大きさで描いています。点線は地面への影、縦の線は 0.5 秒ごとの位置です。`; showTr(); }
    $('scrub').max = T.length - 1; $('scrub').value = Math.min(+$('scrub').value, T.length - 1); att.model(cur.veh, []); scrub(); wt.show();
  };
  const tr3 = Track3D($('tr3d')); let trMode = '2d', K3 = 1;
  const showTr = () => { $('c-side').hidden = $('c-top').hidden = trMode === '3d'; $('tr3Card').hidden = trMode !== '3d'; for (const b of $('trMode').children) b.setAttribute('aria-pressed', b.dataset.tr === trMode); if (trMode === '3d') tr3.draw(); };
  $('trMode').onclick = e => { const b = e.target.closest('[data-tr]'); if (!b) return; trMode = b.dataset.tr; showTr(); if (trMode === '2d' && cur) { side = $('c-side')._redraw ? $('c-side')._redraw() : side; if ($('c-top')._redraw) $('c-top')._redraw(); scrub(); } };
  $('trSpeed').onchange = () => { if (cur) draws.flight(); };
  $('tr3Views').onclick = e => { const v = e.target.closest('[data-v]'); if (!v) return; const [a, b] = { iso: [-2.2, 0.45], side: [0, 0], top: [0, 1.57], back: [-1.5708, 0.2] }[v.dataset.v]; tr3.view(a, b); };
  const wt = Tunnel({ E, num, cur: () => cur, state: () => cur && cur.sim.track[+$('scrub').value], shown: () => tab === 'flight' }); $('toWt').onclick = () => $('wtCard').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  function scrub() {
    const p = cur.sim.track[+$('scrub').value]; if (!p) return; $('now').textContent = `${num(p.t, 2)} s`; att.attitude(p.R); if (side) side.mark(p.x, p.h); tr3.mark(+$('scrub').value);
    $('nowTable').innerHTML = kv([['位置', `前 ${num(p.x, 2)} m ／ 右 ${num(p.y, 2)} m ／ 高さ ${num(p.h, 2)} m`], ['速度 ／ 迎角 ／ 横滑り', `${num(p.V, 1)} m/s ／ ${num(p.alpha, 1)}° ／ ${num(p.beta, 1)}°`], ['ピッチ ／ ロール ／ 方位', `${num(p.theta, 0)}° ／ ${num(p.phi, 0)}° ／ ${num(p.psi, 0)}°`], ['主翼の失速した割合', `${num(100 * p.stall, 0)}%`]]);
  }
  $('scrub').oninput = () => { stopPlay(); if (cur) scrub(); };
  const stopPlay = () => { cancelAnimationFrame(playing); playing = null; $('play').textContent = '再生'; };
  $('play').onclick = () => {
    if (playing) return stopPlay(); if (!cur) return; const T = cur.sim.track; let i0 = +$('scrub').value; if (i0 >= T.length - 1) i0 = 0; const t0 = performance.now() - T[i0].t * 1000; $('play').textContent = '停止';
    const f = () => { const n = cur ? cur.sim.track : []; if (tab !== 'flight' || !n.length) return stopPlay(); const t = (performance.now() - t0) / 1000; let i = n.findIndex(p => p.t >= t); if (i < 0) i = n.length - 1; $('scrub').value = i; scrub(); if (i === n.length - 1) return stopPlay(); playing = requestAnimationFrame(f); }; playing = requestAnimationFrame(f);
  };
  $('csv').onclick = () => { if (cur) download(fileName() + '_軌跡.csv', '\ufefft[s],x[m],y[m],h[m],V[m/s],alpha[deg],beta[deg],pitch[deg],roll[deg],yaw[deg],n[G]\n' + cur.sim.track.map(p => [p.t, p.x, p.y, p.h, p.V, p.alpha, p.beta, p.theta, p.phi, p.psi, p.n].map(v => v.toFixed(4)).join()).join('\n'), 'text/csv'); };

  // ------------------------------------------------------------------ 投下角度と飛距離（高さは設計入力の値）
  let mapKey = '', mapT = 0;
  draws.map = () => {
    const key = JSON.stringify({ ...st.design, name: '' }); if (key === mapKey) { if ($('c-map')._redraw) $('c-map')._redraw(); return; }
    mapKey = key; clearTimeout(mapT); mapT = setTimeout(() => runMap(key), 150);
  };
  const setElev = a => { st.design.launch.elev = a; buildInputs(); update(); };
  async function runMap(key) {
    const say = m => { $('mapStat').textContent = m; }, d = E.clone(st.design), now = d.launch.elev, h = num(d.launch.height, 2); say('計算中…');
    const A = [...new Set([...Array.from({ length: 46 }, (_, i) => -90 + 2 * i), now])].sort((a, b) => a - b), o = await pool.map('sim', A.map(a => ({ design: d, quality: 'std', set: { 'launch.elev': a } })));
    if (key !== mapKey) return; // 計算中に設計が変わった
    const ok = A.map((a, i) => [a, o[i].distance, o[i].time]).filter(p => Number.isFinite(p[1])); if (!ok.length) { $('mapBest').innerHTML = ''; $('c-map').innerHTML = ''; return say(o[0].error || '計算できませんでした'); } say('');
    const best = ok.reduce((p, q) => (q[1] > p[1] ? q : p)), cur1 = ok.find(p => p[0] === now), i0 = ok.indexOf(best), good = p => p[1] >= best[1] * 0.95; let a = i0, b = i0; while (a > 0 && good(ok[a - 1])) a--; while (b + 1 < ok.length && good(ok[b + 1])) b++;
    const same = cur1 && cur1[1] >= best[1] * 0.98, lo = ok[a][0], hi = ok[b][0], D = p => `<b>${num(p[0], 0)}°</b>（${num(p[1], 2)} m）`; // 差が 2% 以内なら、角度の変更を勧めない
    const head = same ? `高さ <b>${h} m</b> では、今の ${D(cur1)}でほぼ最大です。${best[0] === now ? '' : `計算上の最大は ${D(best)}ですが、差はわずかです。`}` : `高さ <b>${h} m</b> では、${D(best)}で最も飛びます。今の角度は ${cur1 ? D(cur1) + 'です。' : num(now, 0) + '°で、計算できません。'}`;
    const edge = now >= lo && now <= hi && ((lo > -90 && now - lo < 5) || (hi < 0 && hi - now < 5));
    $('mapBest').innerHTML = `<div class="row" style="margin:0"><span>${head}</span>${same ? '' : `<button class="primary" id="mapApply">${num(best[0], 0)}° にする</button>`}</div>`
      + (best[1] > 0 ? `<p class="note" style="margin:6px 0 0">${num(lo, 0)}°～${num(hi, 0)}° なら、最大の 95% 以上飛びます。${hi - lo < 10 ? '範囲が狭いので、離す角度の誤差に注意してください。' : edge ? '今の角度はこの範囲の端に近いので、少しずれると飛距離が落ちることがあります。' : ''}</p>` : '');
    if ($('mapApply')) $('mapApply').onclick = () => setElev(best[0]);
    Charts.line($('c-map'), { title: '投下角度と飛距離', sub: `高さ ${h} m で固定。グラフを押すと、その角度を設計に反映します`, x: '投下角度 [°]（−90=真下、0=水平）', y: '飛距離 [m]', xd: 0, yd: 2, zeroY: true, series: [{ name: '飛距離', pts: ok }], refs: [{ x: now, low: true, label: `今の角度 ${num(now, 0)}°` }], marks: same ? [] : [{ x: best[0], y: best[1], label: `最大 ${num(best[1], 1)} m` }], onpick: x => { if (x !== st.design.launch.elev) setElev(x); } });
  }

  // ------------------------------------------------------------------ 最適化
  let optVars = []; const optSel = {}; // 形を変えても、選んだ変数と範囲を覚えておく
  // 変数を、設計の作業に合わせて5つにまとめて選ぶ。細かい選択と範囲は「詳細設定」に置く
  const VGROUPS = [['elev', '投下角度', /^launch\.elev$/], ['clip', 'クリップの本数と位置', /^clips\./], ['pos', '翼の前後位置', /:x$/], ['size', '翼と胴体の大きさ', /^bodyLength$|:(span|chord|sweep)$/], ['angle', '翼の角度・反り・舵', /:(incidence|camber|roll|twist|line\d+)$/]], isPt = v => /:\w+\.[xy]$/.test(v.id);
  const inGroup = k => { const re = VGROUPS.find(g => g[0] === k)[2]; return optVars.filter(v => !isPt(v) && re.test(v.id)); };
  function pickVar(v, on) { v.on = on; (optSel[v.id] ||= {}).on = on; const el = document.querySelector(`[data-v="${v.id}"]`); if (el) el.checked = on; }
  function showGroups() {
    for (const [k] of VGROUPS) { const V = inGroup(k), on = V.filter(v => v.on); $('vg-' + k).checked = on.length > 0; $('vg-' + k + '-t').textContent = on.length ? on.map(v => v.label).join('、') : '動かさない'; }
    const n = optVars.filter(v => v.on).length, p = optVars.filter(v => v.on && isPt(v)).length; $('varN').textContent = `合計 ${n} 項目を動かします${p ? `（詳細設定で選んだ点の座標 ${p} 項目を含む）` : ''}。`;
  }
  $('vars').oninput = e => {
    const { v, lo, hi, vg } = e.target.dataset;
    if (vg) { const V = inGroup(vg), std = V.filter(q => q.def), use = std.length ? std : V; for (const q of V) pickVar(q, e.target.checked && use.includes(q)); } // 入れたときは標準の項目だけ選ぶ
    else if (v) pickVar(optVars.find(q => q.id === v), e.target.checked);
    else { const o = optSel[lo || hi] ||= {}; o[lo ? 'lo' : 'hi'] = e.target.value; return; }
    showGroups();
  };
  function buildVars() {
    const open = [...document.querySelectorAll('#vars details')].map(d => d.open);
    optVars = E.vars(st.design).map(v => ({ ...v, def: v.on, ...optSel[v.id] })); const row = v => `<tr><td><label><input type="checkbox" data-v="${v.id}" ${v.on ? 'checked' : ''}>${esc(v.label)}</label></td><td><input type="number" data-lo="${v.id}" value="${v.lo}" aria-label="${esc(v.label)} 下限"></td><td><input type="number" data-hi="${v.id}" value="${v.hi}" aria-label="${esc(v.label)} 上限"></td><td>${v.unit}</td></tr>`;
    const tb = V => `<table class="data"><thead><tr><th>変数</th><th>下限</th><th>上限</th><th></th></tr></thead><tbody>${V}</tbody></table>`, head = l => `<tr><th colspan="4" class="vgh">${l}</th></tr>`, G = VGROUPS.filter(([k]) => inGroup(k).length);
    $('vars').innerHTML = VGROUPS.map(([k, l]) => `<label class="vg" ${inGroup(k).length ? '' : 'hidden'}><input type="checkbox" id="vg-${k}" data-vg="${k}"><span><b>${l}</b><small id="vg-${k}-t"></small></span></label>`).join('') + '<p class="note" id="varN" role="status"></p>'
      + `<details ${open[0] ? 'open' : ''}><summary>詳細設定（項目ごとの選択と範囲）</summary><div class="table-wrap" style="max-height:420px">${tb(G.map(([k, l]) => head(l) + inGroup(k).map(row).join('')).join(''))}<details ${open[1] ? 'open' : ''}><summary>点を1つずつ動かす</summary>${tb(optVars.filter(isPt).map(row).join(''))}</details></div></details>`;
    showGroups();
  }
  draws.opt = () => { if (!$('optRun').disabled) buildVars(); };
  function buildOpt() {
    buildVars();
    const f = (id, l, v, u, s) => `<div class="f"><label for="${id}">${l}</label><input type="number" id="${id}" value="${v}" step="${s}"><span>${u}</span></div>`, R = st.rules;
    $('cons').innerHTML = f('o-dist', '最も離れた2点間の上限', R.dist, 'mm', 1) + f('o-mass', '質量の下限（なければ0）', R.massMin, 'g', 0.1) + f('o-sm0', '安定余裕の下限', R.smMin, '%', 1) + f('o-sm1', '安定余裕の上限', R.smMax, '%', 1) +
      `<div class="f"><label for="o-metric">飛距離の測り方</label><select id="o-metric"><option value="distance">投下方向の距離</option><option value="straight">着地点までの直線距離</option></select></div><div class="f"><label for="o-mode">目的</label><select id="o-mode"><option value="0">公称条件で最大</option><option value="10" selected>ばらつき考慮（推奨）</option></select></div>` + f('o-gen', '最大世代数', 60, '', 10);
  }
  let optStop = false;
  $('optStop').onclick = () => { optStop = true; };
  $('optRun').onclick = async () => {
    const vs = optVars.filter(v => document.querySelector(`[data-v="${v.id}"]`).checked).map(v => ({ ...v, lo: document.querySelector(`[data-lo="${v.id}"]`).valueAsNumber, hi: document.querySelector(`[data-hi="${v.id}"]`).valueAsNumber }));
    const say = m => { $('optStat').textContent = m; }, con = { dist: $('o-dist').valueAsNumber, massMin: $('o-mass').valueAsNumber, smMin: $('o-sm0').valueAsNumber, smMax: $('o-sm1').valueAsNumber }, gens = $('o-gen').valueAsNumber;
    if (vs.length < 2) return say('動かす項目を2つ以上選んでください。角度だけを比べるなら「投下条件」タブを使えます。'); if (vs.some(v => !(v.hi > v.lo))) return say('変数の上限は下限より大きくしてください。'); if (!Object.values(con).every(isFinite) || !(con.smMax > con.smMin) || !(gens >= 1)) return say('制約の値を確認してください。');
    const metric = $('o-metric').value, robust = +$('o-mode').value, before = st.design;
    optStop = false; $('optRun').disabled = true; $('optStop').disabled = false; $('optBar').value = 0;
    try {
      const o = await S.optimize({ design: before, vars: vs, con, metric, robust, sigmas: st.sigmas, gens, pool, stopped: () => optStop, progress: (f, m, hist) => {
        $('optBar').value = f; say(m); if (hist.length) Charts.line($('c-opt'), { title: '評価値の推移', sub: robust ? '平均 − 標準偏差 − 制約違反の罰則' : '飛距離 − 制約違反の罰則', x: '世代', xd: 0, y: '評価値 [m]', series: [{ name: '最良', pts: hist.slice() }] });
      } }), ms = c => `${num(c.mean, 1)} ± ${num(c.sd, 1)}`;
      say(`${o.gen} 世代、${o.n} 案を ${num(o.seconds, 0)} 秒で評価しました。`);
      if (!o.improved) { $('optRes').innerHTML = '<p>現在の案より良い案は見つかりませんでした。</p>'; return; }
      $('optRes').innerHTML = Charts.tableHTML(['項目', '変更前', '最適化後'], [...o.vars.map(v => [`${v.label} [${v.unit}]`, num(v.before), num(v.after)]), ['公称条件の飛距離 [m]', num(o.nominal[0], 1), num(o.nominal[1], 1)], ['ばらつき込みの平均 ± 標準偏差 [m]（200回の検証）', ms(o.check[0]), ms(o.check[1])], ['安定余裕 [%]', num(o.r0.sm, 0), num(o.r.sm, 0)], ['質量 [g]', num(o.r0.mass, 2), num(o.r.mass, 2)]]) +
        (o.estimated ? `<p class="note">質量と重心は、実測値に、変更で増減したぶんの計算値を加えた推定です（重心 ${num(o.design.measured.cg, 1)} mm）。反映後もこの値を使います。作ったら測り直して入れてください。</p>` : '') +
        `${o.feasible ? '' : '<p class="err">すべての制約を満たす案は見つかりませんでした。変数の範囲を広げるか制約を緩めてください。</p>'}<div class="row"><button class="primary" id="optApply">この案を設計に反映</button><button id="optApplyVer">反映して版を保存</button></div>`;
      $('optApply').onclick = () => { load(E.clone(o.design)); say('設計に反映しました。'); };
      $('optApplyVer').onclick = () => { $('optApply').onclick(); if (!$('verNote').value) $('verNote').value = '最適化'; saveVersion(); };
    } catch (e) { say('エラー: ' + e.message); } finally { $('optRun').disabled = false; $('optStop').disabled = true; }
  };

  // ------------------------------------------------------------------ 全形状の探索
  const X = createExplorer(E), AKEY = 'glider-sim-explore', v3a = View3D($('v3a')); let all = null, allSel = null, allPick = false, allHold = false, allStop = false, allBusy = false, allSaved = 0, allSeen = null;
  try { const q = JSON.parse(localStorage.getItem(AKEY)); if (X.valid(q)) all = X.upgrade(q); } catch { /* 読めない記録は使わない */ }
  const matL = ([m, t]) => `${E.MATERIALS[m].label} ${t} mm`;
  $('allSet').innerHTML = `<div class="f"><label for="all-mode">評価の仕方</label><select id="all-mode"><option value="0">公称条件の飛距離</option><option value="10" selected>ばらつき考慮（推奨）</option></select></div><p class="note">使う素材と板厚（胴体は幅・高さ 3～6 mm のバルサ角材）</p><div class="mats">${X.STOCK.map((s, i) => `<label><input type="checkbox" data-am="${i}" checked> ${matL(s)}</label>`).join('')}</div>`;
  const allPicks = () => Object.fromEntries(X.GROUPS.map(([k]) => [k, [...document.querySelectorAll(`[data-ag="${k}"]:checked`)].map(c => c.value)]));
  $('allSel').innerHTML = X.GROUPS.map(([k, l, L]) => `<div role="group" aria-label="${l}"><b>${l}</b>${L.map(o => `<label><input type="checkbox" data-ag="${k}" value="${o[0]}" ${!all || all.sel[k].includes(o[0]) ? 'checked' : ''}> ${o[1]}</label>`).join('')}<button class="mini" data-aall="${k}">すべて選ぶ ／ 外す</button></div>`).join('');
  { const q = all ? all.prune : X.PRUNE, f = (id, l, v, u, lo, hi) => `<div class="f"><label for="ap-${id}">${l}</label><input type="number" id="ap-${id}" value="${v}" min="${lo}" max="${hi}" step="1"><span>${u}</span></div>`;
    $('allPrune').innerHTML = `<div class="f check"><input type="checkbox" id="ap-on" ${q.on ? 'checked' : ''}><label for="ap-on">成績の悪い種類を自動で除外する</label></div>${f('every', '除外する間隔', q.every, '周', 1, 1000)}${f('drop', '1回に除外する割合（残りの種類に対して）', q.drop, '%', 1, 90)}${f('keep', '最後まで残す数', q.keep, '種類', 1, X.CATS.length)}<p class="note">その種類の最良の値に、近い種類（主翼・平面形・尾翼のどれか1つだけが違うもの）の成績を足して決めます。8周以上たってから除外すると、有望な種類を捨てにくくなります。</p><div class="row"><button id="allCut">いま1回除外する</button><button id="allBack">除外をすべて戻す</button></div>`; }
  const allRule = () => { const v = k => $('ap-' + k).valueAsNumber, q = { on: $('ap-on').checked, every: Math.round(v('every')), drop: v('drop'), keep: Math.round(v('keep')) }; return q.every >= 1 && q.drop >= 1 && q.drop <= 90 && q.keep >= 1 ? q : null; };
  $('allSel').onchange = () => { if (all) { all.sel = allPicks(); allSave(); } draws.all(); };
  $('allSel').onclick = e => { const k = e.target.dataset.aall; if (!k) return; const L = [...document.querySelectorAll(`[data-ag="${k}"]`)], on = L.some(c => !c.checked); L.forEach(c => { c.checked = on; }); $('allSel').onchange(); };
  $('allPrune').onchange = () => { const q = allRule(); if (!q) return allState('除外の設定は、間隔 1 周以上、割合 1～90 %、残す数 1 以上にしてください。'); if (all) { all.prune = q; allSave(); } allState(); };
  if (all) { $('all-mode').value = String(all.ctx.robust); document.querySelectorAll('[data-am]').forEach(c => { c.checked = all.ctx.mats.some(m => String(m) === String(X.STOCK[c.dataset.am])); }); }
  const allCtx = () => X.context(st, [...document.querySelectorAll('[data-am]:checked')].map(c => +c.dataset.am), +$('all-mode').value);
  const allSave = () => { try { localStorage.setItem(AKEY, JSON.stringify(all)); allSaved = Date.now(); return true; } catch { return false; } };
  const allKey = c => JSON.stringify([c.con, c.sigmas, c.mats, c.robust, { ...c.base, name: '', clips: { ...c.base.clips, small: 0, large: 0, jumbo: 0, x: 0, z: 0 }, launch: { ...c.base.launch, elev: 0 }, measured: 0, ballast: 0 }]); // 結果を左右する条件だけを比べる
  const dur = s => (s < 90 ? `${Math.round(s)} 秒` : s < 5400 ? `${Math.round(s / 60)} 分` : `${num(s / 3600, 1)} 時間`);
  function allState(m) {
    $('allRun').disabled = allBusy; $('allStop').disabled = !allBusy; $('allReset').disabled = allBusy || !all; $('allRun').textContent = all ? '続きから探索' : '探索を開始'; document.querySelectorAll('[data-am], #all-mode').forEach(x => { x.disabled = allBusy || !!all; }); document.querySelectorAll('[data-ag], [data-aall], #allPrune input').forEach(x => { x.disabled = allBusy; });
    const live = all ? X.active(all).length : X.CATS.filter((_, c) => X.chosen(c, allPicks())).length, off = all ? all.cells.filter((q, c) => q.off && X.chosen(c, all.sel)).length : 0; $('allCount').textContent = `${live} 種類を試します${off ? `（ほかに ${off} 種類を除外中）` : ''}。止めている間は、いつでも変えられます。`; $('allCut').disabled = allBusy || !all || !all.n; $('allBack').disabled = allBusy || !all || !all.cells.some(q => q.off); $('allOff').disabled = allBusy || !all || allSel === null; $('allOff').textContent = all && allSel !== null && all.cells[allSel].off ? 'この種類を戻す' : 'この種類を除外';
    if (m) { $('allStat').textContent = m; return; }
    $('allStat').textContent = !all ? '評価の仕方と素材は、始めたあとは「最初からやり直す」まで変えられません。' : `${all.n.toLocaleString()} 機を評価（制約を満たした機体 ${all.ok.toLocaleString()}）。${all.round} 周が完了${allBusy ? `、${all.round + 1} 周目 ${all.tot ? Math.round((1 - all.todo.length / all.tot) * 100) : 0}%` : ''}。計算時間 ${dur(all.sec)}${allBusy ? '。計算中…' : ''}`;
    $('allCtx').textContent = all && allKey(all.ctx) !== allKey(allCtx()) ? 'いまの設計の条件（計算方法、投下高さ、規定、誤差など）が、この探索を始めたときと違います。続きは始めたときの条件で計算します。いまの条件で探すには「最初からやり直す」を選んでください。' : '';
  }
  function allDraw() {
    const R = all ? X.rank(all) : [], score = r => X.value(r), hi = R.length ? Math.max(0.1, score(R[0].r)) : 1;
    if (!allPick || !all || allSel === null) { allPick = false; allSel = R.length ? R[0].c : null; } // 選んでいなければ、いつも1位を見せる
    const T = X.TAILS, G = []; T.forEach(t => { const g = G[G.length - 1]; if (g && g[0] === t.group) g[1]++; else G.push([t.group, 1]); });
    const cell = c => { const q = all && all.cells[c], r = q && q.r, ok = X.fine(r), v = ok ? Math.max(0, score(r)) / hi * 100 : 0, off = all ? q.off || !X.chosen(c, all.sel) : !X.chosen(c, allPicks()); return `<td class="${off ? 'off' : ''}"><button data-c="${c}" style="--v:${v.toFixed(0)}" class="${v > 62 ? 'hi' : ''}" aria-pressed="${c === allSel}" ${all ? '' : 'disabled'} title="${esc(X.label(c))}${q ? `（${q.n} 形${q.off ? '、除外中' : ''}）` : ''}" aria-label="${esc(X.label(c))} ${ok ? num(score(r), 1) + ' m' : 'まだなし'}${off ? ' 除外' : ''}">${ok ? num(score(r), 1) : '·'}</button></td>`; };
    const focus = document.activeElement && document.activeElement.dataset.c;
    $('allMap').innerHTML = `<table><thead><tr><th colspan="2"></th>${G.map(g => `<th colspan="${g[1]}">${g[0]}</th>`).join('')}</tr><tr><th>主翼</th><th>平面形 ＼ 垂直尾翼</th>${T.map(t => `<th>${t.sub}</th>`).join('')}</tr></thead><tbody>${X.WINGS.map((w, wi) => X.PLANS.map((p, pi) => `<tr class="${wi && !pi ? 'sep' : ''}">${pi ? '' : `<th rowspan="${X.PLANS.length}">${w[1]}</th>`}<th>${p[1]}</th>${T.map((_, ti) => cell((wi * X.PLANS.length + pi) * T.length + ti)).join('')}</tr>`).join('')).join('')}</tbody></table>`;
    if (focus !== undefined) { const b = $('allMap').querySelector(`[data-c="${focus}"]`); if (b) b.focus(); }
    $('allKey').innerHTML = `<div class="heatkey"><span>0</span><i></i><span>${num(hi, 1)} m</span></div>`;
    $('allTop').innerHTML = R.length ? `<table class="data"><thead><tr><th>形</th><th>評価値</th><th>平均 ± 標準偏差 [m]</th><th>質量 [g]</th><th></th></tr></thead><tbody>${R.slice(0, 15).map(({ c, r }) => { const k = r.chk || [r.mean, r.sd]; return `<tr aria-selected="${c === allSel}"><td>${esc(X.label(c))}</td><td>${num(score(r), 2)}</td><td>${num(k[0], 1)} ± ${num(k[1], 1)}${r.chk ? '' : '（検証前）'}</td><td>${num(r.mass, 1)}</td><td><button class="mini" data-c="${c}">見る</button></td></tr>`; }).join('')}</tbody></table><p class="note" style="margin-top:6px">上位10機は、1周ごとに、探索に使っていない誤差200通りで確かめます。「検証前」の値は良く出やすい目安です。</p>` : '<p class="empty">まだありません</p>';
    if (all && all.hist.length) { const h = all.hist, end = [all.n, h[h.length - 1][1]]; Charts.line($('c-all'), { title: '最良の評価値の推移', sub: all.ctx.robust ? '探索中の値（平均 − 標準偏差 − 罰則）' : '探索中の値（飛距離 − 罰則）', x: '評価した機体の数', xd: 0, y: '評価値 [m]', series: [{ name: '最良', pts: [...h, end] }] }); } else $('c-all').innerHTML = '';
    allShow();
  }
  const v3aShow = on => { $('v3a').style.visibility = on ? '' : 'hidden'; };
  function allShow() { // 選んだ機体の図と数値
    const q = all && allSel !== null ? all.cells[allSel].r : null; $('allLoad').disabled = $('allKeep').disabled = !q; v3aShow(!!q); if (!q) { $('allName').textContent = all && allSel !== null ? X.label(allSel) : '選んだ機体'; $('allInfo').innerHTML = `<p class="empty">${all && allSel !== null ? 'この種類では、まだ飛べる機体が見つかっていません' : '探索を始めると表示します'}</p>`; allSeen = null; return; }
    const id = allSel + ':' + q.u.join() + q.t.join() + (q.chk || ''); if (id === allSeen) return; allSeen = id; $('allName').textContent = X.label(allSel);
    try {
      const d = X.design(allSel, q, all.ctx), s = E.summary(d, 'std'), g = s.veh.mass.cg, w = E.active(d, 'wing')[0], c = d.clips; v3a.model(s.veh, [{ p: g, t: '' }], { a: s.ext.a.p, b: s.ext.b.p, t: `最大 ${num(s.ext.dist, 1)} mm` });
      $('allInfo').innerHTML = kv([['飛距離（誤差なし、ふつうの細かさ）', num(E.simulate(s.veh, { lite: true }).distance, 1) + ' m'], [q.chk ? '平均 ± 標準偏差（別の誤差200通り）' : '平均 ± 標準偏差（検証前）', (q.chk || [q.mean, q.sd]).map(v => num(v, 1)).join(' ± ') + ' m'], ['投下角度', num(d.launch.elev, 1) + '°'], ['質量 ／ 重心', `${num(s.mass, 2)} g ／ ${num(s.cg, 1)} mm`], ['安定余裕', num(s.np.sm, 0) + ' %'], ['クリップ 小・大・特大', `${c.small}・${c.large}・${c.jumbo} 本`], ['主翼の素材 ／ キャンバー', `${matL([w.material, w.thickness])} ／ ${num(w.camber, 1)} %`]]);
    } catch (e) { $('allInfo').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  draws.all = () => { allState(); allDraw(); };
  $('allMap').onclick = $('allTop').onclick = e => { const c = e.target.dataset.c; if (c !== undefined) { allSel = +c; allPick = true; draws.all(); } };
  for (const k of ['allMap', 'allTop']) $(k).addEventListener('pointerdown', () => { allHold = true; }); addEventListener('pointerup', () => setTimeout(() => { allHold = false; }, 0)); addEventListener('pointercancel', () => { allHold = false; }); // 押している間は描き直さない（クリックが抜けるため）
  $('allLoad').onclick = () => { load(X.design(allSel, all.cells[allSel].r, all.ctx)); note(`「${X.label(allSel)}」を設計に読み込みました。「元に戻す」で前の設計に戻せます`); };
  $('allKeep').onclick = () => { if (st.saved.length >= 30) { note('比較できる案は30件までです'); return; } st.saved.push({ design: S.cleanDesign(X.design(allSel, all.cells[allSel].r, all.ctx)), show: false }); persist(); note('比較に追加しました'); };
  $('allCut').onclick = () => { const q = allRule(); if (!q) return $('allPrune').onchange(); all.prune = q; const n = X.prune(all); allSave(); draws.all(); allState(n ? `${n} 種類を除外しました。残りは ${X.active(all).length} 種類です。` : `除外する種類はありません（残す数が ${q.keep} 種類）。`); };
  $('allBack').onclick = () => { all.cells.forEach((q, c) => { if (q.off) X.setOff(all, c, false); }); allSave(); draws.all(); };
  $('allOff').onclick = () => { X.setOff(all, allSel, !all.cells[allSel].off); allPick = true; allSave(); draws.all(); };
  $('allReset').onclick = () => { if (!confirm('これまでの探索の記録を消して、最初からやり直しますか？')) return; all = null; allPick = false; try { localStorage.removeItem(AKEY); } catch { /* 保存できない環境 */ } draws.all(); };
  $('allStop').onclick = () => { allStop = true; $('allStop').disabled = true; $('allStat').textContent = '計算中の分が終わったら止まります…'; };
  $('allRun').onclick = async () => {
    if (!all) { const c = allCtx(), q = allRule(); if (!c.mats.length) return allState('使う素材を1つ以上選んでください。'); if (!q) return $('allPrune').onchange(); if (!X.CATS.some((_, i) => X.chosen(i, allPicks()))) return allState('試す種類がありません。どの項目も1つ以上選んでください。'); all = X.start(c, allPicks(), q); }
    allStop = false; allBusy = true; allState(); let last = 0, err = '';
    try { await X.run(all, { pool, stopped: () => allStop, progress: () => { if (Date.now() - allSaved > 5000 && !allSave()) err = '記録を保存できません。閉じると結果が消えます。'; if (tab === 'all') { if (!allStop) allState(); if (!allHold && Date.now() - last > 1500) { last = Date.now(); allDraw(); } } } }); } catch (e) { err = 'エラー: ' + e.message; }
    allBusy = false; if (!allSave()) err = '記録を保存できません。閉じると結果が消えます。'; draws.all(); if (err) $('allCtx').textContent = err;
  };

  // ------------------------------------------------------------------ ばらつき
  const SL = { height: ['投下高さ', 'm'], elev: ['投下角度', '°'], heading: ['向ける方位', '°'], bank: ['左右の傾き', '°'], rate: ['離す瞬間の回転', '°/s'], twist: ['主翼の左右ねじれ差', '°'], tail: ['尾翼（なければ舵）の角度', '°'], mass: ['クリップ質量', '%'], cg: ['重心の位置', 'mm'], wind: ['風（各方向）', 'm/s'] };
  function buildSig() { $('sig').innerHTML = Object.entries(SL).map(([k, [l, u]]) => `<div class="f"><label for="s-${k}">${l}</label><input type="number" id="s-${k}" data-s="${k}" min="0" step="${k === 'height' || k === 'wind' ? 0.01 : 0.1}" value="${st.sigmas[k]}"><span>${u}</span></div>`).join(''); }
  $('sig').oninput = e => { const v = e.target.valueAsNumber, ok = isFinite(v) && v >= 0; e.target.classList.toggle('bad', !ok); if (ok) { st.sigmas[e.target.dataset.s] = v; persist(); } };
  $('mcRun').onclick = async () => {
    const N = Math.round($('mcN').valueAsNumber); if (!(N >= 20 && N <= 5000)) { $('mcStat').textContent = '回数は 20～5000 にしてください。'; return; }
    const d = E.clone(st.design), sg = { ...st.sigmas }; $('mcRun').disabled = true;
    const o = await pool.map('mc', Array.from({ length: N }, (_, i) => ({ design: d, sigmas: sg, seed: i + 1 })), (k, n) => { if (k % 10 === 0) $('mcStat').textContent = `${k} / ${n}`; }); $('mcRun').disabled = false; const bad = o.find(x => x.error); if (bad) { $('mcStat').textContent = bad.error; return; } $('mcStat').textContent = '';
    const v = o.map(x => x.distance), s = v.slice().sort((a, b) => a - b), m = v.reduce((a, b) => a + b, 0) / N, sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (N - 1)), q = p => s[Math.min(N - 1, Math.floor(p * N))], nom = E.simulate(E.buildVehicle(d, 'fast'), { lite: true }).distance;
    $('mcRes').innerHTML = kv([['平均 ± 標準偏差', `${num(m, 2)} ± ${num(sd, 2)} m`], ['中央値', num(q(.5), 2) + ' m'], ['下位10% ／ 上位10%', `${num(q(.1), 2)} ／ ${num(q(.9), 2)} m`], ['最短 ／ 最長', `${num(s[0], 2)} ／ ${num(s[N - 1], 2)} m`], ['誤差なしの飛距離', num(nom, 2) + ' m'], ['3回の最高記録の期待値', num(s.reduce((a, x, i) => a + x * (((i + 1) / N) ** 3 - (i / N) ** 3), 0), 2) + ' m']]);
    Charts.hist($('c-hist'), { title: '飛距離の分布', sub: `${N} 回`, x: '飛距離 [m]', values: v, refs: [{ x: m, label: `平均 ${num(m, 1)}` }] });
    Charts.line($('c-land'), { title: '着地点', sub: '縦横同縮尺、原点から上向きが右方向', x: '前方距離 [m]', y: '右方向 [m]', near: true, equal: true, series: [{ name: '着地点', dots: true, pts: o.map((x, i) => [x.distance, x.lateral, `${i + 1} 回目`]) }] });
    const P = o.map((_, i) => E.perturb(d, sg, i + 1)), G = { height: c => c.launch.height, elev: c => c.launch.elev, heading: c => c.launch.heading, bank: c => c.launch.bank, rate: c => c.launch.rate, twist: c => c.error.twistAsym, tail: c => c.error.tail, mass: c => c.error.clipScale, cg: c => c.error.cg, wind: c => c.env.wind * Math.cos(c.env.windDir * E.D2R) };
    const rows = Object.keys(G).filter(k => sg[k] > 0).map(k => { // 1次の傾きと、符号によらない影響（2次まで）の決定係数
      const x = P.map(G[k]), mx = x.reduce((a, b) => a + b, 0) / N, sx = Math.sqrt(x.reduce((a, b) => a + (b - mx) ** 2, 0) / N) || 1, z = x.map(t => (t - mx) / sx), cv = (a, b) => a.reduce((t, u, i) => t + u * b[i], 0) / N, r = cv(z, v.map(t => t - m)), z2 = z.map(t => t * t - 1), z3 = cv(z, z2), zo = z2.map((t, i) => t - z3 * z[i]), c = cv(zo, v.map(t => t - m)), vv = cv(v.map(t => t - m), v.map(t => t - m)) || 1; return { k, s: r, R: (r * r + c * c / (cv(zo, zo) || 1)) / vv };
    }).sort((a, b) => b.R - a.R);
    $('sens').innerHTML = Charts.tableHTML(['要因', '飛距離のばらつきを説明する割合', '標準偏差1つ分ふえたときの変化'], rows.map(r => [r.k === 'wind' ? '追い風成分' : SL[r.k][0], num(r.R * 100, 0) + ' %', (r.s > 0 ? '+' : '') + num(r.s, 2) + ' m'])) + '<p class="note" style="margin-top:6px">2次式への当てはめによる目安です。合計が 100% に満たない分は、要因どうしの組み合わせや急な変化によるものです。</p>';
  };

  // ------------------------------------------------------------------ 実測
  const FC = [['elev', '投下角度 [°]', 5], ['height', '高さ [m]', 0.05], ['wind', '風 [m/s]', 0.1], ['distance', '飛距離 [m]', 0.1], ['time', '滞空 [s]', 0.05]];
  function buildFlights() {
    $('flights').innerHTML = st.flights.length ? `<table class="data"><thead><tr><th>#</th>${FC.map(c => `<th>${c[1]}</th>`).join('')}<th>軌跡</th><th></th></tr></thead><tbody>${st.flights.map((f, i) => `<tr><td>${i + 1}</td>${FC.map(([k, l, s]) => `<td><input type="number" step="${s}" data-i="${i}" data-k="${k}" aria-label="${i + 1} ${l}" value="${f[k] ?? ''}"></td>`).join('')}<td>${f.track.length ? f.track.length + ' 点' : '—'}</td><td><button class="mini" data-rm="${i}" aria-label="記録${i + 1}を削除">×</button></td></tr>`).join('')}</tbody></table>` : '<p class="empty">記録がありません。「記録を追加」から入力してください。</p>';
  }
  $('flights').oninput = e => { const { i, k } = e.target.dataset; if (k) { st.flights[i][k] = isFinite(e.target.valueAsNumber) ? e.target.valueAsNumber : null; persist(); } };
  $('flights').onclick = e => { if (e.target.dataset.rm) { st.flights.splice(+e.target.dataset.rm, 1); persist(); buildFlights(); } };
  $('addFlight').onclick = () => { const L = st.design.launch, p = st.flights[st.flights.length - 1]; st.flights.push({ elev: p ? p.elev : L.elev, height: p ? p.height : L.height, wind: p ? p.wind : 0, distance: null, time: null, track: [] }); persist(); buildFlights(); };
  $('addTrack').onclick = () => {
    const say = m => { $('trackStat').textContent = m; }; if (!st.flights.length) return say('先に記録を追加してください。');
    const pts = $('trackText').value.split(/\r?\n/).map(l => l.trim().split(/[,\t ]+/).map(Number)).filter(p => p.length >= 3 && p.slice(0, 3).every(Number.isFinite)).map(p => p.slice(0, 3)).sort((a, b) => a[0] - b[0]).slice(0, 2000);
    if (pts.length < 3) return say('数値が3列そろった行が3行以上必要です。'); st.flights[st.flights.length - 1].track = pts; persist(); buildFlights(); say(`${pts.length} 点を読み込みました。`);
  };
  const DEFFIT = ['cdScale', 'dTail'];
  $('fitIds').innerHTML = Object.entries(E.FIT).map(([k, f]) => `<div class="f check"><input type="checkbox" id="fit-${k}" data-fit="${k}" ${DEFFIT.includes(k) ? 'checked' : ''}><label for="fit-${k}">${f.label}</label></div>`).join('');
  $('fitRun').onclick = async () => {
    const ids = [...document.querySelectorAll('[data-fit]:checked')].map(x => x.dataset.fit), fl = st.flights.filter(f => E.has(f.elev) && E.has(f.height) && (E.has(f.distance) || E.has(f.time) || f.track.length)), say = m => { $('fitStat').textContent = m; };
    if (!ids.length) return say('推定する係数を選んでください。'); if (!fl.length) return say('投下角度・高さと、飛距離・滞空時間・軌跡のいずれかがそろった記録が必要です。');
    $('fitRun').disabled = true; say('計算中…'); const d = E.clone(st.design); d.cal = { ...E.NOCAL }; const [r] = await pool.map('fit', [{ design: d, flights: fl, ids }]); $('fitRun').disabled = false; if (r.error) return say(r.error);
    const nd = fl.reduce((n, f) => n + E.has(f.distance) + E.has(f.time) + f.track.length, 0); say(nd < ids.length * 2 ? '測定値が少ないため、推定値は一般的な範囲に引き寄せられています。記録を増やしてください。' : '');
    $('fitRes').innerHTML = kv(ids.map(k => [E.FIT[k].label, num(r.cal[k], 3)])) + Charts.tableHTML(['#', '実測 [m]', '補正前の計算', '補正後の計算'], fl.map((f, i) => [st.flights.indexOf(f) + 1, E.has(f.distance) ? num(f.distance, 1) : '—', num(r.before[i].distance, 1), num(r.pred[i].distance, 1)])) + '<div class="row"><button class="primary" id="fitApply">補正を設計に反映</button></div>';
    $('fitApply').onclick = () => { st.design.cal = r.cal; buildInputs(); update(); say('補正係数を反映しました。'); };
  };
  $('fitReset').onclick = () => { st.design.cal = { ...E.NOCAL }; buildInputs(); update(); $('fitStat').textContent = '補正を解除しました。'; };

  // ------------------------------------------------------------------ 比較
  draws.cmp = () => {
    if (!st.saved.length) { $('cmp').innerHTML = '<p class="empty">まだ案がありません。画面上部の「この案を比較に追加」で残せます。</p>'; return; }
    const row = (d, i) => { let c; try { const s = E.summary(d, 'std'), f = E.simulate(s.veh, { lite: true }), t = s.trim; c = [num(f.distance, 1), num(f.time, 2), t ? num(t.LD, 1) : '—', t ? num(t.V, 1) : '—', num(s.mass, 2), num(s.cg, 1), num(s.np.sm, 0), num(s.ext.span, 0)]; } catch { c = ['計算不可', '', '', '', '', '', '', '']; }
      return `<tr><td>${esc(d.name || '（名前なし）')}</td><td>${E.ENGINES[d.engine]}</td>${c.map(x => `<td>${x}</td>`).join('')}<td>${i < 0 ? '編集中' : `<label><input type="checkbox" data-show="${i}" ${st.saved[i].show ? 'checked' : ''}> 軌跡を重ねる</label> <button class="mini" data-load="${i}">開く</button> <button class="mini" data-rm="${i}">削除</button>`}</td></tr>`; };
    $('cmp').innerHTML = `<table class="data"><thead><tr>${['案', 'エンジン', '飛距離 [m]', '滞空 [s]', '滑空比', '滑空速度 [m/s]', '質量 [g]', '重心 [mm]', '安定余裕 [%]', 'スパン [mm]', ''].map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${row(st.design, -1)}${st.saved.map((s, i) => row(s.design, i)).join('')}</tbody></table>`;
  };
  $('cmp').onclick = e => { const { load: l, rm } = e.target.dataset; if (l !== undefined) load(E.clone(st.saved[l].design)); else if (rm !== undefined) { st.saved.splice(+rm, 1); persist(); draws.cmp(); } };
  $('cmp').onchange = e => { const i = e.target.dataset.show; if (i === undefined) return; if (e.target.checked && st.saved.filter(s => s.show).length >= 2) st.saved.find(s => s.show).show = false; st.saved[i].show = e.target.checked; persist(); draws.cmp(); };
  $('keep').onclick = () => { if (st.saved.length >= 30) { $('error').textContent = '比較できる案は30件までです。'; return; } st.saved.push({ design: E.clone(st.design), show: st.saved.filter(s => s.show).length < 2 }); persist(); selectTab('cmp'); };

  $('template').onclick = () => { if (cur) download(fileName() + '_型紙.svg', S.templateSVG(st.design, cur.cg), 'image/svg+xml'); };
  $('verSave').onclick = $('verSave2').onclick = $('verSave3').onclick = saveVersion; $('verFolder').hidden = !host; $('verFolder').onclick = () => host.openFolder().catch(e => note('フォルダーを開けません: ' + e.message));
  addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!e.repeat) saveVersion(); } });
  $('vers').onclick = e => { const { back, cmp } = e.target.dataset, v = vlist[back ?? cmp]; if (!v) return; if (back !== undefined) { load(E.clone(v.design)); note(`版 v${String(v.no).padStart(3, '0')} に戻しました。「元に戻す」で直前の設計に戻せます`); } else { if (st.saved.length >= 30) { note('比較できる案は30件までです'); return; } st.saved.push({ design: E.clone(v.design), show: false }); persist(); note('比較に追加しました'); } };
  $('export').onclick = () => download(fileName() + '.json', S.fileText(st), 'application/json');
  $('import').onclick = () => $('file').click();
  $('file').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; try { const t = await f.text(); if (!t.trim()) throw 0; st = S.openFile(t, st); buildAll(); update(); } catch { $('error').textContent = 'このファイルは開けません。本ソフトで保存した JSON を選んでください。'; } };
  $('tpl').innerHTML = '<option value="">ひな形から始める…</option>' + Object.entries(E.TEMPLATES).map(([k, t]) => `<option value="${k}">${t.label}</option>`).join('');
  $('tpl').onchange = e => { const t = E.TEMPLATES[e.target.value]; e.target.value = ''; if (!t) return; const L = { ...st.design.launch }, d = t.make(); d.launch = L; if (Number.isFinite(t.elev)) L.elev = t.elev; d.engine = st.design.engine; for (const k of ['density', 'env']) d[k] = E.clone(st.design[k]); for (const k of ['mSmall', 'mLarge', 'mJumbo']) d.clips[k] = st.design.clips[k]; load(d); note(`「${t.label}」を読み込みました。「元に戻す」で前の設計に戻せます`); }; // 投下条件と実測した密度・クリップ質量は引き継ぐ

  // ------------------------------------------------------------------ タブ
  const TABS = [['design', '設計'], ['shape', '形状の編集'], ['aero', '空力・安定'], ['flight', '飛行'], ['map', '投下条件'], ['opt', '最適化'], ['all', '全形状の探索'], ['mc', 'ばらつき'], ['fit', '実測合わせ'], ['cmp', '比較'], ['ver', '版の履歴']];
  $('tabs').innerHTML = TABS.map(([k, l]) => `<button role="tab" id="tab-${k}" data-t="${k}" aria-controls="t-${k}">${l}</button>`).join('');
  function selectTab(k) { tab = k; for (const [t] of TABS) { $('t-' + t).hidden = t !== k; const b = $('tab-' + t); b.setAttribute('aria-selected', t === k); b.tabIndex = t === k ? 0 : -1; } if (k === 'shape') shape.render(); if (k === 'ver') drawVersions(); if (draws[k]) render(); else redraw(); }
  function redraw() { document.querySelectorAll(`#t-${tab} .chart`).forEach(c => c._redraw && c._redraw()); }
  $('tabs').onclick = e => { if (e.target.dataset.t) selectTab(e.target.dataset.t); };
  $('tabs').onkeydown = e => { const i = TABS.findIndex(t => t[0] === tab), d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) { const k = TABS[(i + d + TABS.length) % TABS.length][0]; selectTab(k); $('tab-' + k).focus(); } };
  $('views').onclick = e => { const v = { iso: [-2.4, 0.5], top: [Math.PI / 2, Math.PI / 2], side: [Math.PI, 0], front: [-Math.PI / 2, 0] }[e.target.dataset.v]; if (v) v3.view(...v); };
  let rz; const onSize = () => { clearTimeout(rz); rz = setTimeout(() => { if (tab === 'shape') shape.draw(); if (draws[tab]) render(); else redraw(); }, 120); }; addEventListener('resize', onSize); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', onSize);
  function buildAll() { buildInputs(); buildOpt(); buildSig(); buildFlights(); }
  shape = ShapeEditor({ E, S, esc, num, fieldHTML, design: () => st.design, changed: fin => { dragging = !fin; if (fin) buildInputs(true); later(); } });
  buildAll(); selectTab('design'); update();
})();
