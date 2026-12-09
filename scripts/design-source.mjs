#!/usr/bin/env node
/**
 * 设计源同步 CLI（方案 §3.10，任务 2.5）。
 *
 *   node scripts/design-source.mjs sync [--root .] [--provider manual|figma] [--file-key K]
 *        从 provider 拉快照 → 校验 → 写 `design-source/design-source.json`（中间格式唯一事实源）
 *   node scripts/design-source.mjs spec [--root .] [--check]
 *        单向投影 `design-source.json` → `design-source/spec.json`（可重建、gitignore）
 *   node scripts/design-source.mjs gaps [--root .] [--target <名称>=<library|custom|headless>] [--scaffold] [--check]
 *        三分类 → `design-source/gap-report.json`（保留人工排期字段）；
 *        `--scaffold` 生成工程内占位组件 `C*` / `H*`（`library` 缺口只登记、零生成）
 *
 * 约定：
 * - 中间格式是**生成物**：`design-source.json` 由 sync 写，`spec.json` 由 spec 写，二者都禁止手改；
 * - `gap-report.json` 半生成：结构由 gaps 刷新，`status` / `planTaskId` / `priority` 等排期字段**保留人工值**；
 * - 生成期与 upgrade 一律只读快照，不访问任何设计工具；
 * - provider 凭据只经环境变量注入。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { classifyComponents, DESIGN_SOURCE_SCHEMA_VERSION, validateDesignSource } from './design-source/normalize.mjs';
import { buildGapReport, readGapReport, scaffoldPlaceholders, writeGapReport } from './design-source/gap.mjs';
import { projectSpec, validateSpec } from './design-source/spec.mjs';
import { createProvider, DEFAULT_PROVIDER, listProviders } from './design-source/providers/index.mjs';

export const DESIGN_SOURCE_REL = 'design-source/design-source.json';
const SCRIPT = 'scripts/design-source.mjs';

function arg(argv, flag) {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

function fail(message) {
  console.error(`design-source: ${message}`);
  process.exit(1);
}

function readDoc(root) {
  const file = join(root, DESIGN_SOURCE_REL);
  if (!existsSync(file)) {
    fail(`缺少 ${DESIGN_SOURCE_REL}（先执行 sync，或在 design-source/manual/ 手写快照）`);
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    fail(`${DESIGN_SOURCE_REL} 不是合法 JSON：${e.message}`);
  }
}

/** 从 provider 取快照并写入中间格式。 */
export async function runSync({ root, providerId = DEFAULT_PROVIDER, fileKey }) {
  const projectRoot = resolve(root);
  const provider = createProvider(providerId, { projectRoot, fileKey });
  const snapshot = await provider.fetchSnapshot({ fileKey, rootId: undefined });

  const violations = validateDesignSource(snapshot);
  if (violations.length) {
    console.error(`design-source: 快照校验失败（${violations.length} 项）`);
    for (const v of violations) console.error(`  [${v.code}] ${v.path} — ${v.message}`);
    return { ok: false, violations };
  }

  const file = join(projectRoot, DESIGN_SOURCE_REL);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(
    `design-source: 写入 ${DESIGN_SOURCE_REL}（provider=${snapshot.provider.id}，`
      + `frames=${snapshot.frames.length}，sections=${snapshot.sections.length}，nodes=${snapshot.nodes.length}）`,
  );
  return { ok: true, snapshot };
}

/** 投影 spec.json（`--check` 只比对不写盘）。 */
export function runSpec({ root, check = false }) {
  const projectRoot = resolve(root);
  const doc = readDoc(projectRoot);
  const spec = projectSpec(doc);
  const file = join(projectRoot, 'design-source', 'spec.json');
  const text = `${JSON.stringify(spec, null, 2)}\n`;

  if (check) {
    if (!existsSync(file)) {
      console.error(`design-source: ${'design-source/spec.json'} 缺失（执行 npm run design:spec）`);
      return { ok: false };
    }
    if (readFileSync(file, 'utf8') !== text) {
      console.error('design-source: design-source/spec.json 与 design-source.json 不一致（执行 npm run design:spec）');
      return { ok: false };
    }
    console.log(`design-source: ok（spec 投影一致，${Object.keys(spec.elements).length} 个元素）`);
    return { ok: true, spec };
  }

  writeFileSync(file, text);
  console.log(`design-source: 写入 design-source/spec.json（${Object.keys(spec.elements).length} 个元素，root=${spec.root}）`);
  return { ok: true, spec };
}

