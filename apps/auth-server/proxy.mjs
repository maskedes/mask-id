// Single-container front door for the Altare deployment.
//
// Listens on $PORT (the Altare-allocated public port) and:
//  - proxies /api/*, /oauth/*, /.well-known/*, /fedcm/* to the auth server
//    on 127.0.0.1:4000 (same-origin, so cookies work like local dev), and
//  - serves the static-exported dashboard UI from $UI_DIR (default ./ui-out)
//    for every other path.
//
// No third-party dependencies: plain node:http only.

import { createServer } from 'node:http';
import { request as httpRequest } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number.parseInt(process.env.PORT ?? '29390', 10);
const backendPort = Number.parseInt(process.env.BACKEND_PORT ?? '4000', 10);
const uiDir = process.env.UI_DIR ? join(root, process.env.UI_DIR) : join(root, 'ui-out');

const API_PREFIXES = ['/api/', '/oauth/', '/.well-known/', '/fedcm/'];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

function proxyToBackend(req, res) {
  const upstream = httpRequest(
    {
      host: '127.0.0.1',
      port: backendPort,
      method: req.method,
      path: req.url,
      headers: { ...req.headers, host: `127.0.0.1:${backendPort}` },
    },
    (up) => {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on('error', (err) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'bad_gateway', message: String(err?.message ?? err) }));
  });
  req.pipe(upstream);
}

async function serveStatic(req, res, pathname) {
  const decoded = decodeURIComponent(pathname);
  const rel = normalize(decoded).replace(/^(\.\.[/\\])+/, '');
  let filePath = join(uiDir, rel === '/' ? 'index.html' : rel);

  try {
    const st = await stat(filePath);
    if (st.isDirectory()) filePath = join(filePath, 'index.html');
  } catch {
    // SPA-style fallback for extensionless page routes; real 404 for assets.
    if (extname(rel)) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
      return;
    }
    filePath = join(uiDir, 'index.html');
  }

  try {
    const data = await readFile(filePath);
    const type = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    const cache = filePath.includes(`${join('_next', 'static')}`)
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600';
    res.writeHead(200, { 'content-type': type, 'cache-control': cache });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
}

createServer((req, res) => {
  const pathname = (req.url ?? '/').split('?')[0];
  if (API_PREFIXES.some((p) => pathname.startsWith(p)) || pathname === '/health') {
    proxyToBackend(req, res);
    return;
  }
  serveStatic(req, res, pathname).catch(() => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
}).listen(port, '0.0.0.0', () => {
  console.log(`[proxy] UI + API front door on :${port} -> UI ${uiDir}, API 127.0.0.1:${backendPort}`);
});
