#!/usr/bin/env node
/**
 * `verify-artifacts` —— 清单 ↔ 文件 ↔ 哈希 ↔ 必需文件自检（方案 §3.12.2 阶段 D 的复读校验）。
 *
 * 判据（规则码前缀 `af.*`）：
 *   af.missing-dir         产物目录不存在
 *   af.bad-manifest        `artifacts.json` 缺失 / 非法 JSON / schemaVersion 不符
 *   af.non-production      目录名是正式版本但清单 `production=false`（或反之）
 *   af.dirty-production    `production=true` 却 `gitDirty=true` 或缺 gitSha（D20 硬门）
 *   af.file-missing        清单列出的文件不存在
 *   af.file-extra          目录里有清单未列出的文件（版本目录必须自洽）
 *   af.hash-mismatch       文件大小或 sha256 与清单不符
 *   af.self-reference      清单把 `artifacts.json` / `checksums.txt` 列进 `files[]`
 *   af.checksums-mismatch  `checksums.txt` 与清单不一致（行集合 / 哈希）
 *   af.missing-required    站点形态缺少必需文件（index / 404 / 200 / csr-fallback / sitemap / robots）
 *   af.version-mismatch    目录名与清单 `version` 不一致
 *
 * 用法：node scripts/verify-artifacts.mjs [--dir <dist-artifacts/<version>>] [--json]
 * 退出码：0 = 通过；1 = 有违规。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

import {
  ARTIFACTS_FILE,
  CHECKSUMS_FILE,
  CURRENT_FILE,
  SITE_REQUIRED,
  describeFiles,
  safeResolve,
} from './package-lib.mjs';

const SCHEMA = '1.0.0';

/**
 * 校验一个产物目录。
 * @returns {Array<{code: string, path: string, message: string}>}
 */
export function verifyArtifacts(dir) {
  const out = [];
  const push = (code, path, message) => out.push({ code, path, message });

  if (!existsSync(dir)) {
    push('af.missing-dir', dir, '产物目录不存在');
    return out;
  }
  const manifestFile = join(dir, ARTIFACTS_FILE);
  if (!existsSync(manifestFile)) {
    push('af.bad-manifest', ARTIFACTS_FILE, '缺少 artifacts.json（清单必须在封装阶段最后一次性写入）');
    return out;
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  } catch (e) {
    push('af.bad-manifest', ARTIFACTS_FILE, `artifacts.json 不是合法 JSON：${e.message}`);
    return out;
  }
  if (manifest.schemaVersion !== SCHEMA) {
    push('af.bad-manifest', ARTIFACTS_FILE, `schemaVersion 必须为 ${SCHEMA}（实际 ${manifest.schemaVersion}）`);
  }

  // 目录名 ↔ 版本 ↔ production 三者一致。
  // 打包期在途目录带 `.tmp-<pid>` 后缀（整体 rename 前先自校验），比较前先剥掉该后缀。
  const dirName = basename(dir).replace(/\.tmp-\d+$/, '');
  if (dirName !== manifest.version && !dirName.startsWith(`${manifest.version}-dev-`)) {
    push('af.version-mismatch', dirName, `目录名与清单 version「${manifest.version}」不一致`);
  }
  const devDir = dirName.includes('-dev-');
  if (devDir && manifest.production) {
    push('af.non-production', dirName, '调试目录（-dev-）不得标记 production=true');
  }
  if (!devDir && manifest.production === false) {
    push('af.non-production', dirName, '正式版本目录不得标记 production=false');
  }
  if (manifest.production && (manifest.gitDirty !== false || !manifest.gitSha)) {
    push('af.dirty-production', ARTIFACTS_FILE, 'production=true 要求 gitDirty=false 且记录 gitSha（D20）');
  }

  const files = Array.isArray(manifest.files) ? manifest.files : [];
  if (!files.length) push('af.bad-manifest', ARTIFACTS_FILE, 'files[] 为空');
  for (const f of files) {
    if (f.path === ARTIFACTS_FILE || f.path === CHECKSUMS_FILE) {
      push('af.self-reference', f.path, 'files[] 不得包含清单自身或 checksums.txt');
      continue;
    }
    if (!safeResolve(dir, f.path)) push('af.file-missing', f.path, '清单路径非法（绝对路径或越界）');
  }

  // 目录实际内容 ↔ 清单（排除清单自身与校验和）
  const actual = describeFiles(dir, { skip: [ARTIFACTS_FILE, CHECKSUMS_FILE] });
  const actualMap = new Map(actual.map((f) => [f.path, f]));
  const listedMap = new Map(files.filter((f) => f.path !== ARTIFACTS_FILE && f.path !== CHECKSUMS_FILE).map((f) => [f.path, f]));
  for (const [path, f] of listedMap) {
    const real = actualMap.get(path);
    if (!real) {
      push('af.file-missing', path, '清单列出的文件不存在');
    } else if (real.sha256 !== f.sha256 || real.size !== f.size) {
      push('af.hash-mismatch', path, `文件与清单不一致（清单 ${f.size}B/${f.sha256.slice(0, 12)}… ，实际 ${real.size}B/${real.sha256.slice(0, 12)}…）`);
    }
  }
  for (const path of actualMap.keys()) {
    if (!listedMap.has(path)) push('af.file-extra', path, '文件未列入清单（版本目录必须自洽）');
  }

  // checksums.txt ↔ 清单
  const checksumsFile = join(dir, CHECKSUMS_FILE);
  if (!existsSync(checksumsFile)) {
    push('af.bad-manifest', CHECKSUMS_FILE, '缺少 checksums.txt');
  } else {
    const lines = readFileSync(checksumsFile, 'utf8').split('\n').filter(Boolean);
    const parsed = new Map();
    for (const line of lines) {
      const m = /^([0-9a-f]{64})\s{2}(.+)$/.exec(line);
      if (!m) {
        push('af.checksums-mismatch', CHECKSUMS_FILE, `无法解析的行：${line.slice(0, 80)}`);
        continue;
      }
      parsed.set(m[2], m[1]);
    }
    if (parsed.has(ARTIFACTS_FILE)) push('af.self-reference', CHECKSUMS_FILE, 'checksums.txt 不得包含 artifacts.json 自身');
    for (const [path, entry] of listedMap) {
      if (!parsed.has(path)) push('af.checksums-mismatch', CHECKSUMS_FILE, `缺少 ${path} 的校验和`);
      else if (parsed.get(path) !== entry.sha256) push('af.checksums-mismatch', path, 'checksums.txt 与清单哈希不一致');
    }
    for (const path of parsed.keys()) {
      if (!listedMap.has(path) && path !== ARTIFACTS_FILE) push('af.checksums-mismatch', CHECKSUMS_FILE, `多出未入清单的条目 ${path}`);
    }
  }

  // 站点形态必需文件
  const sitePkg = (manifest.packages ?? []).filter((p) => p.profile?.startsWith('site'));
  for (const pkg of sitePkg) {
    const staged = join(dir, pkg.profile);
    if (!existsSync(staged)) continue; // 未产镜像上下文时不要求
    for (const name of SITE_REQUIRED) {
      if (!existsSync(join(staged, name))) push('af.missing-required', `${pkg.profile}/${name}`, '站点产物缺少必需文件（404 必须真实、CSR 回退需清单）');
    }
  }

  return out;
}

