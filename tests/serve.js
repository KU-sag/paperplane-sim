// 開発確認用の静的サーバー（通常利用では index.html を直接開けばよい）
const http = require('http'), fs = require('fs'), path = require('path'), root = path.join(__dirname, '..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
http.createServer((q, r) => {
  const p = path.join(root, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!p.startsWith(root + path.sep)) { r.writeHead(403); return r.end(); }
  fs.readFile(p, (e, b) => { r.writeHead(e ? 404 : 200, { 'Content-Type': (T[path.extname(p)] || 'application/octet-stream') + '; charset=utf-8', 'Cache-Control': 'no-store' }); r.end(e ? '' : b); });
}).listen(8765, '127.0.0.1', () => console.log('http://localhost:8765'));
