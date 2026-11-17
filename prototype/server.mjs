import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import modelCatalog from '../scripts/model-catalog.cjs';

modelCatalog.generate();

const root = path.dirname(fileURLToPath(import.meta.url));
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.png':'image/png' };
// 固定代理到本机 Java 服务，使开发页面、会话 Cookie 和 CSRF 请求保持同源。
// Java 离线时云档案明确返回 502；浏览器内的训练与本地实验仍可独立使用。
function proxyApi(req, res, url) {
  const upstream = http.request({
    hostname: '127.0.0.1', port: 8080, method: req.method,
    path: url.pathname + url.search, headers: { ...req.headers, connection: 'close' },
  }, remote => {
    res.writeHead(remote.statusCode, remote.headers);
    remote.pipe(res);
  });
  upstream.setTimeout(30000, () => upstream.destroy(new Error('Backend timeout')));
  upstream.on('error', () => {
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ message: '云端服务尚未启动或暂时不可用；当前浏览器实验可继续使用。' }));
  });
  req.on('aborted', () => upstream.destroy());
  res.on('close', () => { if (!res.writableEnded) upstream.destroy(); });
  req.pipe(upstream);
}
const server = http.createServer((req,res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const pathname = decodeURIComponent(url.pathname);
    if (pathname === '/api' || pathname.startsWith('/api/')) { proxyApi(req, res, url); return; }
    // 先解析规范路径，再检查是否仍在静态根目录内，避免通过 ../ 读取其他目录。
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type':types[path.extname(file)] || 'application/octet-stream', 'Cache-Control':'no-store' });
    fs.createReadStream(file).pipe(res);
  } catch { res.writeHead(400); res.end('Bad request'); }
});
server.listen(5173, '127.0.0.1', () => console.log('Local: http://127.0.0.1:5173'));