/** 组件登记表加载（`weave-contracts` 的 `registry.json`，随包发布，只读）。 */
function loadRegistry(argv, projectRoot) {
  const candidates = [
    arg(argv, '--registry'),
    'node_modules/@weave-spark/weave-contracts/dist/registry.json',
    'node_modules/@weave-spark/weave-contracts/registry.json',
  ].filter(Boolean);
  for (const rel of candidates) {
    const file = resolve(projectRoot, rel);
    if (!existsSync(file)) continue;
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      /* 继续尝试下一个候选 */
    }
  }
  return null;
}

/** 契约查询：注册表缺失时按「全部未命中」处理（所有设计组件都会登记为缺口）。 */
function makeLookup(registry) {
  const map = new Map();
  for (const entry of registry?.components ?? []) {
    const name = entry?.name;
    if (!name) continue;
    map.set(name, { props: entry.props ?? {} });
  }
  return (name) => map.get(name) ?? null;
}

/**
 * 缺口闭环：三分类 → `gap-report.json`，可选生成工程内占位组件。
 *
 * @param {{root: string, registry?: object|null, targets?: Record<string,string>, scaffold?: boolean, check?: boolean}} options
 */
export function runGaps({ root, registry = null, targets = {}, scaffold = false, check = false }) {
  const projectRoot = resolve(root);
  const doc = readDoc(projectRoot);
  const existing = readGapReport(projectRoot);
  const { components, gaps } = classifyComponents(doc, makeLookup(registry));
  const report = buildGapReport(doc, gaps, { existing, targets });
  const text = `${JSON.stringify(report, null, 2)}\n`;
  const file = join(projectRoot, 'design-source', 'gap-report.json');

  if (check) {
    if (!existsSync(file)) {
      console.error('design-source: design-source/gap-report.json 缺失（执行 npm run design:gaps）');
      return { ok: false };
    }
    // 报告里的人工字段（targetSource / status / planTaskId）会被读回参与重算，故重跑结果应与落盘一致
    if (readFileSync(file, 'utf8') !== text) {
      console.error('design-source: design-source/gap-report.json 与 design-source.json 不一致（执行 npm run design:gaps）');
      return { ok: false };
    }
    console.log(`design-source: ok（gap-report 一致，${report.gaps.length} 条缺口）`);
    return { ok: true, report };
  }

  const { changed } = writeGapReport(projectRoot, report);
  console.log(
    `design-source: ${changed ? '写入' : '未变更'} design-source/gap-report.json（`
      + `matched=${components.filter((c) => c.classification === 'matched').length}，`
      + `variant=${components.filter((c) => c.classification === 'variant').length}，`
      + `missing=${components.filter((c) => c.classification === 'missing').length}）`,
  );

  if (scaffold) {
    const { written, skipped } = scaffoldPlaceholders(projectRoot, report);
    const pending = report.gaps.filter((g) => g.status === 'pending').length;
    console.log(
      `design-source: 占位组件 新建 ${written.length} / 已存在跳过 ${skipped.length}；`
        + `library 缺口（只登记、零生成）${report.gaps.filter((g) => g.targetSource === 'library').length} 条`,
    );
    if (pending) console.warn(`design-source: 注意 ${pending} 条缺口 status=pending，需在 .scaffold/gap-grace.json 声明警告期或回写 planTaskId`);
  }
  return { ok: true, report, components };
}

async function main() {
  const argv = process.argv.slice(2);
  const command = argv[0];
  const root = resolve(arg(argv, '--root') || process.cwd());

  if (command === 'sync') {
    const result = await runSync({
      root,
      providerId: arg(argv, '--provider') ?? DEFAULT_PROVIDER,
      fileKey: arg(argv, '--file-key'),
    });
    process.exit(result.ok ? 0 : 1);
  }
  if (command === 'spec') {
    process.exit(runSpec({ root, check: argv.includes('--check') }).ok ? 0 : 1);
  }
  if (command === 'gaps') {
    const targets = {};
    for (let i = 0; i < argv.length; i += 1) {
      if (argv[i] !== '--target') continue;
      const [name, source] = String(argv[i + 1] ?? '').split('=');
      if (name && source) targets[name] = source;
    }
    const result = runGaps({
      root,
      registry: loadRegistry(argv, root),
      targets,
      scaffold: argv.includes('--scaffold'),
      check: argv.includes('--check'),
    });
    process.exit(result.ok ? 0 : 1);
  }
  if (command === 'providers') {
    console.log(`可用 provider：${listProviders().join(' / ')}（schema ${DESIGN_SOURCE_SCHEMA_VERSION}）`);
    return;
  }
  console.log(`用法：node ${SCRIPT} <sync|spec|gaps|providers> [--root <dir>] [--provider <id>] [--check] [--scaffold]`);
  process.exit(command ? 1 : 0);
}

if (process.argv[1] && process.argv[1].endsWith('design-source.mjs')) {
  main().catch((e) => fail(e?.message ?? String(e)));
}
