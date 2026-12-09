#!/usr/bin/env node
/**
 * `check-external-sources` —— weave 自有外部源门禁（构建期 + 配置期）。
 *
 * 只治理 weave 自己的出网面：npm / maven / docker 三个制品源 + 显式声明的运行期覆盖开关。
 * 业务镜像（node / mysql / redis / 私有 registry）与第三方地址**不在**本门禁范围，不做枚举。
 *
 * 用法（脚本位于工程 `scripts/`，工程根按脚本位置解析，不依赖 cwd）：
 *   node scripts/check-external-sources.mjs [--phase build|runtime|all] [--probe] [--strict] [--json]
 *   node scripts/check-external-sources.mjs --list
 *   node scripts/check-external-sources.mjs --write-defaults
 *
 * 规则码：
 *   ext.manifest-missing      `.scaffold/external-sources.json` 缺失（旧工程可 --write-defaults 补齐）
 *   ext.unregistered-source   weave 源配置（.npmrc registry / gradle repsyMavenUrl）与登记表不一致
 *   ext.plain-http            已登记运行期源为非 https 且未声明 httpsPreferred（DuckDB 默认源命中）
 *   ext.apt-install           Dockerfile 出现 apt-get / apk add（应改用统一构建镜像）
 *   ext.unreachable           --probe 时 weave 源明确不可解析（网络不通=unknown，仅告警）
 *
 * 口径：默认 warn（退出码 0）；`--strict` 时 error/warn 均非零。离线环境不会因探测失败而阻断。
 */
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');
const MANIFEST_PATH = join(ROOT, '.scaffold', 'external-sources.json');

const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const JSON_OUT = has('--json');
const STRICT = has('--strict');
const PHASE = arg('--phase') || 'all';

// 各端形态源码目录（只用于 runtimeOverrides 的精确 origin 匹配，不做全文 URL 扫描）
const SOURCE_DIRS = ['frontend/src', 'screen/src', 'site/src', 'desktop/src', 'server'];
const CONFIG_FILES = ['.env', '.env.example', 'frontend/.env', 'frontend/.env.example', 'server/.env.example'];

const DEFAULT_DOC = {
  schemaVersion: '1.0.0',
  description: '本工程依赖的 weave 自有制品源与运行期覆盖开关（由 check-external-sources --write-defaults 生成）。',
  policy: { httpsOnly: true, httpAllowlist: [], probeUnknown: 'warn', enforcement: { default: 'warn', ci: 'strict' } },
  sources: [
    {
      id: 'weave-npm',
      kind: 'npm-registry',
      url: 'https://repo.repsy.io/weave-spark/npm/',
      phase: ['build'],
      required: true,
      override: { env: 'SCAFFOLD_NPM_REGISTRY', generatorFlag: '--npm-registry' },
      usedBy: ['frontend/.npmrc', 'screen/.npmrc', 'site/.npmrc', 'desktop/.npmrc'],
    },
    {
      id: 'weave-maven',
      kind: 'maven-repo',
      url: 'https://repo.repsy.io/mvn/weave-spark/maven',
      phase: ['build'],
      required: true,
      override: { gradleProperty: 'repsyMavenUrl', generatorFlag: '--maven-repo' },
      usedBy: ['server/build.gradle'],
    },
    {
      id: 'weave-docker',
      kind: 'docker-registry',
      url: 'https://repo.repsy.io/weave-spark/docker',
      image: 'repo.repsy.io/weave-spark/docker/weave-build:latest',
      phase: ['build'],
      required: true,
      override: { buildArg: 'BUILD_IMAGE', generatorFlag: '--build-image' },
      usedBy: ['deploy/docker/frontend/Dockerfile', 'deploy/docker/server/Dockerfile'],
    },
  ],
  runtimeOverrides: [
    {
      id: 'duckdb-extensions',
      url: 'http://extensions.duckdb.org',
      phase: ['runtime'],
      required: false,
      override: { env: 'DUCKDB_EXTENSION_REPOSITORY', httpsPreferred: 'https://extensions.duckdb.org' },
    },
  ],
};

const findings = [];
const add = (level, code, message, file) => findings.push({ level, code, message, file: file || '' });

function readText(abs) {
  try {
    return readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
}

function walkFiles(absDir, out = []) {
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of entries) {
    if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === 'build' || ent.name === '.git') continue;
    const abs = join(absDir, ent.name);
    if (ent.isDirectory()) walkFiles(abs, out);
    else out.push(abs);
  }
  return out;
}

