#!/usr/bin/env node
// 枚举单一来源校验（零依赖、跨平台、只读）。
//
//   node scripts/check-enums.mjs [--strict] [--json]
//
// 事实源：工程根 `spec/enums.json` 的 `enums.{grade,textbook,subject}`。
// 校验范围：`contracts/**/*.yaml|yml` 中属于上述键的 enum 列表。
// 口径：enums.json 为空 → 跳过比对并告警（需求阶段尚未从 PRD 填充）；
//       非空时，契约枚举必须与事实源完全一致（缺失=收窄，多余=越权新增）。
// 退出码：0 通过/跳过；1 不一致；2 用法错误。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isDirectRun } from './lib/direct-run.mjs';

const ROOT = process.cwd();
const ENUM_KEYS = new Set(['grade', 'textbook', 'subject']);

function fail(message, code = 1) {
  console.error(`[enums] ${message}`);
  process.exit(code);
}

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

function parseInlineList(raw) {
  const inner = raw.trim().replace(/^\[/, '').replace(/\]$/, '');
  return inner
    .split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);
}

/** 从 YAML 文本提取 `{ key, values }`，只关心 grade/textbook/subject 的 enum。 */
export function extractYamlEnums(text) {
  const lines = text.split(/\r?\n/);
  const out = [];
  const stack = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = line.match(/^\s*/)[0].length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();

    const keyMatch = /^(\s*)([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!keyMatch) continue;
    const key = keyMatch[2];
    const value = keyMatch[3].trim();
    if (key === 'enum') {
      const owner = [...stack].reverse().find((entry) => entry.indent < indent);
      if (owner && ENUM_KEYS.has(owner.key)) {
        if (value.startsWith('[')) {
          out.push({ key: owner.key, values: parseInlineList(value) });
        } else if (value === '') {
          const values = [];
          let j = i + 1;
          for (; j < lines.length; j += 1) {
            const item = /^(\s*)-\s+(.+)$/.exec(lines[j]);
            if (!item) break;
            if (item[1].length <= indent) break;
            values.push(item[2].trim().replace(/^["']|["']$/g, '').replace(/\s+#.*$/, ''));
          }
          out.push({ key: owner.key, values });
          i = j - 1;
        }
      }
      continue;
    }
    // 行内 flow 映射：`grade: { type: string, enum: [A, B] }`
    if (ENUM_KEYS.has(key) && value.startsWith('{')) {
      const inline = /enum\s*:\s*(\[[^\]]*\])/.exec(value);
      if (inline) out.push({ key, values: parseInlineList(inline[1]) });
      continue;
    }
    if (ENUM_KEYS.has(key) && value.startsWith('[')) {
      out.push({ key, values: parseInlineList(value) });
    }
    if (value === '') stack.push({ key, indent });
  }
  return out;
}

/** 动态模板片段：拼接 / 插值 / 服务端模板语法，不能当作静态枚举值。 */
const DYNAMIC_RE = /(\$\{|\{\{|<%|\+)/;
const isDynamic = (value) => DYNAMIC_RE.test(String(value));

/** 前端常量：`export const PROFILE_GRADES = ['…']`；动态拼接数组整段跳过。 */
export function extractTsEnums(text) {
  const out = [];
  for (const match of text.matchAll(/(?:export\s+)?const\s+([A-Z0-9_]*(?:GRADE|TEXTBOOK|SUBJECT)[A-Z0-9_]*)\s*=\s*\[([\s\S]*?)\]/g)) {
    const token = /GRADE|TEXTBOOK|SUBJECT/.exec(match[1])?.[0];
    if (!token) continue;
    // 展开（...base）或拼接/插值都不是静态枚举全集，跳过避免误判收窄。
    if (isDynamic(match[2]) || match[2].includes('...')) continue;
    const key = token.toLowerCase();
    const values = [...match[2].matchAll(/['"`]([^'"`]+)['"`]/g)].map((item) => item[1]).filter((value) => !isDynamic(value));
    if (values.length) out.push({ key, values });
  }
  return out;
}

/** 取同标签容器的内部 HTML（平衡匹配，避免子元素闭合标签提前截断）。 */
function innerOfTag(text, start, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>|</${tag}\\s*>`, 'gi');
  re.lastIndex = start;
  let depth = 1;
  let match;
  while ((match = re.exec(text))) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) return text.slice(start, match.index);
    } else {
      depth += 1;
    }
  }
  return '';
}

/**
 * 原型 HTML 枚举：`<select id="m-grade">` 选项，以及卡片 / data-enum 形态。
 * 卡片约定：元素 class/id 含 `<key>-card|option|item`（如 grade-card），或显式 `data-enum="grade"`；
 * 覆盖「原型用 div 卡片而非 select」时枚举被收窄却漏检的缺口（B6 P-09）。
 */
export function extractHtmlEnums(text) {
  const out = [];
  for (const match of text.matchAll(/<select[^>]*id=["']([^"']*(?:grade|textbook|subject)[^"']*)["'][^>]*>([\s\S]*?)<\/select>/gi)) {
    const key = /(grade|textbook|subject)/i.exec(match[1])?.[1]?.toLowerCase();
    if (!key) continue;
    const values = [...match[2].matchAll(/<option[^>]*>([^<]+)<\/option>/gi)]
      .map((item) => item[1].trim())
      .filter((value) => value && !isDynamic(value));
    if (values.length) out.push({ key, values });
  }
  const grouped = new Map();
  const add = (key, raw) => {
    const value = String(raw).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (!value || value.length > 30 || isDynamic(value)) return;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(value);
  };
  // data-enum 容器：`<div data-enum="grade"><div data-enum-item>…</div>…</div>`
  for (const match of text.matchAll(/<([a-z0-9-]+)[^>]*\bdata-enum=["'](grade|textbook|subject)["'][^>]*>/gi)) {
    const tag = match[1].toLowerCase();
    const key = match[2].toLowerCase();
    const inner = innerOfTag(text, match.index + match[0].length, tag);
    if (!inner) continue;
    for (const item of inner.matchAll(/<[a-z0-9-]+[^>]*\bdata-enum-item\b[^>]*>([\s\S]*?)<\/[a-z0-9-]+>/gi)) {
      add(key, item[1].replace(/<[^>]+>/g, ' '));
    }
  }
  for (const match of text.matchAll(/<([a-z0-9-]+)[^>]*data-enum=["'](grade|textbook|subject)["'][^>]*>([^<]+)<\/\1>/gi)) {
    add(match[2].toLowerCase(), match[3]);
  }
  // 静态声明：`data-enum-value="grade:一年级"`（动态渲染页面里唯一可静态扫描的锚点）。
  for (const match of text.matchAll(/data-enum-value=["'](grade|textbook|subject)[:=]([^"']+)["']/gi)) {
    add(match[1].toLowerCase(), match[2]);
  }
  for (const match of text.matchAll(
    /<([a-z0-9-]+)[^>]*(?:class|id)=["'][^"']*\b(grade|textbook|subject)(?:[-_]?(?:card|option|item)s?)\b[^"']*["'][^>]*>([^<]+)<\/\1>/gi,
  )) {
    add(match[2].toLowerCase(), match[3]);
  }
  for (const [key, values] of grouped) out.push({ key, values: [...new Set(values)] });
  return out;
}

/** 只读校验：返回 { problems, warnings }，供 CLI 与单测共用。 */
export function checkEnums(root) {
  const problems = [];
  const warnings = [];
  const enumsFile = join(root, 'spec', 'enums.json');
  if (!existsSync(enumsFile)) {
    return { problems: ['缺少 spec/enums.json（枚举单一来源未建立）'], warnings };
  }
  let source;
  try {
    source = JSON.parse(readFileSync(enumsFile, 'utf8'));
  } catch (error) {
    return { problems: [`spec/enums.json 解析失败：${error.message}`], warnings };
  }
  const expected = source.enums && typeof source.enums === 'object' ? source.enums : {};
  // 事实源既支持纯字符串，也支持 `{value,label,...}` 对象项（PRD 填充常带 label/ageRange）。
  const enumValueOf = (item) =>
    item && typeof item === 'object' ? String(item.value ?? item.label ?? '') : String(item ?? '');
  for (const key of ENUM_KEYS) {
    if (Array.isArray(expected[key])) expected[key] = expected[key].map(enumValueOf).filter(Boolean);
  }
  const activeKeys = [...ENUM_KEYS].filter((key) => Array.isArray(expected[key]) && expected[key].length);
  if (!activeKeys.length) warnings.push('spec/enums.json 的 grade/textbook/subject 均为空：跳过比对（需在需求阶段从 PRD 填充）');

  const checkEntries = (entries, rel) => {
    for (const entry of entries) {
      if (!activeKeys.includes(entry.key)) continue;
      const want = expected[entry.key];
      const missing = want.filter((value) => !entry.values.includes(value));
      const extra = entry.values.filter((value) => !want.includes(value));
      if (missing.length) problems.push(`${rel} 的 ${entry.key} 枚举缺少 ${missing.length} 项：${missing.join(' / ')}（收窄）`);
      if (extra.length) problems.push(`${rel} 的 ${entry.key} 枚举多出 ${extra.length} 项：${extra.join(' / ')}（越权新增）`);
    }
  };

  for (const file of walk(join(root, 'contracts'), ['.yaml', '.yml'])) {
    checkEntries(extractYamlEnums(readFileSync(file, 'utf8')), relative(root, file).split('\\').join('/'));
  }
  for (const file of walk(join(root, 'frontend', 'src'), ['.ts', '.tsx', '.js', '.jsx'])) {
    checkEntries(extractTsEnums(readFileSync(file, 'utf8')), relative(root, file).split('\\').join('/'));
  }
  for (const file of walk(join(root, 'docs', '02-design'), ['.html'])) {
    checkEntries(extractHtmlEnums(readFileSync(file, 'utf8')), relative(root, file).split('\\').join('/'));
  }
  return { problems, warnings };
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法：node scripts/check-enums.mjs [--strict] [--json]');
    return;
  }
  if (args.some((arg) => arg !== '--strict' && arg !== '--json')) fail(`未知参数：${args.join(' ')}`, 2);

  const { problems, warnings } = checkEnums(ROOT);
  if (args.includes('--json')) {
    console.log(JSON.stringify({ ok: problems.length === 0, problems, warnings }, null, 2));
  } else {
    for (const warning of warnings) console.warn(`[enums] warn: ${warning}`);
    for (const problem of problems) console.error(`[enums] ${problem}`);
    if (problems.length) console.error(`[enums] 失败 ${problems.length} 项`);
    else console.log('[enums] 枚举一致');
  }
  process.exit(problems.length ? 1 : 0);
}

if (isDirectRun(import.meta.url)) {
  main();
}
