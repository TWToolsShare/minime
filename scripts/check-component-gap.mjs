#!/usr/bin/env node
/**
 * `check-component-gap` —— 组件缺口闭环门禁（方案 §3.9 / §3.10.7，任务 2.55）。
 *
 * 判据（规则码前缀 `cg.*`）：
 *   ① 代码中有 `@placeholder gap=<id>` 但 `gap-report.json` 无对应条目 → **失败**（`cg.placeholder-orphan`）；
 *   ② 缺口条目声明了占位组件但代码里没有该标记 → **失败**（`cg.placeholder-missing`，双向一致）；
 *   ③ `missing` 且 `targetSource=library` → 不得产出任何组件代码（`cg.library-code`）；
 *   ④ 占位组件只允许落在工程内 `C*` / `H*`，平台包内出现占位标记 → **失败**（`cg.platform-placeholder`）；
 *   ⑤ 缺口必须可排期：`planned` 配 `planTaskId`；`pending` 必须在警告期内 → 否则**警告**（`cg.unscheduled`）；
 *   ⑥ `status=done` 后仍残留占位标记 → **失败**（`cg.done-placeholder`）；
 *   ⑦ 结构化字段齐备：`kind` / `suggestedLayer` / `priority` / `targetSource` 合法（`cg.invalid-gap`）；
 *   ⑧ 缺口 id 不得重复（`cg.duplicate`）。
 *
 * 用法：node scripts/check-component-gap.mjs [--root .] [--json] [--strict]
 * 退出码：0 = 通过（警告不阻断）；1 = 有违规。无 `gap-report.json` 且无占位标记 → 直接通过。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  GAP_REPORT_REL,
  inGracePeriod,
  placeholderPath,
  readGapGrace,
  readGapReport,
  scanPlaceholders,
  scanPlatformPlaceholders,
} from './design-source/gap.mjs';

const LAYERS = ['L1', 'L2'];
const PRIORITIES = ['P0', 'P1', 'P2'];
const TARGETS = ['library', 'custom', 'headless'];
const STATUSES = ['pending', 'planned', 'done'];

const asList = (report) => (Array.isArray(report?.gaps) ? report.gaps : []);

/** ⑦ + ⑧ 结构校验。 */
export function checkReportShape(report) {
  const out = [];
  const seen = new Set();
  for (const gap of asList(report)) {
    const at = `${GAP_REPORT_REL}#${gap?.id ?? '?'}`;
    const push = (message) => out.push({ code: 'cg.invalid-gap', path: at, message });
    if (!gap?.id) push('缺口缺 id');
    else if (seen.has(gap.id)) out.push({ code: 'cg.duplicate', path: at, message: `缺口 id 重复：${gap.id}` });
    else seen.add(gap.id);
    if (!['missing', 'variant'].includes(gap?.kind)) push(`kind 非法：${gap?.kind}`);
    if (!TARGETS.includes(gap?.targetSource)) push(`targetSource 非法：${gap?.targetSource}`);
    if (!STATUSES.includes(gap?.status)) push(`status 非法：${gap?.status}`);
    if (gap?.kind === 'missing') {
      if (!LAYERS.includes(gap?.suggestedLayer)) push(`missing 缺口必须有 suggestedLayer（${LAYERS.join(' / ')}）：${gap?.suggestedLayer}`);
      if (!PRIORITIES.includes(gap?.priority)) push(`missing 缺口必须有 priority（${PRIORITIES.join(' / ')}）：${gap?.priority}`);
    }
  }
  return out;
}

/** ③ `library` 缺口零生成：不得有占位标记，也不得已有同名工程内组件。 */
export function checkLibraryNoCode(report, root, placeholders) {
  const out = [];
  const marks = new Set(placeholders.map((p) => p.gapId));
  for (const gap of asList(report)) {
    if (gap?.targetSource !== 'library') continue;
    const at = `${GAP_REPORT_REL}#${gap.id}`;
    if (marks.has(gap.id)) {
      out.push({ code: 'cg.library-code', path: at, message: `library 缺口不得生成占位组件（发现 @placeholder gap=${gap.id}）` });
    }
    if (gap.componentName) {
      out.push({ code: 'cg.library-code', path: at, message: `library 缺口不得声明工程内组件名：${gap.componentName}` });
      for (const dir of ['src/weave-components/atoms', 'src/weave-components/headless']) {
        if (existsSync(join(resolve(root), dir, `${gap.componentName}.vue`))) {
          out.push({ code: 'cg.library-code', path: at, message: `library 缺口对应文件已存在：${dir}/${gap.componentName}.vue` });
        }
      }
    }
  }
  return out;
}