const originOf = (u) => {
  try {
    return new URL(u).origin;
  } catch {
    return '';
  }
};
const norm = (u) => String(u || '').replace(/\/+$/, '');

function loadManifest() {
  if (!existsSync(MANIFEST_PATH)) {
    add(STRICT ? 'error' : 'warn', 'ext.manifest-missing', `缺少 ${MANIFEST_PATH}（旧工程可先执行 --write-defaults）`);
    return null;
  }
  try {
    return JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
  } catch (e) {
    add('error', 'ext.manifest-missing', `.scaffold/external-sources.json 不可解析：${e.message}`);
    return null;
  }
}

function inPhase(entry) {
  return PHASE === 'all' || (entry.phase || []).includes(PHASE);
}

// --- 静态：weave 自有源配置与登记表一致性 -----------------------------------
function checkConfigConsistency(doc) {
  const npm = doc.sources.find((s) => s.id === 'weave-npm');
  if (npm && inPhase(npm)) {
    const expected = norm(npm.url);
    // 只查生成器会写 .npmrc 的固定位置，避免全仓遍历
    const npmrcs = [
      join(ROOT, '.npmrc'),
      join(ROOT, 'frontend', '.npmrc'),
      join(ROOT, 'screen', '.npmrc'),
      join(ROOT, 'site', '.npmrc'),
      join(ROOT, 'desktop', '.npmrc'),
    ].filter((p) => existsSync(p));
    for (const abs of npmrcs) {
      const text = readText(abs) || '';
      const m = /^\s*@weave-spark:registry\s*=\s*(\S+)\s*$/m.exec(text);
      if (!m) continue;
      if (norm(m[1]) !== expected) {
        add('error', 'ext.unregistered-source', `@weave-spark:registry=${m[1]} 与登记表 ${expected} 不一致`, abs);
      }
    }
  }

  const maven = doc.sources.find((s) => s.id === 'weave-maven');
  if (maven && inPhase(maven)) {
    const gradle = join(ROOT, 'server', 'build.gradle');
    const text = readText(gradle);
    if (text && !text.includes('repsyMavenUrl')) {
      add('warn', 'ext.unregistered-source', 'server/build.gradle 未使用 repsyMavenUrl 覆盖点（内网镜像无法切换）', gradle);
    }
  }
}

// --- 静态：Dockerfile 不得自行 apt 装工具链 ---------------------------------
function checkDockerfiles() {
  if (PHASE === 'runtime') return;
  const dockerRoot = join(ROOT, 'deploy', 'docker');
  for (const abs of walkFiles(dockerRoot)) {
    if (!/Dockerfile(\.|$)/.test(basename(abs))) continue;
    const text = readText(abs) || '';
    if (/^\s*RUN\s+.*\b(apt-get|apk\s+add)\b/m.test(text)) {
      add(
        'error',
        'ext.apt-install',
        'Dockerfile 直接安装系统包；构建工具链应由 weave-build 镜像提供（ARG BUILD_IMAGE）',
        abs,
      );
    }
  }
}

// --- 静态：登记表坐标 ↔ Dockerfile 的 BUILD_IMAGE 缺省值必须一致 ----------------
// 登记表只在 --no-build-image 之外记录完整坐标（含 tag）；旧工程的登记表无 tag 时跳过（不误报）。
function checkBuildImageConsistency(doc) {
  if (PHASE === 'runtime') return;
  const entry = (doc.sources || []).find((s) => s.id === 'weave-docker');
  const registered = String(entry?.image || '');
  if (!registered.includes(':')) return;
  for (const rel of ['deploy/docker/server/Dockerfile', 'deploy/docker/frontend/Dockerfile']) {
    const abs = join(ROOT, rel);
    if (!existsSync(abs)) continue;
    const m = /^ARG\s+BUILD_IMAGE=(.+)$/m.exec(readText(abs) || '');
    if (!m) continue;
    const used = m[1].trim();
    if (used !== registered) {
      add('error', 'ext.build-image-mismatch', `BUILD_IMAGE（${used}）与外部源登记表（${registered}）不一致`, abs);
    }
  }
}

