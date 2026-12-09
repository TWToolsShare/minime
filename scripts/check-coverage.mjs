#!/usr/bin/env node
// 改动面覆盖率门禁：变更文件的行覆盖率不得低于基线（落实 spec/dev-loop.md §8 的「不得下降」纪律）。
// 零依赖、跨平台。脚本位置固定为 <工程根>/scripts/，故路径按脚本位置解析（与 cwd 无关）。
//
// 用法：
//   node scripts/check-coverage.mjs                  # 用 git diff HEAD~1 的改动集比对基线
//   node scripts/check-coverage.mjs --base origin/main
//   node scripts/check-coverage.mjs --update         # 用当前覆盖率刷新基线（.weave/coverage-baseline.json）
//   node scripts/check-coverage.mjs --file <coverage-summary.json>
//   node scripts/check-coverage.mjs --result <test-result-<runId>.json>   # 校验 2.0.0 结果可作覆盖率证据
// 前置：先产出覆盖率报告（默认 frontend/coverage/coverage-summary.json；`pnpm test:coverage`）。
// 退出码：0=通过或跳过（无产物/无基线/无改动）；1=有回归或结果不可用；2=用法错误。
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');

// 路径归一：ROOT 来自 import.meta.url（已解析符号链接，如 macOS /var → /private/var），
// 而覆盖率报告里是 cwd 拼出的绝对路径（未解析）。两侧不归一会出现「改动集非空但一条也对不上」，
// 门禁静默通过。这里对两侧都尽可能取 realpath。
const realOr = (p) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};
const ROOT_REAL = realOr(ROOT);
const EPS = 1e-9;
const arg = (n) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const has = (f) => process.argv.includes(f);

const summaryPath = arg('--file') ? resolve(arg('--file')) : join(ROOT, 'frontend', 'coverage', 'coverage-summary.json');

// --result：覆盖率证据必须来自 test-result 2.0.0（有 runId、非零实际执行）；1.x 或零执行视为无证据。
if (arg('--result')) {
  const rp = resolve(arg('--result'));
  if (!existsSync(rp)) {
    console.error(`[coverage] ✗ 结果文件不存在：${rp}`);
    process.exit(1);
  }
  const r = JSON.parse(readFileSync(rp, 'utf8'));
  const major = String(r.schemaVersion || '').split('.')[0];
  if (major !== '2' || !r.runId) {
    console.error('[coverage] ✗ 结果不是 2.0.0 契约（缺 schemaVersion 2 或 runId）：仅历史可读，不作覆盖率证据。');
    process.exit(1);
  }
  if (!r.summary || !(r.summary.executed > 0)) {
    console.error('[coverage] ✗ 结果的 summary.executed 为 0：没有真实执行，不作覆盖率证据。');
    process.exit(1);
  }
  console.log(`[coverage] 结果证据可用：runId=${r.runId}，executed=${r.summary.executed}`);
}

if (!existsSync(summaryPath)) {
  console.warn(`[coverage] 未找到 ${relative(ROOT, summaryPath)}（先跑 pnpm test:coverage）；跳过。`);
  process.exit(0);
}

const baselinePath = arg('--baseline') ? resolve(arg('--baseline')) : join(ROOT, '.weave', 'coverage-baseline.json');
let baseline = {};
if (existsSync(baselinePath)) {
  try {
    baseline = JSON.parse(readFileSync(baselinePath, 'utf8'));
  } catch {
    baseline = {};
  }
}

const base = arg('--base') || 'HEAD~1';
const g = spawnSync('git', ['-C', ROOT, 'diff', '--name-only', base], { encoding: 'utf8' });
if (g.status !== 0) {
  console.warn(`[coverage] 无法计算改动集（git diff ${base}）；跳过。`);
  process.exit(0);
}
const changed = String(g.stdout)
  .split(/\r?\n/)
  .map((s) => s.trim())
  .filter(Boolean)
  .filter((f) => f.startsWith('frontend/src/') && !/\.(test|spec)\.\w+$/.test(f) && !f.includes('/__tests__/'));
if (changed.length === 0) {
  console.log('[coverage] 无前端源码改动；跳过。');
  process.exit(0);
}

// CI 路径用 --require-baseline 把「无基线」从静默跳过改为硬失败：
// 没有基线时「不得下降」无从判断，跳过等于门禁失效（见 spec/dev-loop.md §8）。
if (has('--require-baseline') && Object.keys(baseline).length === 0) {
  console.error(
    `[coverage] ✗ 未找到覆盖率基线：${relative(ROOT, baselinePath)}。\n` +
      '  首次接入请运行：node scripts/check-coverage.mjs --update，并提交 .weave/coverage-baseline.json。',
  );
  process.exit(1);
}

let summary;
try {
  summary = JSON.parse(readFileSync(summaryPath, 'utf8'));
} catch (e) {
  console.warn(`[coverage] 覆盖率报告解析失败：${e.message}；跳过。`);
  process.exit(0);
}

// vitest(json-summary) 的键为绝对路径 → 归一为「工程根相对的 posix 路径 → 行覆盖 pct」
const pctByRel = new Map();
for (const [k, v] of Object.entries(summary)) {
  if (k === 'total' || !v || !v.lines) continue;
  pctByRel.set(relative(ROOT_REAL, realOr(k)).split(sep).join('/'), v.lines.pct);
}

if (has('--update')) {
  const next = { ...baseline };
  let n = 0;
  for (const f of changed) {
    const pct = pctByRel.get(f);
    if (pct == null) continue;
    next[f] = pct;
    n += 1;
  }
  mkdirSync(dirname(baselinePath), { recursive: true });
  writeFileSync(baselinePath, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`[coverage] 基线已更新：${relative(ROOT, baselinePath)}（本次 ${n} 个变更文件，累计 ${Object.keys(next).length} 条）。`);
  process.exit(0);
}

const problems = [];
for (const f of changed) {
  const pct = pctByRel.get(f);
  if (pct == null) {
    console.warn(`[coverage] 变更文件未出现在覆盖率报告（未被执行）：${f}`);
    continue;
  }
  const prev = baseline[f];
  if (prev != null && pct + EPS < prev) problems.push({ file: f, prev, pct });
}
for (const p of problems) console.error(`[coverage] ✗ 覆盖率下降 ${p.file}：${p.prev}% → ${p.pct}%`);
console.log(`[coverage] 检查 ${changed.length} 个变更文件，回归 ${problems.length} 个。`);
process.exit(problems.length ? 1 : 0);