/** ①②⑥ 占位标记 ↔ 缺口条目双向一致。 */
export function checkPlaceholderPairing(report, placeholders) {
  const out = [];
  const gaps = new Map(asList(report).map((g) => [g?.id, g]));

  for (const mark of placeholders) {
    const gap = gaps.get(mark.gapId);
    if (!gap) {
      out.push({ code: 'cg.placeholder-orphan', path: mark.rel, message: `占位标记 gap=${mark.gapId} 在 ${GAP_REPORT_REL} 中无对应条目` });
      continue;
    }
    if (gap.status === 'done') {
      out.push({ code: 'cg.done-placeholder', path: mark.rel, message: `缺口 ${gap.id} 已 done，仍残留占位标记` });
    }
  }

  const marks = new Set(placeholders.map((p) => p.gapId));
  for (const gap of asList(report)) {
    const rel = placeholderPath(gap ?? {});
    if (!rel) continue;
    if (!marks.has(gap.id)) {
      out.push({ code: 'cg.placeholder-missing', path: rel, message: `缺口 ${gap.id} 声明了占位组件 ${gap.componentName}，但代码中无 @placeholder 标记` });
    }
  }
  return out;
}

/** ⑤ 排期状态（警告级，`--strict` 时升级为失败）。 */
export function checkScheduling(report, grace, now = new Date()) {
  const out = [];
  for (const gap of asList(report)) {
    const at = `${GAP_REPORT_REL}#${gap.id}`;
    if (gap.status === 'planned' && !gap.planTaskId) {
      out.push({ code: 'cg.unscheduled', path: at, message: 'status=planned 必须配 planTaskId' });
    }
    if (gap.status === 'pending' && !inGracePeriod(gap, grace, now)) {
      out.push({
        code: 'cg.unscheduled',
        path: at,
        message: `pending 缺口不在警告期内（在 ${'.scaffold/gap-grace.json'} 声明 until，或由 plan-breakdown 回写 planTaskId → planned）`,
      });
    }
  }
  return out;
}

/** ④ 平台包内不得出现占位标记（D17）。 */
export function checkPlatformPlaceholders(root) {
  return scanPlatformPlaceholders(root).map((p) => ({
    code: 'cg.platform-placeholder',
    path: p.rel,
    message: `占位组件不得落平台包（发现 gap=${p.gapId}），只能生成工程内 C* / H*`,
  }));
}

/**
 * 全量检查。
 * @returns {{violations: object[], warnings: object[]}}
 */
export function checkComponentGap(root = resolve(process.cwd()), now = new Date()) {
  const base = resolve(root);
  const placeholders = scanPlaceholders(base);
  const platform = checkPlatformPlaceholders(base);
  const reportFile = join(base, GAP_REPORT_REL);

  if (!existsSync(reportFile)) {
    // 无报告：只能存在「未登记占位」这一种违规
    const violations = placeholders.map((p) => ({
      code: 'cg.placeholder-orphan',
      path: p.rel,
      message: `占位标记 gap=${p.gapId} 存在但无 ${GAP_REPORT_REL}（先跑 npm run design:gaps）`,
    }));
    return { violations: [...violations, ...platform], warnings: [] };
  }

  const report = readGapReport(base);
  const grace = readGapGrace(base);
  const violations = [
    ...checkReportShape(report),
    ...checkLibraryNoCode(report, base, placeholders),
    ...checkPlaceholderPairing(report, placeholders),
    ...platform,
  ];
  const warnings = checkScheduling(report, grace, now);
  return { violations, warnings };
}

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--root');
  const root = resolve(i >= 0 ? argv[i + 1] : process.cwd());
  const { violations, warnings } = checkComponentGap(root);
  const strict = argv.includes('--strict');
  const failed = violations.length > 0 || (strict && warnings.length > 0);

  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ok: !failed, root, violations, warnings }, null, 2));
  } else if (!failed) {
    const wired = existsSync(join(root, GAP_REPORT_REL));
    console.log(
      `check-component-gap: ok（${wired ? GAP_REPORT_REL : '未接入缺口闭环，跳过'}`
        + `${warnings.length ? `；${warnings.length} 条排期警告` : ''}）`,
    );
    for (const w of warnings) console.warn(`  ! [${w.code}] ${w.path} — ${w.message}`);
  } else {
    const all = strict ? [...violations, ...warnings] : violations;
    console.error(`check-component-gap: ${all.length} 个违规`);
    for (const v of all) console.error(`  [${v.code}] ${v.path} — ${v.message}`);
  }
  process.exit(failed ? 1 : 0);
}

if (process.argv[1] && process.argv[1].endsWith('check-component-gap.mjs')) main();