// --- 静态：运行期覆盖源必须显式切换 -----------------------------------------
function checkRuntimeOverrides(doc) {
  const entries = (doc.runtimeOverrides || []).filter(inPhase);
  if (!entries.length) return;
  const files = [];
  for (const rel of CONFIG_FILES) {
    const abs = join(ROOT, rel);
    if (existsSync(abs)) files.push(abs);
  }
  for (const rel of SOURCE_DIRS) walkFiles(join(ROOT, rel), files);

  for (const entry of entries) {
    const origin = originOf(entry.url);
    if (!origin) continue;
    const envName = entry.override?.env || '';
    for (const abs of files) {
      const text = readText(abs);
      if (!text || !text.includes(origin)) continue;
      const body = text
        .split(/\r?\n/)
        .filter((line) => !/^\s*(#|\/\/|\*)/.test(line))
        .join('\n');
      if (!body.includes(origin)) continue;
      const overrideDeclared = envName && body.includes(envName);
      const httpsPreferred = Boolean(entry.override?.httpsPreferred);
      if (!overrideDeclared) {
        add(
          httpsPreferred ? 'warn' : 'error',
          'ext.plain-http',
          `引用 ${origin} 但未通过 ${envName || '覆盖变量'} 切换（${httpsPreferred ? '应改用 httpsPreferred' : 'https 策略禁止'}）`,
          abs,
        );
      }
    }
  }
}

// --- 动态：weave 源可达性（unknown 不失败） ---------------------------------
async function probe(doc) {
  if (!has('--probe')) return;
  const targets = [];
  for (const s of doc.sources || []) {
    if (!inPhase(s) || !s.required) continue;
    targets.push({ id: s.id, url: s.url });
  }
  for (const s of doc.runtimeOverrides || []) {
    if (!inPhase(s) || !s.override?.env) continue;
    const declared = process.env[s.override.env];
    if (declared) targets.push({ id: s.id, url: declared });
  }
  await Promise.all(
    targets.map(async (t) => {
      const url = String(t.url || '');
      if (!url) return;
      try {
        const res = await fetch(url, { method: 'GET', headers: { accept: '*/*' } });
        if (res.status === 404) add('error', 'ext.unreachable', `${t.id} 不可解析（HTTP 404）：${url}`);
        else if (!res.ok) add('warn', 'ext.unreachable', `${t.id} 返回 HTTP ${res.status}：${url}`);
      } catch (e) {
        add('warn', 'ext.unreachable', `${t.id} 无法探测（按 unknown 处理）：${url}（${e.message}）`);
      }
    }),
  );
}

function printList(doc) {
  const rows = [
    ...(doc.sources || []).map((s) => ({ group: 'build', id: s.id, url: s.image || s.url, override: s.override })),
    ...(doc.runtimeOverrides || []).map((s) => ({ group: 'runtime', id: s.id, url: s.url, override: s.override })),
  ];
  console.log('id\tgroup\taddress\toverride');
  for (const r of rows) {
    const ov = r.override ? Object.values(r.override).join(' / ') : '';
    console.log(`${r.id}\t${r.group}\t${r.url || ''}\t${ov}`);
  }
}

function writeDefaults() {
  if (existsSync(MANIFEST_PATH)) {
    console.log(`[check-external-sources] 已存在 ${MANIFEST_PATH}，不覆盖`);
    return true;
  }
  mkdirSync(dirname(MANIFEST_PATH), { recursive: true });
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(DEFAULT_DOC, null, 2)}\n`);
  console.log(`[check-external-sources] 已生成 ${MANIFEST_PATH}`);
  return true;
}

async function main() {
  if (has('--write-defaults')) return writeDefaults() ? 0 : 1;

  const doc = loadManifest();
  if (!doc) {
    // 清单缺失时仍执行 Dockerfile 检查（不依赖清单）
    checkDockerfiles();
  } else {
    if (has('--list')) {
      printList(doc);
      return 0;
    }
    if (PHASE !== 'runtime') checkDockerfiles();
    checkBuildImageConsistency(doc);
    checkConfigConsistency(doc);
    checkRuntimeOverrides(doc);
    await probe(doc);
  }

  const errors = findings.filter((f) => f.level === 'error');
  const warns = findings.filter((f) => f.level === 'warn');

  if (JSON_OUT) {
    console.log(JSON.stringify({ ok: errors.length === 0, errors, warnings: warns }, null, 2));
  } else {
    for (const f of findings) {
      const rel = f.file ? `${f.file.replace(ROOT, '').replace(/^[\\/]/, '')}` : '';
      console.log(`${f.level === 'error' ? '✗' : '!'} ${f.code} ${f.message}${rel ? ` [${rel}]` : ''}`);
    }
    if (!findings.length) console.log('[check-external-sources] OK（weave 自有源与登记表一致）');
  }

  if (errors.length) return 1;
  if (STRICT && warns.length) return 1;
  return 0;
}

main().then((code) => process.exit(code));
