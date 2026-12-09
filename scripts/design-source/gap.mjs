/**
 * 组件缺口闭环（方案 §3.10.7，任务 2.55）。
 *
 * 三件事，全部 provider 无关：
 *   ① 排期字段推导（`suggestedLayer` / `priority` / `targetSource` / `usedInPages`）；
 *   ② `gap-report.json` 生成（**保留人工排期字段**：`status` / `planTaskId` 不因重跑被冲掉）；
 *   ③ 占位组件骨架（`C*` / `headless` 的 `H*`）与 `COMPONENTS.local.md` 收录。
 *
 * 硬约束（由 `check-component-gap` 断言）：
 * - `missing` 且 `targetSource=library` → **只登记、零生成**（平台排期扩契约）；
 * - 占位组件只落工程内 `src/weave-components/{atoms,headless}/`，禁止写 `weave-atomic-*` / `weave-basic-*`；
 * - 占位组件首行标记 `@placeholder gap=<id>`（块注释），与 `gap-report.json` **双向一致**。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { GAP_REPORT_SCHEMA_VERSION } from './normalize.mjs';

export const GAP_REPORT_REL = 'design-source/gap-report.json';
export const GAP_GRACE_REL = '.scaffold/gap-grace.json';
export const LOCAL_COMPONENTS_REL = 'src/weave-components/COMPONENTS.local.md';

/** 占位组件落点（工程内唯一允许位置）。 */
export const PLACEHOLDER_DIRS = { custom: 'src/weave-components/atoms', headless: 'src/weave-components/headless' };

/** 平台包命名：出现这些名字的产物视为越界写入（D17）。 */
const PLATFORM_PKG_RE = /^weave-(atomic|basic)-/;

const PLACEHOLDER_RE = /@placeholder\s+gap=([A-Za-z0-9._-]+)/;

// ---------------------------------------------------------------------------
// ① 排期字段推导
// ---------------------------------------------------------------------------

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function kebab(name) {
  return String(name)
    .replace(/^[WH](?=[A-Z])/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[_\s]+/g, '-')
    .toLowerCase();
}

function pascal(name) {
  return kebab(name)
    .split('-')
    .filter(Boolean)
    .map((s) => s[0].toUpperCase() + s.slice(1))
    .join('');
}

/**
 * 按方案 §3.10.7 ④ 推导落点：≥2 页面/模块复用 → L2；单点 → L1。
 * 不引用 L4/L5（页面与编排层不作缺口落点）。
 */
export function inferSuggestedLayer(usageCount) {
  return usageCount >= 2 ? 'L2' : 'L1';
}

/** P0 = 复用 ≥2 或首屏；P1 = 单页核心流程；P2 = 其余。`isPrimary` 由调用方按页面判断。 */
export function inferPriority(usageCount, isPrimary = false) {
  if (usageCount >= 2 || isPrimary) return 'P0';
  return 'P1';
}

/**
 * 生成缺口 id（稳定：同一设计组件名重复生成不变）。
 * 不同 `targetSource` 用不同前缀，避免与平台排期条目混淆。
 */
export function gapId(mapsTo, targetSource = 'library') {
  const base = kebab(mapsTo);
  if (targetSource === 'custom') return `gap-c-${base}`;
  if (targetSource === 'headless') return `gap-h-${base}`;
  return `gap-lib-${base}`;
}

/** 依据缺口种类推定 `targetSource`：`variant` 恒为 `library`（能上提就上提），`missing` 由调用方指定。 */
function resolveTargetSource(kind, requested) {
  if (kind === 'variant') return 'library';
  return ['library', 'custom', 'headless'].includes(requested) ? requested : 'library';
}