function findProjectRoot(start) {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, '.scaffold', 'manifest.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--dir');
  const root = resolve(argv.includes('--root') ? argv[argv.indexOf('--root') + 1] : findProjectRoot(process.cwd()));
  const outRoot = resolve(argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : join(root, 'dist-artifacts'));
  let dir;
  if (i >= 0) dir = resolve(argv[i + 1]);
  else {
    // 默认校验 current.json 指向的版本目录；无指针时退化为 --out 下唯一目录
    const current = join(outRoot, CURRENT_FILE);
    if (existsSync(current)) {
      const version = JSON.parse(readFileSync(current, 'utf8')).version;
      dir = join(outRoot, version);
    } else {
      const dirs = existsSync(outRoot)
        ? readdirSync(outRoot, { withFileTypes: true })
            .filter((e) => e.isDirectory() && !/\.tmp-\d+$/.test(e.name))
            .map((e) => e.name)
        : [];
      if (dirs.length !== 1) {
        console.error(`verify-artifacts: 无法确定产物目录（${outRoot} 下 ${dirs.length} 个目录且无 ${CURRENT_FILE}），请用 --dir 指定`);
        process.exit(1);
      }
      dir = join(outRoot, dirs[0]);
    }
  }
  const violations = verifyArtifacts(dir);
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ok: violations.length === 0, dir, violations }, null, 2));
  } else if (!violations.length) {
    console.log(`verify-artifacts: ok（${dir}）`);
  } else {
    console.error(`verify-artifacts: ${violations.length} 个违规`);
    for (const v of violations) console.error(`  [${v.code}] ${v.path} — ${v.message}`);
  }
  process.exit(violations.length === 0 ? 0 : 1);
}

if (process.argv[1] && process.argv[1].endsWith('verify-artifacts.mjs')) main();
