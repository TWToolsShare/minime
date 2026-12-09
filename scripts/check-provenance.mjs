#!/usr/bin/env node
// 关键口径来源追溯校验（零依赖、跨平台、只读）。
//
//   node scripts/check-provenance.mjs [--json]
//
// 范围：docs/02-design/**/*.md、docs/03-system-design/**/*.md。
// 规则：出现「默认画像 / 默认理解力 / 年级 / 教材版本 / 学科」并给出取值的行，
//       必须带来源标记（PRD / plan / contract / Q-xx / Dxx / § / spec/enums.json）。
// 设计口径：只做行级、保守匹配；待澄清行（含「待澄清 / Q-xx」）与代码块不参与。
// 退出码：0 通过；1 存在问题；2 用法错误。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isDirectRun } from './lib/direct-run.mjs';

const ROOT = process.cwd();
const SCOPES = ['docs/02-design', 'docs/03-system-design'];
// 只校验「带具体取值的默认值」；枚举清单由 check-enums（契约）与技能约束覆盖。
const DEFAULT_RE = /默认(画像|理解力|档位|值)/;
const CONCRETE_VALUE_RE = /(初中|小学|高中|人教版|北师大版|第一章|第二章)/;
const SOURCE_RE = /(PRD|plan|contract|Q-\d+|D\d+|§|spec\/enums\.json)/i;

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) walk(abs, out);
    else if (name.endsWith('.md')) out.push(abs);
  }
  return out;
}

function stripFenced(text) {
  const out = [];
  let fenced = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (!fenced) out.push(line);
  }
  return out;
}

/** 只读校验：返回问题列表。 */
export function checkProvenance(root) {
  const problems = [];
  for (const scope of SCOPES) {
    for (const file of walk(join(root, scope))) {
      const rel = relative(root, file).split('\\').join('/');
      const lines = stripFenced(readFileSync(file, 'utf8'));
      lines.forEach((line, index) => {
        const text = line.trim();
        if (!text || text.startsWith('#') || text.startsWith('>')) return;
        const isDefaultWithValue = DEFAULT_RE.test(text) && CONCRETE_VALUE_RE.test(text);
        if (!isDefaultWithValue) return;
        if (/待澄清|不适用|无此字段|按留空/.test(text)) return;
        if (SOURCE_RE.test(text)) return;
        problems.push(`${rel}:${index + 1} 关键口径缺少来源：${text.slice(0, 80)}`);
      });
    }
  }
  return problems;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法：node scripts/check-provenance.mjs [--json]');
    return;
  }
  if (args.some((arg) => arg !== '--json')) {
    console.error(`未知参数：${args.join(' ')}`);
    process.exit(2);
  }
  const problems = checkProvenance(ROOT);
  if (args.includes('--json')) {
    console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  } else if (problems.length) {
    for (const problem of problems) console.error(`[provenance] ${problem}`);
    console.error(`[provenance] 失败 ${problems.length} 项`);
  } else {
    console.log('[provenance] 关键口径来源齐全');
  }
  process.exit(problems.length ? 1 : 0);
}

if (isDirectRun(import.meta.url)) {
  main();
}