/** 统计某设计组件在哪些页面出现（frame.mapsTo.page → 页面集合）。 */
function pagesOf(node, doc) {
  const frameIds = new Set();
  const parentOf = new Map((doc.nodes ?? []).map((n) => [n?.id, n?.parent]));
  const sectionFrame = new Map((doc.sections ?? []).map((s) => [s?.id, s?.frameId]));
  let cursor = node?.id;
  while (cursor && !frameIds.size) {
    const parent = parentOf.get(cursor);
    if (sectionFrame.has(cursor)) frameIds.add(sectionFrame.get(cursor));
    cursor = parent;
  }
  const pages = new Set();
  for (const frame of doc.frames ?? []) {
    if (frameIds.has(frame?.id) && frame?.mapsTo?.page) pages.add(frame.mapsTo.page);
  }
  return [...pages].sort();
}

// ---------------------------------------------------------------------------
// ② gap-report 生成（保留人工排期字段）
// ---------------------------------------------------------------------------

/** 读取已有报告，按 `id` 建索引（重跑时保留 `status` / `planTaskId` 等人工字段）。 */
export function readGapReport(root) {
  const file = join(resolve(root), GAP_REPORT_REL);
  if (!existsSync(file)) return { schemaVersion: GAP_REPORT_SCHEMA_VERSION, revision: 0, gaps: [] };
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { schemaVersion: GAP_REPORT_SCHEMA_VERSION, revision: 0, gaps: [] };
  }
}

