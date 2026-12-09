/**
 * 打包公共实现（方案 §3.12）：`package.mjs` 与 `verify-artifacts.mjs` 共用，避免两份判定漂移。
 *
 * 约束：
 * - **零运行时依赖**：只用 Node 内置 + 平台 `tar`（经 `spawn`），不引第三方归档库；
 * - **跨平台路径**：所有路径走 `node:path`，产物内路径一律 posix 相对路径；
 * - **不可变**：内容先写 `<out>/<version>.tmp-<pid>/`，全部成功才整体改名为正式版本目录。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

/** 清单文件名（不参与 `files[]`，也不进 `checksums.txt`）。 */
export const ARTIFACTS_FILE = 'artifacts.json';
/** 校验和文件名（不含自身，也不含 `artifacts.json`）。 */
export const CHECKSUMS_FILE = 'checksums.txt';
/** 发布指针文件名。 */
export const CURRENT_FILE = 'current.json';

/** 站点产物必备文件：缺任一项即视为构建不完整（方案 §3.12.4「404 必须真实」）。 */
export const SITE_REQUIRED = ['index.html', '404.html', '200.html', 'csr-fallback.json', 'sitemap.xml', 'robots.txt'];

export function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/** posix 风格相对路径（清单里跨平台一致，避免 Windows 反斜杠进清单）。 */
export function toPosix(p) {
  return p.split(sep).join('/');
}

/** 递归列出目录下所有文件（相对 root 的 posix 路径，按字典序稳定）。 */
export function listFiles(root, dir = '') {
  const abs = join(root, ...dir.split('/').filter(Boolean));
  if (!existsSync(abs)) return [];
  const out = [];
  for (const ent of readdirSync(abs, { withFileTypes: true })) {
    const rel = dir ? `${dir}/${ent.name}` : ent.name;
    if (ent.isDirectory()) out.push(...listFiles(root, rel));
    else if (ent.isFile()) out.push(rel);
  }
  return out.sort();
}

/**
 * 收集目录的清单条目：`{ path, size, sha256 }`。
 * `skip` 用于排除清单自身与校验和文件，避免自指。
 */
export function describeFiles(root, { skip = [] } = {}) {
  const ignored = new Set(skip);
  return listFiles(root)
    .filter((rel) => !ignored.has(rel))
    .map((rel) => {
      const buf = readFileSync(join(root, ...rel.split('/')));
      return { path: rel, size: buf.length, sha256: sha256(buf) };
    });
}

/** 解析 git 状态（`gitDirty` / `gitSha`）；不在 git 仓库内时返回 `null`，由调用方决定是否失败。 */
export function readGitState(cwd) {
  const run = (args) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    return r.status === 0 ? r.stdout.trim() : null;
  };
  const sha = run(['rev-parse', 'HEAD']);
  if (!sha) return null;
  const status = run(['status', '--porcelain']);
  return { gitSha: sha, gitDirty: status === null ? true : status.length > 0 };
}

/** 平台 tar 是否可用（macOS / Linux 自带，Windows 10+ 自带 tar.exe）。 */
export function hasTar() {
  const r = spawnSync('tar', ['--version'], { encoding: 'utf8' });
  return r.status === 0;
}

/**
 * 打 tar.gz 包。**内容哈希可复现**，不宣称 bit-exact（mtime / uid 归一化依赖平台 tar 能力）：
 * 使用 `--sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner`，BSD tar（macOS）不支持
 * 这些选项时回退到最小参数，并把 `normalized` 记为 `false` 写进清单。
 */
export function packTarGz(sourceDir, outFile) {
  mkdirSync(dirname(outFile), { recursive: true });
  const base = ['-czf', outFile, '-C', sourceDir, '.'];
  const normalize = ['--sort=name', '--mtime=@0', '--owner=0', '--group=0', '--numeric-owner'];
  let r = spawnSync('tar', [...normalize, ...base], { encoding: 'utf8' });
  let normalized = true;
  if (r.status !== 0) {
    r = spawnSync('tar', base, { encoding: 'utf8' });
    normalized = false;
  }
  if (r.status !== 0) {
    throw new Error(`tar 打包失败（${outFile}）：${(r.stderr ?? '').trim() || '未知错误'}。请确认平台自带 tar。`);
  }
  return { file: outFile, bytes: statSync(outFile).size, sha256: sha256(readFileSync(outFile)), normalized };
}

