/* デスクトップ版（GliderSim.exe）との橋渡し。通常のブラウザで開いたときは Host.on が false になる
 * 区切り文字 \u0001 の文字列でやり取りする: 種別, 番号, 状態, 版, 本文 */
const Host = (() => {
  'use strict';
  const w = window.chrome && window.chrome.webview; if (!w) return { on: false };
  const SEP = '\u0001', wait = new Map(); let id = 0, onChange = null, onLine = null, onEnd = null;
  const ask = (...a) => new Promise((ok, no) => { wait.set(String(++id), { ok, no }); w.postMessage([a[0], id, ...a.slice(1)].join(SEP)); });
  w.addEventListener('message', e => {
    const p = String(e.data).split(SEP);
    if (p[0] === 'reply') { const q = wait.get(p[1]); wait.delete(p[1]); if (!q) return; p[2] === 'error' ? q.no(new Error(p[4])) : q.ok({ status: p[2], ver: p[3], text: p[4] }); }
    else if (p[0] === 'changed' && onChange) onChange(p[2], p[1]);
    else if (p[0] === 'in' && onLine) onLine(p[1]);
    else if (p[0] === 'eof' && onEnd) onEnd();
  });
  return { on: true, read: () => ask('read'), write: (text, ver) => ask('write', ver, text), versions: () => ask('versions').then(r => (r.text ? r.text.split('\u0002').map(q => { const i = q.indexOf('\u0003'); return { file: q.slice(0, i), text: q.slice(i + 1) }; }) : [])), saveVersion: (name, text) => ask('version', name, text).then(r => r.text), openFolder: () => ask('folder'), changed: f => { onChange = f; }, line: (f, end) => { onLine = f; onEnd = end; w.postMessage('ready'); }, exit: () => w.postMessage('exit'), out: s => w.postMessage('out' + SEP + s) };
})();