/** 读取警告期配置（`pending` 缺口的宽限期）。 */
export function readGapGrace(root) {
  const file = join(resolve(root), GAP_GRACE_REL);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 由三分类结果生成 `gap-report.json` 内容。
 *
 * 字段来源分三类：
 * - **生成式**（每次按设计源重算）：`kind` / `designName` / `inferredProps` / `usedInPages` / `usageCount` / `evidence`；
 * - **推导式**（首次算，之后保留人工修正）：`suggestedLayer` / `priority` / `suggestedName`；
 * - **人工式**（`--target` 写一次即持久，`status` / `planTaskId` 完全人工）：`targetSource` / `status` / `planTaskId`。
 *
 * @param {object} doc design-source.json
 * @param {object[]} gaps `classifyComponents()` 产出的缺口条目
 * @param {{root?: string, existing?: object, targets?: Record<string, string>}} [options]
 *        `existing` 为既有报告（保留人工字段）；`targets` 为本次显式指定的 `targetSource`（写入报告后持久）
 * @returns {{schemaVersion: string, revision: number, gaps: object[]}}
 */
export function buildGapReport(doc, gaps, options = {}) {
  const existing = new Map((options.existing?.gaps ?? []).map((g) => [g.id, g]));
  /** 既有报告中「按设计名记住的 targetSource」——`--target` 落盘后即成为人工决定 */
  const remembered = new Map(
    (options.existing?.gaps ?? []).filter((g) => g?.designName && g?.targetSource).map((g) => [g.designName, g.targetSource]),
  );
  const out = [];

  for (const gap of gaps ?? []) {
    const pages = pagesOf(
      (doc.nodes ?? []).find((n) => (gap.evidence ?? []).includes(n?.id)),
      doc,
    );
    const usageCount = Math.max(gap.usage ?? 1, gap.usageCount ?? 1, pages.length);
    const targetSource = resolveTargetSource(
      gap.kind,
      options.targets?.[gap.designName] ?? remembered.get(gap.designName),
    );
    const id = gap.kind === 'variant' ? gap.id : gapId(gap.designName, targetSource);
    const prev = existing.get(id) ?? {};
    const suggestedName = prev.suggestedName ?? kebab(gap.designName);
    const layer = prev.suggestedLayer ?? inferSuggestedLayer(usageCount);
    const entry = {
      id,
      kind: gap.kind,
      designName: gap.designName,
      providerId: gap.providerId ?? null,
      inferredProps: gap.inferredProps ?? prev.inferredProps ?? {},
      targetSource,
      suggestedLayer: layer,
      suggestedName,
      // 占位组件名由 targetSource 推导：`custom` → C*，`headless` → H*，`library` → null（零生成）
      componentName: componentNameFor(targetSource, suggestedName),
      usedInPages: pages.length ? pages : prev.usedInPages ?? [],
      usageCount,
      priority: prev.priority ?? inferPriority(usageCount),
      status: prev.status ?? 'pending',
      planTaskId: prev.planTaskId ?? null,
      evidence: gap.evidence ?? [],
    };
    out.push(entry);
  }

  return { schemaVersion: GAP_REPORT_SCHEMA_VERSION, revision: doc?.snapshotRevision ?? 0, gaps: out };
}

/** `library` 缺口不生成代码，故没有工程内组件名。 */
function componentNameFor(targetSource, suggestedName) {
  if (targetSource === 'custom') return `C${pascal(suggestedName)}`;
  if (targetSource === 'headless') return `H${pascal(suggestedName)}`;
  return null;
}

/** 写 `gap-report.json`（内容未变则不写，避免无意义变更）。 */
export function writeGapReport(root, report) {
  const file = join(resolve(root), GAP_REPORT_REL);
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return { changed: false, file };
  mkdirSync(join(resolve(root), 'design-source'), { recursive: true });
  writeFileSync(file, text);
  return { changed: true, file };
}

// ---------------------------------------------------------------------------
// ③ 占位组件骨架
// ---------------------------------------------------------------------------

/** TypeScript 类型表达式：由 `inferredProps` 的运行时类型描述推导。 */
function tsTypeOf(desc) {
  const d = String(desc ?? 'unknown');
  if (/^(string\[\]|array)$/.test(d)) return d === 'array' ? 'unknown[]' : 'string[]';
  if (['string', 'number', 'boolean', 'object', 'unknown'].includes(d)) return d;
  return 'unknown';
}

/**
 * 渲染占位组件源码（`.vue`）。
 * 只用 tokens 变量、不写业务逻辑、props 由 `inferredProps` 推成草稿类型。
 */
export function renderPlaceholder(gap) {
  const props = Object.entries(gap.inferredProps ?? {});
  const propsLines = props.length
    ? props.map(([name, desc]) => `      ${name}?: ${tsTypeOf(desc)};`).join('\n')
    : '      // 设计侧未推导出 props；实现时按需求补充';
  return `/* @placeholder gap=${gap.id} */
<!--
  占位组件：由 \`npm run design:gaps -- --scaffold\` 生成，仅用于让页面可构建、可评审。
  定稿流程：在 ${GAP_REPORT_REL} 补齐实现 → 删除首行 @placeholder 标记 → 本文件由人工接管。
-->
<script setup lang="ts">
/** 从设计实例反推的 props 草稿（\`design-source/gap-report.json\` → inferredProps）。 */
export interface ${gap.componentName}Props {
${propsLines}
}

const props = defineProps<${gap.componentName}Props>();

// 占位无业务逻辑：引用一次 props 以满足「声明即使用」的静态检查
const _props = props;
</script>

<template>
  <div class="w-placeholder" data-placeholder="${gap.id}" :data-props="Object.keys(props).length">
    <slot />
  </div>
</template>

<style scoped>
.w-placeholder {
  display: flex;
  flex-direction: column;
  gap: var(--w-space-4);
  padding: var(--w-space-4);
  border: 1px dashed var(--w-color-border);
  border-radius: var(--w-radius-2);
  color: var(--w-color-text-secondary);
}
</style>
`;
}

/** 占位组件落点（按 `targetSource` 分目录；`library` 返回 null）。 */
export function placeholderPath(gap) {
  const dir = PLACEHOLDER_DIRS[gap.targetSource];
  if (!dir || !gap.componentName) return null;
  return `${dir}/${gap.componentName}.vue`;
}

/**
 * 生成占位组件骨架（只新建，已存在不覆盖 —— 人工接管后重跑不得冲掉实现）。
 *
 * @returns {{written: string[], skipped: string[], registered: string[]}}
 */
export function scaffoldPlaceholders(root, report) {
  const base = resolve(root);
  const written = [];
  const skipped = [];
  const registered = [];

  for (const gap of report?.gaps ?? []) {
    const rel = placeholderPath(gap);
    if (!rel) continue; // library 缺口：只登记、零生成
    const file = join(base, rel);
    if (existsSync(file)) {
      skipped.push(rel);
    } else {
      mkdirSync(join(file, '..'), { recursive: true });
      writeFileSync(file, renderPlaceholder(gap));
      written.push(rel);
    }
    registered.push(gap.id);
  }

  if (registered.length) writeLocalComponents(base, report);
  return { written, skipped, registered };
}

/** `COMPONENTS.local.md`：工程内占位组件收录（平台 COMPONENTS.md 不收工程占位）。 */
export function writeLocalComponents(root, report) {
  const rows = (report?.gaps ?? [])
    .filter((g) => placeholderPath(g))
    .map(
      (g) =>
        `| \`${g.componentName}\` | \`${placeholderPath(g)}\` | \`${g.id}\` | ${g.status}${g.planTaskId ? ` / ${g.planTaskId}` : ''} |`,
    );
  const md = `# 工程内组件清单（占位 / 待定稿）

> 自动生成，请勿手改。由 \`scripts/design-source.mjs gaps --scaffold\` 依 \`${GAP_REPORT_REL}\` 刷新。
> 平台组件清单（\`COMPONENTS.md\`）不收录工程占位；占位定稿后请同步删除对应行的 \`@placeholder\` 标记。

共 ${rows.length} 个占位组件。

| 组件 | 路径 | 缺口 id | 状态 |
|------|------|---------|------|
${rows.join('\n')}
`;
  writeFileSync(join(resolve(root), LOCAL_COMPONENTS_REL), md);
}

// ---------------------------------------------------------------------------
// 门禁消费：扫描工程内占位标记
// ---------------------------------------------------------------------------

function walk(dir, out = [], skipDist = false) {
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules') continue;
      // 工程源码内跳过 `dist`；平台包产物本身就在 `dist` 下，不能跳
      if (skipDist && ent.name === 'dist') continue;
      walk(full, out, skipDist);
    } else if (/\.(vue|ts|tsx|js|mjs|cjs)$/.test(ent.name) && !ent.name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

/**
 * 扫描工程内所有 `@placeholder gap=<id>` 标记（只扫 `src/`，不跟随 `node_modules`）。
 * @returns {{gapId: string, file: string, rel: string}[]}
 */
export function scanPlaceholders(root) {
  const base = resolve(root);
  const out = [];
  for (const file of walk(join(base, 'src'), [], true)) {
    const m = readFileSync(file, 'utf8').match(PLACEHOLDER_RE);
    if (m) out.push({ gapId: m[1], file, rel: relative(base, file) });
  }
  return out;
}

/** 断言平台包内不存在占位标记（D17：占位只落工程内）。 */
export function scanPlatformPlaceholders(root) {
  const base = resolve(root);
  const out = [];
  for (const scope of ['node_modules']) {
    const dir = join(base, scope, '@weave-spark');
    if (!existsSync(dir)) continue;
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isDirectory() || !PLATFORM_PKG_RE.test(ent.name)) continue;
      for (const file of walk(join(dir, ent.name))) {
        const m = readFileSync(file, 'utf8').match(PLACEHOLDER_RE);
        if (m) out.push({ gapId: m[1], rel: relative(base, file) });
      }
    }
  }
  return out;
}

/** 警告期判定：`pending` 缺口必须在 `.scaffold/gap-grace.json` 的期限内（缺配置 → 不在宽限期）。 */
export function inGracePeriod(gap, grace, now = new Date()) {
  const until = grace?.until ?? grace?.gaps?.[gap.id];
  if (!until) return false;
  const ts = Date.parse(until);
  return Number.isFinite(ts) && ts >= now.getTime();
}

export { isObj };
