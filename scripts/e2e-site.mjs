#!/usr/bin/env node
/**
 * `e2e-site` —— 生产同款 nginx 容器托管站点产物 + 真实路由断言（方案 §3.12.6）。
 *
 * 为什么不用 `vite preview`：preview 自带 SPA 回退，任何路径都 200，测不出「软 404」；
 * 站点要求「预渲染页面真实 404，仅 noPrerender 白名单回退 200.html」，只有同款 nginx 配置能验证。
 *
 * 编排（与 CI 的 e2e-site 作业同源，本地一条命令复现）：
 *   1. 取 `<站点>/dist/client` 产物（先 `npm run build:test`）并校验必需产物齐全；
 *   2. 组装临时构建上下文：产物 + `deploy/docker/site/nginx.conf`；
 *   3. `docker build -f deploy/docker/site/Dockerfile` → `docker run -p 127.0.0.1::80`；
 *   4. 路由断言：已知路由 200、未知路由 404、白名单逐字节等于 200.html、404 等于 404.html；
 *   4b. 子路径部署（`VITE_SITE_BASE_PATH` 非 `/`）时自起前缀网关：浏览器侧带前缀、容器侧剥前缀，
 *      路由断言与 `--hydration` 都走这条真实链路；
 *   5. 可选 `--hydration`：对容器跑 `scripts/check-hydration.mjs`（三视口 / 水合 / CLS / axe）；
 *   6. 清理容器与临时目录（`--keep` 保留容器便于排查）。
 *
 * 规则码：
 *   e2e.no-docker       未找到 docker CLI
 *   e2e.no-dist         未找到 dist/client（先构建）
 *   e2e.missing-artifact 产物缺必需文件（构建未走完或 prerender 失败）
 *   e2e.docker-failed   docker build / run 失败
 *   e2e.route           路由状态码或回退内容不符
 *
 * 用法（在站点目录内执行，如 `site/` / `site-react/`）：
 *   node ../scripts/e2e-site.mjs [--port <端口>] [--hydration] [--keep] [--json]
 * 退出码：0 通过；1 断言失败；2 前置条件不满足（无 docker / 无产物）。
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

// 必需产物：缺任何一个都说明构建没走完（prerender / gen:sitemap / CSR 回退清单）。
export const REQUIRED_ARTIFACTS = [
  'index.html',
  '404.html',
  '200.html',
  'sitemap.xml',
  'robots.txt',
  'csr-fallback.conf',
  'articles/index.html',
  'about/index.html',
];

// 与 CI 作业保持同一份断言表：改站点路由时两处都由此文件驱动。
export const ROUTE_CHECKS = [
  { path: '/', expect: 200 },
  { path: '/articles', expect: 200 },
  { path: '/about', expect: 200 },
  { path: '/articles/1', expect: 200, sameAs: '/200.html', why: 'noPrerender 白名单回退 200.html' },
  { path: '/sitemap.xml', expect: 200 },
  { path: '/robots.txt', expect: 200 },
  { path: '/no-such-page', expect: 404, sameAs: '/404.html', why: '未知路径必须真实 404（禁止软 404）' },
  { path: '/deep/no/page', expect: 404 },
];

/** 向上找到含 `.scaffold/manifest.json` 的工程根。 */
export function findProjectRoot(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.scaffold', 'manifest.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}

/**
 * 站点部署子路径（`VITE_SITE_BASE_PATH`）：复用站点自带脚本的读取与归一化实现，
 * 不在这里重写一套（`.env.release.local → .env.local → .env.release → .env` 的优先级只有一份）。
 */
export async function siteBaseOf(siteDir) {
  const dir = resolve(siteDir);
  try {
    const { normalizeSiteBase } = await import(pathToFileURL(join(dir, 'scripts', 'site-base.mjs')).href);
    const { readEnv } = await import(pathToFileURL(join(dir, 'scripts', 'gen-sitemap.mjs')).href);
    return normalizeSiteBase(readEnv('release', dir).VITE_SITE_BASE_PATH);
  } catch {
    // 未升级到带子路径能力的旧工程：按根路径处理，不因门禁脚本先于模板更新而崩
    return '/';
  }
}

/**
 * 前缀网关模拟：把 `<prefix>/**` 剥掉前缀后转发到容器根（与 `deploy/docker/site/nginx.conf`
 * 注释里的网关口径一致）。子路径工程因此能在同一条门禁里验证「浏览器侧带前缀、容器侧不见前缀」。
 */
