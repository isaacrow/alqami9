/**
 * Fast production static server for ALQAMI `dist/` behind Cloudflare Tunnel or Museum LAN.
 * - Brotli / Gzip compression with in-memory cache for hot assets (.js, .css, .wasm, .json, .html, .svg, .onnx)
 * - Immutable long-term Cache-Control for static/hashed assets & AI models
 * - ETag + 304 Not Modified support
 * - Proper MIME types (.wasm, .mjs, .usdz, .glb, .spz, .onnx)
 */
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { brotliCompressSync, constants as zc, gzipSync } from 'node:zlib';

const DIST = resolve(process.cwd(), 'dist');
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.glb': 'model/gltf-binary',
  '.usdz': 'model/vnd.usdz+zip',
  '.spz': 'application/octet-stream',
  '.ply': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.wasm', '.onnx', '.glb', '.txt', '.webmanifest']);
// Cache compressed buffers in RAM for files up to 30 MB (covers 27MB ort-wasm & 23MB dinov2-small onnx)
const MAX_CACHE_BYTES = 32 * 1024 * 1024;
const compressedCache = new Map();

function cacheControlFor(relPath, ext) {
  if (ext === '.html' || relPath === 'sw.js' || relPath === 'offline-manifest.json') {
    return 'no-cache, must-revalidate';
  }
  if (
    relPath.startsWith('assets/') ||
    relPath.startsWith('models-onnx/') ||
    relPath.startsWith('ort-wasm/') ||
    relPath.startsWith('memories/') ||
    relPath.startsWith('photos/') ||
    relPath.startsWith('models/') ||
    relPath.startsWith('fonts/')
  ) {
    return 'public, max-age=31536000, immutable';
  }
  return 'public, max-age=3600';
}

const server = http.createServer(async (req, res) => {
  if (!req.url || !['GET', 'HEAD'].includes(req.method || '')) {
    res.writeHead(405);
    res.end();
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(req.url.split('?')[0]);
  } catch {
    res.writeHead(400);
    res.end();
    return;
  }
  if (pathname === '/' || pathname === '') pathname = '/index.html';
  else if (pathname.endsWith('/')) pathname += 'index.html';

  const relPath = pathname.replace(/^[/\\]+/, '');
  const fullPath = resolve(DIST, relPath);
  if (!fullPath.startsWith(DIST + sep) && fullPath !== DIST) {
    res.writeHead(403);
    res.end();
    return;
  }

  let st;
  try {
    st = await stat(fullPath);
    if (st.isDirectory()) {
      const idx = join(fullPath, 'index.html');
      st = await stat(idx);
      return serveFile(req, res, idx, `${relPath}/index.html`, st);
    }
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }

  return serveFile(req, res, fullPath, relPath, st);
});

async function serveFile(req, res, fullPath, relPath, st) {
  const ext = extname(fullPath).toLowerCase();
  const mime = MIME[ext] || 'application/octet-stream';
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const cc = cacheControlFor(relPath.replace(/\\/g, '/'), ext);

  const headers = {
    'Content-Type': mime,
    'Cache-Control': cc,
    'ETag': etag,
    'Vary': 'Accept-Encoding',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  };

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, headers);
    res.end();
    return;
  }

  const ae = String(req.headers['accept-encoding'] || '');
  const canCompress = COMPRESSIBLE.has(ext) && st.size > 1024 && st.size <= MAX_CACHE_BYTES;
  const enc = canCompress ? (ae.includes('br') ? 'br' : ae.includes('gzip') ? 'gzip' : null) : null;

  if (enc) {
    const cacheKey = `${fullPath}|${etag}|${enc}`;
    let buf = compressedCache.get(cacheKey);
    if (!buf) {
      const raw = await readFile(fullPath);
      buf =
        enc === 'br'
          ? brotliCompressSync(raw, { params: { [zc.BROTLI_PARAM_QUALITY]: st.size > 2_000_000 ? 4 : 6 } })
          : gzipSync(raw, { level: st.size > 2_000_000 ? 5 : 6 });
      compressedCache.set(cacheKey, buf);
    }
    headers['Content-Encoding'] = enc;
    headers['Content-Length'] = buf.byteLength;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : buf);
    return;
  }

  headers['Content-Length'] = st.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(fullPath).pipe(res);
}

server.listen(PORT, HOST, () => {
  console.log(`ALQAMI production static server listening on http://${HOST}:${PORT} (dist: ${DIST})`);
});
