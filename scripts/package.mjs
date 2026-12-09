#!/usr/bin/env node
/**
 * `package` —— 统一打包器（方案 §3.12.2，任务 2.7）。
 *
 * 四阶段，任一失败即失败，**绝不产半成品**：
 *   A 源码门禁：干净工作区（默认强制）+ 工程必需文件齐全；
 *   B 构建：按 manifest 记录的 profile 逐个构建（管理端 / 站点 / 大屏），后端按需 `gradlew build`；
 *   C 产物门禁：各形态的产物门禁（`check-site-build` / `check-hydration` 可 `--skip-hydration` 跳过浏览器）；
 *   D 封装：打 tar.gz → （可选）构建镜像 → **一次性写** `artifacts.json` → `checksums.txt` → 复读校验。
 *
 * 不可变与原子性：
 *   - 内容先写 `<out>/<version>.tmp-<pid>/`，全部成功后整体改名为 `<out>/<version>/`；
 *   - 版本目录已存在即失败（禁止原地覆盖）；调试产物写 `<version>-dev-<timestamp>/`；
 *   - `<out>/current.json` 最后原子写，**只指向 production 版本**；
 *   - `<out>/.pack.lock` 独占，stale 锁（进程已退出）自动清理。
 *
 * 用法：
 *   node scripts/package.mjs [--profile admin-vue --profile site-vue] [--out dist-artifacts]
 *                            [--environment prod] [--skip-docker] [--skip-hydration]
 *                            [--no-clean] [--allow-dirty-dev] [--no-git-check] [--require-clean-git]
 *   退出码：0 = 成功；1 = 失败（打印失败阶段与原因）。
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARTIFACTS_FILE,
  CHECKSUMS_FILE,
  CURRENT_FILE,
  SITE_REQUIRED,
  acquireLock,
  cleanStaleTmp,
  commitDir,
  describeFiles,
  hasTar,
  packTarGz,
  readGitState,
  serializeChecksums,
  serializeManifest,
  sha256,
  writeAtomic,
} from './package-lib.mjs';

const MANIFEST_SCHEMA_VERSION = '1.0.0';

function arg(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

function argAll(argv, flag) {
  const out = [];
  argv.forEach((a, i) => {
    if (a === flag && argv[i + 1]) out.push(argv[i + 1]);
  });
  return out;
}

/** 工程根：向上找到含 `.scaffold/manifest.json` 的目录（脚本可从任意子形态目录调用）。 */
function findProjectRoot(start) {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, '.scaffold', 'manifest.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

function die(stage, message) {
  console.error(`[package] 失败于阶段 ${stage}：${message}`);
  process.exit(1);
}

function run(cmd, args, { cwd, label }) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${label ?? `${cmd} ${args.join(' ')}`} 失败（exit ${r.status}）`);
}

/** 各前端形态：源码目录 → 构建命令 → 产物目录 → 产物门禁。 */
const FORMS = {
  'admin-vue': { dir: 'frontend', build: ['pnpm', ['build']], dist: 'dist', gates: ['bundle', 'security'], tarball: 'web-admin' },
  'admin-react': { dir: 'frontend', build: ['pnpm', ['build']], dist: 'dist', gates: ['bundle', 'security'], tarball: 'web-admin' },
  'site-vue': { dir: 'site', build: ['npm', ['run', 'build']], dist: 'dist/client', gates: ['site', 'bundle', 'security'], tarball: 'web-site-vue' },
  'site-react': { dir: 'site-react', build: ['npm', ['run', 'build']], dist: 'dist/client', gates: ['site', 'bundle', 'security'], tarball: 'web-site-react' },
  'screen-vue': { dir: 'screen', build: ['npm', ['run', 'build']], dist: 'dist', gates: ['bundle', 'security'], tarball: 'web-screen' },
};

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** 各前端形态的源码目录（版本源 / 依赖族 / SEO 回退共用；顺序即回退顺序）。 */
const FORM_DIRS = ['frontend', 'site', 'site-react', 'screen'];

/** 版本号：优先 `package.json.version`（工程级单一版本源），去掉 SNAPSHOT 后缀得到发布版本。 */
function resolveVersion(root) {
  const pkgFile = FORM_DIRS.map((d) => join(root, d, 'package.json')).find(existsSync);
  if (!pkgFile) throw new Error('未找到任何前端工程的 package.json（frontend/ site/ site-react/ screen/）');
  const raw = String(readJson(pkgFile).version ?? '').trim();
  if (!raw) throw new Error(`${pkgFile} 缺少 version 字段`);
  return raw.replace(/-SNAPSHOT$/, '');
}

function toolVersion(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return r.status === 0 ? (r.stdout ?? '').trim().split('\n')[0] : null;
}

async function main() {
  const argv = process.argv.slice(2);
  const root = resolve(arg(argv, '--root') ?? findProjectRoot(process.cwd()));
  const outRoot = resolve(root, arg(argv, '--out') ?? 'dist-artifacts');
  const environment = arg(argv, '--environment') ?? 'staging';
  const skipDocker = argv.includes('--skip-docker');
  const skipHydration = argv.includes('--skip-hydration');
  const noClean = argv.includes('--no-clean');
  const allowDirtyDev = argv.includes('--allow-dirty-dev');
  const noGitCheck = argv.includes('--no-git-check');

  const manifestFile = join(root, '.scaffold', 'manifest.json');
  if (!existsSync(manifestFile)) die('A', `缺少 ${manifestFile}（不是脚手架生成的工程？）`);
  const projectManifest = readJson(manifestFile);
  const profiles = projectManifest.profiles ?? [];

  // 选择的形态：只允许 manifest 记录过的 profile
  const requested = argAll(argv, '--profile');
  const selected = (requested.length ? requested : profiles).filter((p) => FORMS[p]);
  if (requested.length) {
    for (const p of requested) {
      if (!profiles.includes(p)) die('A', `profile「${p}」未在 manifest 中记录（实际：${profiles.join(', ') || '(无)'}）`);
    }
  }
  if (!selected.length) die('A', `没有可打包的前端形态（profiles=${profiles.join(', ') || '(无)'}）`);

  // ---- 阶段 A：源码门禁 ----
  // weave 自有外部源预检：清单缺失/registry 漂移/裸 apt-get 直接失败；网络探测不可达只告警。
  const extGate = spawnSync(
    process.execPath,
    [join(dirname(fileURLToPath(import.meta.url)), 'check-external-sources.mjs'), '--phase', 'build'],
    { cwd: root, encoding: 'utf8' },
  );
  if (extGate.status !== 0) {
    die('A', `外部源门禁未通过：\n${(extGate.stdout || '') + (extGate.stderr || '')}`.trimEnd());
  }
  const git = readGitState(root);
  // 未提交（或无 git）的源码无法证明「制品 == 某个提交」，只能产 nonProduction；production 必须真干净
  const unproven = !git || git.gitDirty;
  const nonProduction = allowDirtyDev || noClean || unproven;
  if (unproven && !allowDirtyDev && !noGitCheck) {
    die(
      'A',
      git
        ? '工作区不干净（默认要求 gitDirty=false）。仅调试可用 --allow-dirty-dev 产 nonProduction 制品'
        : '不在 git 仓库中（无法证明 gitDirty=false）。仅调试可用 --allow-dirty-dev',
    );
  }
  if (unproven) console.warn('[package] 源码未提交/无 git：本制品标记 production=false（不可发布）');
  const missing = selected.filter((p) => !existsSync(join(root, FORMS[p].dir, 'package.json')));
  if (missing.length) die('A', `缺少形态源码目录：${missing.map((p) => FORMS[p].dir).join(', ')}`);
  const version = resolveVersion(root);

  // ---- 加锁 + 清理上次中断残留 ----
  let release;
  try {
    release = acquireLock(outRoot);
  } catch (e) {
    die('A', e.message);
  }
  const cleanedStale = cleanStaleTmp(outRoot);
  if (cleanedStale.length) console.log(`[package] 清理中断残留：${cleanedStale.join(', ')}`);

  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '');
  const dirName = nonProduction ? `${version}-dev-${stamp}` : version;
  const tmpDir = join(outRoot, `${dirName}.tmp-${process.pid}`);
  const finalDir = join(outRoot, dirName);

  try {
    if (existsSync(finalDir)) die('A', `版本目录已存在且不可变：${finalDir}（重发请提升版本号）`);
    if (!hasTar()) die('D', '平台缺少 tar（macOS / Linux / Windows 10+ 自带），不静默改产 zip');
    mkdirSync(tmpDir, { recursive: true });

    // ---- 阶段 B：构建 ----
    const built = [];
    for (const p of selected) {
      const form = FORMS[p];
      const cwd = join(root, form.dir);
      if (noClean && existsSync(join(cwd, form.dist))) {
        console.log(`[package] --no-clean：复用 ${p} 已有产物 ${form.dist}`);
      } else {
        console.log(`[package] 构建 ${p}：${form.build[0]} ${form.build[1].join(' ')}`);
        run(form.build[0], form.build[1], { cwd, label: `${p} 构建` });
      }
      if (!existsSync(join(cwd, form.dist))) die('B', `${p} 未产出 ${form.dist}`);
      built.push({ profile: p, cwd, form });
    }

    // ---- 阶段 C：产物门禁 ----
    for (const { profile, cwd, form } of built) {
      for (const gate of form.gates) {
        if (gate === 'site') {
          run(process.execPath, [join(cwd, 'scripts', 'check-site-build.mjs'), '--root', cwd], { cwd, label: `${profile} check-site-build` });
          if (!skipHydration) {
            // 需要起静态服务：浏览器判据（三视口 / CLS / axe）。未装 playwright 时该门禁自行报 hy.no-browser。
            run(process.execPath, [join(cwd, 'scripts', 'check-hydration.mjs'), '--root', cwd], { cwd, label: `${profile} check-hydration` });
          }
        }
        if (gate === 'bundle') {
          run(process.execPath, [join(root, 'scripts', 'check-bundle-size.mjs')], { cwd, label: `${profile} check-bundle-size` });
        }
        if (gate === 'security') {
          run(process.execPath, [join(root, 'scripts', 'check-security.mjs')], { cwd, label: `${profile} check-security` });
        }
      }
    }

    // ---- 阶段 D：封装 ----
    const packages = [];
    for (const { profile, cwd, form } of built) {
      const distDir = join(cwd, form.dist);
      // 站点：另带一份 nginx server 配置（镜像直接 COPY）。
      // **不要**映射成 `csr-fallback.conf`：该名是 prerender 生成的白名单片段，`dist/client` 里已有，
      // 覆盖成 server 块会让 nginx 把 `server` 指令塞进 server 上下文的 include 里启动失败。
      // site-react profile 目前不自带 deploy/docker/site（只有 site-vue 提供），缺配置时跳过随包分发，
      // 由 Dockerfile 分支同样按缺失跳过镜像；有该目录时行为与 site-vue 完全一致。
      const nginxConf = join(root, 'deploy', 'docker', 'site', 'nginx.conf');
      // 大屏：产物内自带 SPA nginx 配置（deploy/docker/screen/nginx.conf），镜像上下文直接 COPY，
      // 与 site 同口径「产物与镜像同源」，不重新构建。
      const screenNginx = join(root, 'deploy', 'docker', 'screen', 'nginx.conf');
      const isScreen = String(profile).startsWith('screen');
      const extra = form.gates.includes('site') && existsSync(nginxConf)
        ? [['nginx.conf', nginxConf]]
        : isScreen && existsSync(screenNginx) ? [['nginx.conf', screenNginx]] : [];
      const packed = packForm({ distDir, tmpDir, profile, form, version, extra });
      packages.push(packed);
      // 镜像上下文：由**已验证**的产物解出（与 tar 同源），供 Dockerfile 直接 COPY
      if (!skipDocker) console.log(`[package] 镜像上下文：${profile}/ ← ${form.dist}`);
    }

    const images = [];
    if (!skipDocker) {
      const docker = toolVersion('docker', ['--version']);
      if (!docker) die('D', '未找到 docker（无 Docker 的机器请加 --skip-docker）');
      // 构建上下文 = 产物目录本身：Dockerfile 与 nginx.conf 一并落进去，镜像内不再触碰源码树。
      // 前端镜像优先用 `Dockerfile.artifacts`（纯 nginx + 产物）；仓库内的 `Dockerfile` 是
      // compose 开发用的「源码多阶段构建」，上下文是仓库根，不能用于 staging。
      for (const { profile } of built) {
        const isSite = FORMS[profile].gates.includes('site');
        // 大屏走独立镜像目录：nginx 语义是 SPA 全回退 + 布局/数据 no-store，与管理端 frontend 不同。
        const isScreen = String(profile).startsWith('screen');
        const dockerDir = join(root, 'deploy', 'docker', isSite ? 'site' : isScreen ? 'screen' : 'frontend');
        const artifactsDockerfile = join(dockerDir, 'Dockerfile.artifacts');
        const dockerfileSrc = isSite || !existsSync(artifactsDockerfile) ? join(dockerDir, 'Dockerfile') : artifactsDockerfile;
        if (!existsSync(dockerfileSrc)) continue;
        const ctx = join(tmpDir, `${profile}-image`);
        cpSync(join(tmpDir, profile), ctx, { recursive: true });
        cpSync(dockerfileSrc, join(ctx, 'Dockerfile'));
        // 大屏的 nginx.conf 已随产物打进 ctx（packForm 的 extra），此处不覆盖
        if (!isScreen) cpSync(join(dockerDir, 'nginx.conf'), join(ctx, 'nginx.conf'));
        const tag = `${profile}:${version}`;
        const tagSha = git ? `${profile}:${git.gitSha.slice(0, 8)}` : null;
        // 站点 CSP 的 frame-ancestors：仅在显式设置时透传，未设置时沿用镜像内默认 'none'。
        const frameAncestors = process.env.SITE_CSP_FRAME_ANCESTORS;
        const buildArgs =
          isSite && frameAncestors && frameAncestors.trim()
            ? ['--build-arg', `SITE_CSP_FRAME_ANCESTORS=${frameAncestors}`]
            : [];
        run('docker', ['build', '-t', tag, ...(tagSha ? ['-t', tagSha] : []), ...buildArgs, ctx], { cwd: root, label: `镜像 ${tag}` });
        const inspect = spawnSync('docker', ['image', 'inspect', '--format', '{{index .RepoDigests 0}}', tag], { encoding: 'utf8' });
        images.push({
          profile,
          tag,
          tagSha,
          digest: inspect.status === 0 ? inspect.stdout.trim() || null : null,
          context: `${profile}-image/`,
        });
        // 镜像上下文不进清单（体积大且可由产物复现），构建完即删
        rmSync(ctx, { recursive: true, force: true });
      }
    }

    // 必需文件预检（不依赖清单）：站点缺 404/200/sitemap 即视为不完整
    for (const { profile, cwd, form } of built) {
      if (form.gates.includes('site')) {
        for (const name of SITE_REQUIRED) {
          if (!existsSync(join(cwd, form.dist, name))) die('D', `${profile} 产物缺少 ${name}`);
        }
      }
    }

    const lockfileHash = {};
    for (const { cwd, form } of built) {
      for (const name of ['pnpm-lock.yaml', 'package-lock.json']) {
        const f = join(cwd, name);
        if (existsSync(f)) lockfileHash[`${form.dir}/${name}`] = sha256(readFileSync(f));
      }
    }

    const files = describeFiles(tmpDir, { skip: [ARTIFACTS_FILE, CHECKSUMS_FILE] });
    const libraryFamilies = readLibraryFamilies(root);
    const manifest = {
      schemaVersion: MANIFEST_SCHEMA_VERSION,
      version,
      gitSha: git?.gitSha ?? null,
      gitDirty: git ? git.gitDirty : null,
      production: !nonProduction,
      environment,
      seoOrigin: readSeoOrigin(root, selected),
      scaffoldVersion: projectManifest.scaffoldVersion ?? null,
      manifestSchemaVersion: projectManifest.schemaVersion ?? null,
      profiles,
      libraryVersions: readLibraryVersions(root),
      // 实际安装的 @weave-spark/* 按 weaveFamily 聚合的版本（同族不一致时在 familiesConflict 标注，不静默取一）
      libraryFamilies: libraryFamilies.families,
      familiesConflict: libraryFamilies.conflicts,
      versionFamilies: readVersionFamilies(root),
      toolchain: {
        node: process.version,
        pnpm: toolVersion('pnpm', ['--version']),
        java: toolVersion('java', ['-version']),
        docker: skipDocker ? null : toolVersion('docker', ['--version']),
      },
      lockfileHash,
      builtAt: new Date().toISOString(),
      builder: process.env.CI ? 'ci' : 'local',
      // 平台 tar 未必支持归一化；只在真正归一化后才允许声称更强复现级别
      reproducibility: packages.every((p) => p.normalized) ? 'content-hash+normalized-tar' : 'content-hash',
      packages,
      images,
      database: readDatabase(root),
      files,
    };

    // 一次性写清单 → 校验和（排除清单自身）→ 复读校验
    writeFileSync(join(tmpDir, ARTIFACTS_FILE), serializeManifest(manifest));
    writeFileSync(join(tmpDir, CHECKSUMS_FILE), serializeChecksums(files));
    run(process.execPath, [join(root, 'scripts', 'verify-artifacts.mjs'), '--dir', tmpDir], { cwd: root, label: 'verify-artifacts' });

    commitDir(tmpDir, finalDir);
    if (manifest.production) {
      writeAtomic(
        join(outRoot, CURRENT_FILE),
        `${JSON.stringify({ version, gitSha: manifest.gitSha, builtAt: manifest.builtAt, images }, null, 2)}\n`,
      );
    }
    console.log(
      `[package] 完成：${finalDir}（${manifest.production ? 'production' : 'nonProduction'}，${files.length} 个文件）` +
        (manifest.production ? `；current.json → ${version}` : '；current.json 不变'),
    );
  } catch (e) {
    rmSync(tmpDir, { recursive: true, force: true });
    release?.();
    die(e.stage ?? 'B/D', e.message);
  }
  release?.();
}

/**
 * 封装单一形态：
 *   1. 把该形态产物复制到临时 staging（`<tmp>/<profile>/`），供镜像 READ 与必需文件检查；
 *   2. 从 staging 打 tar.gz（tar 与镜像上下文**严格同源**）。
 * `extra` 为需随之分发的附加文件 `[[目标相对路径, 源文件]]`。
 */
function packForm({ distDir, tmpDir, profile, form, version, extra }) {
  const staging = join(tmpDir, profile);
  mkdirSync(staging, { recursive: true });
  cpSync(distDir, staging, { recursive: true });
  for (const [rel, src] of extra) {
    if (!existsSync(src)) throw new Error(`缺少随包分发的文件：${src}`);
    cpSync(src, join(staging, rel));
  }
  const tarballName = `${form.tarball}-${version}.tar.gz`;
  const packed = packTarGz(staging, join(tmpDir, tarballName));
  return {
    profile,
    name: form.tarball,
    tarball: tarballName,
    bytes: packed.bytes,
    sha256: packed.sha256,
    normalized: packed.normalized,
  };
}

/**
 * `SITE_ORIGIN` 记录：站点 `.env.release` 或环境变量（用于解释 canonical / sitemap 的环境差异）。
 *
 * 目录优先级：环境变量 > 实际打包的站点 profile 对应目录（site-vue → `site/`，site-react → `site-react/`）
 * > 固定回退 `site/` → `site-react/`。两者同时存在时只读本次打包的形态，避免把另一站点的旧域名
 * 记到当前制品上；未显式选择站点形态时才按固定顺序回退。
 */
function readSeoOrigin(root, profiles = []) {
  if (process.env.SITE_ORIGIN) return process.env.SITE_ORIGIN;
  const preferred = [];
  if (profiles.includes('site-vue')) preferred.push('site');
  if (profiles.includes('site-react')) preferred.push('site-react');
  const dirs = [...preferred, ...FORM_DIRS.filter((d) => (d === 'site' || d === 'site-react') && !preferred.includes(d))];
  for (const dir of dirs) {
    const envFile = join(root, dir, '.env.release');
    if (!existsSync(envFile)) continue;
    const m = /^\s*VITE_SITE_ORIGIN\s*=\s*(.+)$/m.exec(readFileSync(envFile, 'utf8'));
    if (m && m[1].trim()) return m[1].trim();
  }
  return null;
}

/** 工程自身依赖的 `@weave-spark/*` 精确版本（可追溯「哪个产物用了哪版组件库」）。 */
function readLibraryVersions(root) {
  const out = {};
  for (const dir of FORM_DIRS) {
    const file = join(root, dir, 'package.json');
    if (!existsSync(file)) continue;
    const pkg = readJson(file);
    for (const [name, ver] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
      if (name.startsWith('@weave-spark/')) out[name] = ver;
    }
  }
  return out;
}

/**
 * 实际安装的 `@weave-spark/*` 按 `weaveFamily` 聚合：`{ <family>: <version> }`。
 * 同族版本不一致时**不静默取一**：families 取排序后最小值（保证确定性），并把全部版本与包名
 * 记入 `conflicts`，由清单的 `familiesConflict` 字段显式暴露。
 */
function readLibraryFamilies(root) {
  const byFamily = new Map(); // family -> Map<version, Set<pkgName>>
  for (const dir of FORM_DIRS) {
    const scopeDir = join(root, dir, 'node_modules', '@weave-spark');
    if (!existsSync(scopeDir)) continue;
    for (const ent of readdirSyncSafe(scopeDir)) {
      // pnpm 的 node_modules/@weave-spark/* 是指向 store 的符号链接，按包名直读 package.json 即可
      if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
      const pkgFile = join(scopeDir, ent.name, 'package.json');
      if (!existsSync(pkgFile)) continue;
      const pkg = readJson(pkgFile);
      if (!pkg.weaveFamily || !pkg.version) continue;
      if (!byFamily.has(pkg.weaveFamily)) byFamily.set(pkg.weaveFamily, new Map());
      const versions = byFamily.get(pkg.weaveFamily);
      if (!versions.has(pkg.version)) versions.set(pkg.version, new Set());
      versions.get(pkg.version).add(ent.name);
    }
  }
  const families = {};
  const conflicts = [];
  for (const family of [...byFamily.keys()].sort()) {
    const versions = byFamily.get(family);
    const sorted = [...versions.keys()].sort();
    families[family] = sorted[0];
    if (sorted.length > 1) {
      conflicts.push({
        family,
        versions: sorted,
        packages: sorted.flatMap((v) => [...versions.get(v)].sort().map((name) => `${name}@${v}`)),
      });
    }
  }
  return { families, conflicts };
}

/** 族版本：工程内若有 `versions.json`（脚手架落位）则记录，否则 `null`（不臆造）。 */
function readVersionFamilies(root) {
  const file = join(root, 'versions.json');
  if (!existsSync(file)) return null;
  try {
    const v = readJson(file);
    return v.families ?? v;
  } catch {
    return null;
  }
}

/** 数据库迁移状态：只读 server 下的迁移文件清单，不连接数据库。 */
function readDatabase(root) {
  const base = join(root, 'server');
  if (!existsSync(base)) return null;
  const migrations = [];
  const walk = (dir) => {
    for (const ent of readdirSyncSafe(dir)) {
      const abs = join(dir, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules' || ent.name === 'build') continue;
        walk(abs);
      } else if (/^V\d+__.+\.sql$/.test(ent.name)) migrations.push(abs.split('\\').join('/').replace(`${root}/`.split('\\').join('/'), ''));
    }
  };
  walk(base);
  return {
    migrations: migrations.sort(),
    // N-1 应用能否运行新 schema 需人工确认；这里是**明确声明**而非推断
    compatibleWithPrevious: 'unknown',
    allowAutoRollback: false,
  };
}

function readdirSyncSafe(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

main();