/** `<out>` 独占锁：第二个实例直接失败；stale 锁（进程已不存在）自动清理。 */
export function acquireLock(outDir) {
  mkdirSync(outDir, { recursive: true });
  const lockFile = join(outDir, '.pack.lock');
  if (existsSync(lockFile)) {
    let prev = null;
    try {
      prev = JSON.parse(readFileSync(lockFile, 'utf8'));
    } catch {
      prev = null;
    }
    if (prev && typeof prev.pid === 'number' && isAlive(prev.pid)) {
      throw new Error(`打包并发冲突：${lockFile} 已被 pid ${prev.pid}（${prev.startedAt ?? '未知时间'}）持有`);
    }
    rmSync(lockFile, { force: true });
  }
  writeFileSync(lockFile, `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }, null, 2)}\n`);
  return () => rmSync(lockFile, { force: true });
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** 清理上次中断遗留的 `<version>.tmp-*` 目录（锁内调用，保证安全）。 */
export function cleanStaleTmp(outDir) {
  if (!existsSync(outDir)) return [];
  const removed = [];
  for (const name of readdirSync(outDir)) {
    if (!name.includes('.tmp-')) continue;
    rmSync(join(outDir, name), { recursive: true, force: true });
    removed.push(name);
  }
  return removed;
}

/** 原子写（临时文件 + rename），用于 `current.json` 这类单文件指针。 */
export function writeAtomic(file, content) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, content);
  renameSync(tmp, file);
}

/** 目录整体改名落定：`<version>.tmp-<pid>` → `<version>`；目标已存在即失败（不可原地覆盖）。 */
export function commitDir(tmpDir, finalDir) {
  if (existsSync(finalDir)) {
    throw new Error(`版本目录已存在且不可变：${finalDir}（如需重发请提升版本号）`);
  }
  renameSync(tmpDir, finalDir);
}

/** 生成 `artifacts.json` 文本：`files[]` 已排除清单自身与校验和，键顺序固定便于 diff。 */
export function serializeManifest(manifest) {
  const ordered = {
    schemaVersion: manifest.schemaVersion,
    version: manifest.version,
    gitSha: manifest.gitSha,
    gitDirty: manifest.gitDirty,
    production: manifest.production,
    environment: manifest.environment,
    seoOrigin: manifest.seoOrigin,
    scaffoldVersion: manifest.scaffoldVersion,
    manifestSchemaVersion: manifest.manifestSchemaVersion,
    profiles: manifest.profiles,
    libraryVersions: manifest.libraryVersions,
    // 实际安装的 @weave-spark/* 按 weaveFamily 聚合的版本；冲突明细单独成字段
    libraryFamilies: manifest.libraryFamilies,
    familiesConflict: manifest.familiesConflict,
    versionFamilies: manifest.versionFamilies,
    toolchain: manifest.toolchain,
    lockfileHash: manifest.lockfileHash,
    builtAt: manifest.builtAt,
    builder: manifest.builder,
    reproducibility: manifest.reproducibility,
    packages: manifest.packages,
    images: manifest.images,
    database: manifest.database,
    files: manifest.files,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/** `checksums.txt`（sha256sum 格式，`<hash>  <path>`）；跨平台可用 `sha256sum -c` / `shasum -a 256 -c` 校验。 */
export function serializeChecksums(files) {
  return `${files.map((f) => `${f.sha256}  ${f.path}`).join('\n')}\n`;
}

/** 相对路径解析（清单内路径只允许相对、不得越界）。 */
export function safeResolve(root, rel) {
  if (!rel || rel.startsWith('/') || /^[a-zA-Z]:/.test(rel) || rel.includes('..')) return null;
  const abs = resolve(root, ...rel.split('/'));
  const rootAbs = resolve(root);
  return abs === rootAbs || abs.startsWith(rootAbs + sep) ? abs : null;
}

export { relative };
