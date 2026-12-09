#!/usr/bin/env node
// 需求澄清项（Q 编号）闭合校验（零依赖、跨平台、只读）。
//
//   node scripts/check-clarifications.mjs [--json]
//
// 校验：
//   1. `docs/01-requirements/**/requirement-clarification.md` 中定义的 Q 编号不重复；
//   2. docs/ 与 contracts/ 中引用的 Q 编号必须在定义集合内；
//   3. 澄清表「待澄清 | N | ...」的计数与定义数一致。
// 退出码：0 通过；1 存在问题；2 用法错误。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isDirectRun } from './lib/direct-run.mjs';

const ROOT = process.cwd();
const Q_ID = /^Q-\d{2,}$/;

function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) walk(abs, exts, out);
    else if (exts.some((ext) => name.endsWith(ext))) out.push(abs);
  }
  return out;
}

/** 只读校验：返回问题列表。 */
export function checkClarifications(root) {
  const problems = [];
  const files = walk(join(root, 'docs', '01-requirements'), ['.md']).filter((f) => f.endsWith('requirement-clarification.md'));
  if (!files.length) {
    return ['未找到 docs/01-requirements/**/requirement-clarification.md（澄清表缺失）'];
  }
  const defined = new Map();
  for (const file of files) {
    const rel = relative(root, file).split('\\').join('/');
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/^###\s+(Q-\d{2,})\b/gm)) {
      if (defined.has(match[1])) problems.push(`${rel}: ${match[1]} 重复定义`);
      else defined.set(match[1], rel);
    }
    const summary = /^\|\s*待澄清\s*\|\s*(\d+)\s*\|/m.exec(text);
    if (summary) {
      const declared = Number(summary[1]);
      const actual = [...text.matchAll(/^###\s+(Q-\d{2,})\b/gm)].length;
      if (declared !== actual) problems.push(`${rel}: 待澄清计数 ${declared} ≠ 定义数 ${actual}`);
    }
  }

  const scopes = ['docs', 'contracts'].flatMap((scope) => walk(join(root, scope), ['.md', '.yaml', '.yml', '.json']));
  for (const file of scopes) {
    const rel = relative(root, file).split('\\').join('/');
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(/\bQ-\d{2,}\b/g)) {
      if (!Q_ID.test(match[0])) continue;
      if (!defined.has(match[0])) problems.push(`${rel}: 引用了未定义的澄清项 ${match[0]}`);
    }
  }
  return [...new Set(problems)];
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法：node scripts/check-clarifications.mjs [--json]');
    return;
  }
  if (args.some((arg) => arg !== '--json')) {
    console.error(`未知参数：${args.join(' ')}`);
    process.exit(2);
  }
  const problems = checkClarifications(ROOT);
  if (args.includes('--json')) {
    console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  } else if (problems.length) {
    for (const problem of problems) console.error(`[clarify] ${problem}`);
    console.error(`[clarify] 失败 ${problems.length} 项`);
  } else {
    console.log('[clarify] 澄清项编号闭合');
  }
  process.exit(problems.length ? 1 : 0);
}

if (isDirectRun(import.meta.url)) {
  main();
}
