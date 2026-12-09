#!/usr/bin/env node
/**
 * 零依赖静态文件服务器（用于 mobile H5 e2e 预览）。
 *
 * 用法：node scripts/serve-static.mjs <dir> [port] [prefix]
 * - 只为已构建的静态产物提供本地 HTTP 服务，不做代理/压缩/hot reload；
 * - 未知路径回退 index.html（H5 单页应用）；
 * - prefix（如 /h5/）模拟「网关剥前缀」：命中前缀的请求按剥掉后的路径取文件；
 * - 只允许访问 <dir> 内文件，拒绝路径穿越。
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';

const root = resolve(process.argv[2] || 'dist/h5');
const port = Number(process.argv[3] || 4176);
// 部署子路径：'/h5/' → 请求 /h5/js/x.js 按 /js/x.js 取文件（与统一网关剥前缀同口径）
const prefix = String(process.argv[4] || '').replace(/\/+$/, '');
const prefixDir = prefix ? `${prefix}/` : '';
if (!existsSync(root) || !statSync(root).isDirectory()) {
  console.error(`[serve-static] 目录不存在：${root}（请先构建 H5 产物）`);
  process.exit(2);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

function safePath(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  const abs = resolve(join(root, normalize(clean)));
  return abs === root || abs.startsWith(root + sep) ? abs : '';
}

const server = createServer((req, res) => {
  let urlPath = (req.url || '/').split('?')[0];
  if (prefixDir && urlPath.startsWith(prefixDir)) urlPath = urlPath.slice(prefixDir.length - 1);
  let file = safePath(urlPath);
  if (file && existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!file || !existsSync(file)) file = join(root, 'index.html');
  if (!existsSync(file)) {
    res.writeHead(404);
    res.end('Not Found');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' });
  createReadStream(file).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[serve-static] ${root} → http://127.0.0.1:${port}`);
});