export function startPrefixProxy(upstreamOrigin, prefix) {
  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    if (url !== prefix && !url.startsWith(`${prefix}/`)) {
      res.writeHead(404).end('Not Found');
      return;
    }
    const upstream = httpRequest(
      `${upstreamOrigin}${url.slice(prefix.length) || '/'}`,
      { method: req.method, headers: req.headers },
      (up) => {
        res.writeHead(up.statusCode ?? 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on('error', () => res.writeHead(502).end('Bad Gateway'));
    req.pipe(upstream);
  });
  return new Promise((done) => {
    server.listen(0, '127.0.0.1', () => {
      done({ origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

/** 校验站点产物齐全，返回缺失清单（空数组 = 齐全）。 */
export function collectArtifacts(siteDir) {
  const dist = join(resolve(siteDir), 'dist', 'client');
  return REQUIRED_ARTIFACTS.filter((rel) => !existsSync(join(dist, ...rel.split('/'))));
}

function docker(args, { allowFail = false } = {}) {
  const r = spawnSync('docker', args, { encoding: 'utf8' });
  if (r.error) return { ok: false, code: 2, out: r.error.message };
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (r.status !== 0 && !allowFail) return { ok: false, code: r.status ?? 1, out };
  return { ok: r.status === 0, code: r.status ?? 0, out };
}

function hasDocker() {
  const r = spawnSync('docker', ['--version'], { encoding: 'utf8' });
  return !r.error && r.status === 0;
}

/** 同步 sleep（端口登记轮询用；脚本主流程之外不引入异步复杂度）。 */
function syncSleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** 从 `docker port <name> 80/tcp` 取宿主机端口（`-p 127.0.0.1::80` 由 docker 随机分配）。 */
function publishedPort(container) {
  for (let i = 0; i < 20; i += 1) {
    const r = docker(['port', container, '80/tcp'], { allowFail: true });
    const m = /:(\d+)\s*$/.exec(r.out);
    if (m) return Number(m[1]);
    // 容器刚起时端口映射可能还没登记
    syncSleep(200);
  }
  return null;
}

/**
 * 编排并断言。返回 {ok, baseUrl, checks, findings, missingArtifacts}。
 * @param {{siteDir?: string, port?: number, log?: (m: string) => void, keep?: boolean}} [opts]
 */
export async function e2eSite(opts = {}) {
  const siteDir = resolve(opts.siteDir ?? process.cwd());
  const log = opts.log ?? (() => {});
  const result = { ok: false, siteDir, baseUrl: null, checks: [], findings: [], missingArtifacts: [] };

  if (!hasDocker()) {
    result.findings.push({ code: 'e2e.no-docker', detail: '未找到 docker CLI（站点 e2e 依赖容器：本机需安装 Docker Desktop 或等价运行时）' });
    return result;
  }
  const distClient = join(siteDir, 'dist', 'client');
  if (!existsSync(distClient)) {
    result.findings.push({ code: 'e2e.no-dist', detail: `${distClient} 不存在（先执行 npm run build:test）` });
    return result;
  }
  result.missingArtifacts = collectArtifacts(siteDir);
  if (result.missingArtifacts.length) {
    for (const rel of result.missingArtifacts) {
      result.findings.push({ code: 'e2e.missing-artifact', detail: `产物缺 dist/client/${rel}（构建未走完？）` });
    }
    return result;
  }

  const root = findProjectRoot(siteDir);
  const dockerfile = join(root, 'deploy', 'docker', 'site', 'Dockerfile');
  const nginxConf = join(root, 'deploy', 'docker', 'site', 'nginx.conf');
  if (!existsSync(dockerfile) || !existsSync(nginxConf)) {
    result.findings.push({ code: 'e2e.missing-artifact', detail: '缺少 deploy/docker/site 下的 Dockerfile 或 nginx.conf（生成工程时未启用 site？）' });
    return result;
  }

  const siteName = basename(siteDir).replace(/[^a-z0-9_.-]/gi, '-').toLowerCase();
  const image = `weave-site-e2e:${siteName}`;
  const container = `weave-site-e2e-${siteName}`;
  let gateway = null;
  const ctx = mkdtempSync(join(tmpdir(), 'weave-site-e2e-'));

  try {
    cpSync(distClient, ctx, { recursive: true });
    cpSync(nginxConf, join(ctx, 'nginx.conf'));
    log(`[e2e-site] 构建上下文：${ctx}`);

    const built = docker(['build', '-f', dockerfile, '-t', image, ctx]);
    if (!built.ok) {
      result.findings.push({ code: 'e2e.docker-failed', detail: `docker build 失败：${built.out}` });
      return result;
    }

    docker(['rm', '-f', container], { allowFail: true });
    const portArg = opts.port ? `127.0.0.1:${opts.port}:80` : '127.0.0.1::80';
    const ran = docker(['run', '-d', '--name', container, '-p', portArg, image]);
    if (!ran.ok) {
      result.findings.push({ code: 'e2e.docker-failed', detail: `docker run 失败：${ran.out}` });
      return result;
    }

    const port = opts.port ?? publishedPort(container);
    if (!port) {
      result.findings.push({ code: 'e2e.docker-failed', detail: '取不到容器发布端口' });
      return result;
    }
    const base = `http://127.0.0.1:${port}`;

    // 就绪等待：容器内 nginx 启动 + 端口映射生效
    let ready = false;
    for (let i = 0; i < 30; i += 1) {
      try {
        const res = await fetch(`${base}/`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        /* 未就绪 */
      }
      await sleep(1000);
    }
    if (!ready) {
      const logs = docker(['logs', container], { allowFail: true }).out;
      result.findings.push({ code: 'e2e.docker-failed', detail: `nginx 30s 未就绪：${logs.slice(-800)}` });
      return result;
    }
    log(`[e2e-site] 容器就绪：${base}`);

    // 子路径部署（VITE_SITE_BASE_PATH）：容器只认剥掉前缀的路径，这里起一个前缀网关模拟，
    // 让断言与 check-hydration 都走「浏览器侧带前缀」的真实链路。
    const siteBase = await siteBaseOf(siteDir);
    const prefix = siteBase === '/' ? '' : siteBase.replace(/\/$/, '');
    if (prefix) {
      gateway = await startPrefixProxy(base, prefix);
      log(`[e2e-site] 子路径网关模拟：${gateway.origin}${prefix} → ${base}（剥前缀 ${prefix}）`);
    }
    const checkBase = gateway ? `${gateway.origin}${prefix}` : base;
    result.baseUrl = checkBase;

    for (const check of ROUTE_CHECKS) {
      const res = await fetch(`${checkBase}${check.path}`, { redirect: 'manual' });
      const entry = { path: check.path, expect: check.expect, actual: res.status, ok: res.status === check.expect };
      if (!entry.ok) {
        result.findings.push({ code: 'e2e.route', detail: `${check.path} 期望 ${check.expect}，实际 ${res.status}` });
      }
      if (check.sameAs) {
        const want = await (await fetch(`${checkBase}${check.sameAs}`)).text();
        const got = await res.text();
        if (got !== want) {
          entry.ok = false;
          result.findings.push({ code: 'e2e.route', detail: `${check.path} 内容不等于 ${check.sameAs}（${check.why}）` });
        }
      }
      result.checks.push(entry);
    }

    result.ok = result.findings.length === 0;
    return result;
  } finally {
    if (gateway) await gateway.close();
    if (!opts.keep) {
      docker(['rm', '-f', container], { allowFail: true });
      rmSync(ctx, { recursive: true, force: true });
    } else {
      log(`[e2e-site] --keep：保留容器 ${container} 与上下文 ${ctx}`);
    }
  }
}

function main() {
  const argv = process.argv.slice(2);
  const has = (f) => argv.includes(f);
  const arg = (f) => {
    const i = argv.indexOf(f);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : undefined;
  };

  e2eSite({
    port: arg('--port') ? Number(arg('--port')) : undefined,
    keep: has('--keep'),
    log: (m) => {
      if (!has('--json')) console.log(m);
    },
  }).then((r) => {
    if (has('--json')) {
      console.log(JSON.stringify(r, null, 2));
    } else if (!r.ok) {
      console.error(`[e2e-site] 失败 ${r.findings.length} 项：`);
      for (const f of r.findings) console.error(`  - ${f.code}: ${f.detail}`);
      console.error('  修复建议：先 `npm run build:test` 出完整产物；容器起不来时看 `docker logs <容器>`（或用 --keep 保留）');
    } else {
      console.log(`[e2e-site] 通过 ✓：${r.checks.length} 项路由断言（容器 ${r.baseUrl}）`);
    }

    if (r.ok && has('--hydration')) {
      const siteDir = resolve(process.cwd());
      const hydration = spawnSync(process.execPath, [join(siteDir, 'scripts', 'check-hydration.mjs'), '--base-url', r.baseUrl], {
        cwd: siteDir,
        stdio: 'inherit',
      });
      process.exit(hydration.status === 0 ? 0 : 1);
    }
    const prerequisite = r.findings.some((f) => f.code === 'e2e.no-docker' || f.code === 'e2e.no-dist' || f.code === 'e2e.missing-artifact');
    process.exit(r.ok ? 0 : prerequisite ? 2 : 1);
  });
}

if (process.argv[1] && basename(process.argv[1]) === 'e2e-site.mjs') main();
