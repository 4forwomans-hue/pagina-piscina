import express from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const COMPRESSIBLE = /\.(html|css|js|svg|json|txt)$/i;
const cacheHtml = new Map();

function sendCompressed(req, res, filePath, encoding) {
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return res.status(404).end();
    const key = `${filePath}:${stat.mtimeMs}:${encoding}`;
    let entry = cacheHtml.get(key);
    const send = (buf) => {
      const ext = path.extname(filePath).toLowerCase();
      const mime = ext === '.html' ? 'text/html; charset=utf-8'
        : ext === '.css' ? 'text/css; charset=utf-8'
        : ext === '.js' ? 'application/javascript; charset=utf-8'
        : ext === '.svg' ? 'image/svg+xml'
        : ext === '.json' ? 'application/json; charset=utf-8'
        : 'text/plain; charset=utf-8';
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Encoding', encoding);
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Content-Length', buf.length);
      res.setHeader('Cache-Control', ext === '.html' ? 'no-cache' : 'public, max-age=86400');
      if (req.method === 'HEAD') return res.status(200).end();
      return res.status(200).end(buf);
    };
    if (entry) return send(entry);
    fs.readFile(filePath, (readErr, raw) => {
      if (readErr) return res.status(404).end();
      const compress = encoding === 'br'
        ? (data, cb) => zlib.brotliCompress(data, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }, cb)
        : (data, cb) => zlib.gzip(data, { level: 6 }, cb);
      compress(raw, (compErr, compressed) => {
        if (compErr) return res.sendFile(filePath);
        if (cacheHtml.size > 40) cacheHtml.clear();
        cacheHtml.set(key, compressed);
        return send(compressed);
      });
    });
  });
}

app.use((req, res, next) => {
  const blocked = ['/server.js', '/package.json', '/package-lock.json', '/metadata.json'];
  if (blocked.includes(req.path) || req.path.startsWith('/node_modules')) {
    return res.status(404).end();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const accept = req.headers['accept-encoding'] || '';
  const encoding = /\bbr\b/.test(accept) ? 'br' : /\bgzip\b/.test(accept) ? 'gzip' : '';
  if (!encoding) return next();

  let decoded;
  try {
    decoded = decodeURIComponent(req.path);
  } catch {
    return res.status(400).end();
  }
  let target = path.join(__dirname, decoded);
  if (!target.startsWith(__dirname + path.sep) && target !== __dirname) return res.status(403).end();
  if (decoded.endsWith('/')) target = path.join(target, 'index.html');
  else if (!path.extname(target)) {
    const asIndex = path.join(target, 'index.html');
    if (fs.existsSync(asIndex)) target = asIndex;
    else if (fs.existsSync(target + '.html')) target += '.html';
  }
  if (COMPRESSIBLE.test(target) && fs.existsSync(target) && fs.statSync(target).isFile()) {
    return sendCompressed(req, res, target, encoding);
  }
  next();
});

app.use(express.static(__dirname, {
  extensions: ['html'],
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    } else if (/\.(webp|jpg|jpeg|png|woff2|mp4|pdf)$/i.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=2592000, stale-while-revalidate=86400');
    }
  }
}));

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});
