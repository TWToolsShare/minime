#!/usr/bin/env node
/**
 * `check-mobile-budget` —— 移动端三端产物体积预算（P5 §6.4 第 3 条）。
 *
 * 与 Web 形态的 `check-bundle-size` 同思路（首次实测写基线、之后只降不升），
 * 但独立键位，避免 Web 形态与移动端产物互相污染：
 *   `.scaffold/budgets.json#mobile.<target> = { jsGzipKb, largestJsGzipKb }`
 *
 * 产物目录约定（与模板 `config/<target>.ts` 的 outputRoot 一致）：
 *   h5    → app/dist/h5
 *   weapp → app/dist/weapp
 *   rn    → app/dist/rn
 *
 * 规则码：
 *   mb.bad-config       budgets.json 不可解析
 *   mb.no-dist          指定目标无产物（仅 --require 的目标算失败）
 *   mb.budget-exceeded  gzip 总量或最大单文件超基线
 *
 * 用法：node scripts/check-mobile-budget.mjs [--root .] [--target h5,weapp,rn] [--require h5,weapp] [--init] [--json]
 * 退出码：0 通过；1 超限；2 配置错误。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const BUDGET_KEYS = ['jsGzipKb', 'largestJsGzipKb'];
const TARGETS = ['h5', 'weapp', 'rn'];

function findProjectRoot(start) {
  let dir = resolve(start ?? process.cwd());
  for (;;) {
    if (existsSync(join(dir, '.scaffold', 'manifest.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start ?? process.cwd());
    dir = parent;
  }
}

function walkJs(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkJs(full, out);
    // RN 的产物是 `index.bundle`（无 .js 后缀），须一并纳入统计。
    else if (entry.isFile() && /\.(js|mjs|cjs|bundle)$/.test(entry.name)) out.push(full);
  }
  return out;
}

/** 目标产物目录（RN 的 bundle 也落在 dist/rn）。 */
function distOf(projectRoot, target) {
  return join(projectRoot, 'app', 'dist', target);
}

function measureDir(dir) {
  const files = walkJs(dir);
  if (!files.length) return null;
  let total = 0;
  let largest = 0;
  for (const file of files) {
    const size = gzipSync(readFileSync(file)).length / 1024;
    total += size;
    if (size > largest) largest = size;
  }
  return { jsGzipKb: Number(total.toFixed(1)), largestJsGzipKb: Number(largest.toFixed(1)), files: files.length };
}

export function checkMobileBudget(opts = {}) {
  const projectRoot = findProjectRoot(opts.root);
  const targets = (opts.targets ?? TARGETS).filter((t) => TARGETS.includes(t));
  const required = new Set(opts.required ?? []);
  const budgetsPath = join(projectRoot, '.scaffold', 'budgets.json');

  let budgets = {};
  if (existsSync(budgetsPath)) {
    try {
      budgets = JSON.parse(readFileSync(budgetsPath, 'utf8'));
    } catch (error) {
      return { ok: false, findings: [{ code: 'mb.bad-config', detail: String(error.message ?? error) }] };
    }
  }
  budgets.mobile = budgets.mobile ?? {};

  const findings = [];
  const measured = {};
  let wrote = false;

  for (const target of targets) {
    const dist = distOf(projectRoot, target);
    const size = existsSync(dist) ? measureDir(dist) : null;
    if (!size) {
      measured[target] = null;
      if (required.has(target)) findings.push({ code: 'mb.no-dist', target, detail: dist });
      continue;
    }
    measured[target] = size;
    const baseline = budgets.mobile[target];
    if (!baseline || opts.init) {
      budgets.mobile[target] = { jsGzipKb: size.jsGzipKb, largestJsGzipKb: size.largestJsGzipKb };
      wrote = true;
      continue;
    }
    for (const key of BUDGET_KEYS) {
      const limit = Number(baseline[key]);
      if (!Number.isFinite(limit)) {
        findings.push({ code: 'mb.bad-config', target, detail: `基线缺少数值键 ${key}` });
        continue;
      }
      if (size[key] > limit) {
        findings.push({ code: 'mb.budget-exceeded', target, detail: `${key} 实测 ${size[key]} > 基线 ${limit}` });
      }
    }
  }

  if (wrote) {
    mkdirSync(dirname(budgetsPath), { recursive: true });
    writeFileSync(budgetsPath, `${JSON.stringify(budgets, null, 2)}\n`);
  }

  return { ok: findings.length === 0, projectRoot, measured, wroteBaseline: wrote, findings };
}

function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--root') opts.root = argv[++i];
    else if (a === '--target') opts.targets = String(argv[++i]).split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--require') opts.required = String(argv[++i]).split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--init') opts.init = true;
  }
  const report = checkMobileBudget(opts);
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const f of report.findings) {
      console.error(`  ✗ ${f.code}${f.target ? ` [${f.target}]` : ''}${f.detail ? `：${f.detail}` : ''}`);
    }
    const parts = Object.entries(report.measured)
      .map(([t, m]) => `${t}=${m ? `${m.jsGzipKb}KB` : 'skip'}`)
      .join(' ');
    if (report.ok) console.log(`[check-mobile-budget] 通过 ✓（${parts}）${report.wroteBaseline ? ' 已写基线' : ''}`);
  }
  process.exit(report.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
