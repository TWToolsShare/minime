#!/usr/bin/env node
/**
 * Groovy 静态化检查（C7）：防止"方法引用 → Function/SFunction"在动态类型下变成
 * MethodClosure、直到运行期才抛类型错误。
 *
 * 规则（任一命中即非零退出）：
 *   1. 业务 Groovy 文件出现 `X::getY` 形式的方法引用，但类上无 `@CompileStatic`；
 *   2. 仍在使用 `GUtil.to(...)`（该实现依赖动态代理 handler，静态化后不可用；改用字符串列名）；
 *   3. 使用裸 `saveOrUpdate(...)`（其内部按 id 判新增，而 id 在构造期已生成 → 更新命中 0 行且不报错；
 *      改用 `DbUtil.save(mapper, entity)`，按 `isNew()` 分支）。
 *
 * 扫描范围：`server/**\/src/main/groovy/**\/*.groovy`（相对当前工作目录）。只读，不修改文件。
 *
 * 匹配前先把注释与字符串内容抹成空格（保留换行）：在 javadoc 里解释「为什么不能写 X::getY」
 * 或 SQL 字符串里出现 `::` 都不是违规，按原文匹配会误判；反之字符串里的 `//` 也不能当作注释起点。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

const ROOT = process.cwd();
const SERVER_DIR = join(ROOT, 'server');

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith('.groovy')) out.push(full);
  }
  return out;
}

function isBusinessSource(file) {
  const segments = file.split(sep);
  return segments.includes('main') && segments.includes('groovy');
}

/**
 * 把注释与字符串内容替换成空格（保留换行与其余字符位置），用于规则匹配。
 * 覆盖 `//`、`/* *\/`、`'...'`、`"..."`、`'''...'''`、`"""..."""`。
 */
function stripCommentsAndStrings(text) {
  const out = [];
  let state = 'code';
  let quote = '';
  const blank = (count) => out.push(' '.repeat(count));
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const next = text[i + 1];
    if (state === 'code') {
      if (c === '/' && next === '*') { state = 'block'; blank(2); i += 1; continue; }
      if (c === '/' && next === '/') { state = 'line'; blank(2); i += 1; continue; }
      if ((c === "'" || c === '"') && next === c && text[i + 2] === c) {
        state = 'triple';
        quote = c;
        blank(3);
        i += 2;
        continue;
      }
      if (c === "'" || c === '"') { state = 'string'; quote = c; blank(1); continue; }
      out.push(c);
      continue;
    }
    if (state === 'line') {
      if (c === '\n') { state = 'code'; out.push(c); } else blank(1);
      continue;
    }
    if (state === 'block') {
      if (c === '*' && next === '/') { state = 'code'; blank(2); i += 1; continue; }
      out.push(c === '\n' ? c : ' ');
      continue;
    }
    const closer = state === 'triple' ? quote.repeat(3) : quote;
    if (state === 'string' && c === '\\') { blank(2); i += 1; continue; }
    if (text.startsWith(closer, i)) { state = 'code'; blank(closer.length); i += closer.length - 1; continue; }
    out.push(c === '\n' ? c : ' ');
  }
  return out.join('');
}

const files = walk(SERVER_DIR).filter(isBusinessSource);
const problems = [];
for (const file of files) {
  const code = stripCommentsAndStrings(readFileSync(file, 'utf8'));
  const relative = file.slice(ROOT.length + 1);
  if (/GUtil\.to\s*\(/.test(code)) {
    problems.push(`${relative}: 使用 GUtil.to(...)（改为字符串列名，如 DbUtil.exists(table, "code", value)）`);
  }
  if (/[A-Za-z0-9_]\s*::\s*[A-Za-z0-9_]+/.test(code) && !/@CompileStatic/.test(code)) {
    problems.push(`${relative}: 方法引用出现在非 @CompileStatic 类中（动态类型会变 MethodClosure）`);
  }
  if (/\.saveOrUpdate\s*\(/.test(code)) {
    problems.push(`${relative}: 使用 saveOrUpdate(...)（按 id 判新增会静默丢数据；改用 DbUtil.save(mapper, entity)）`);
  }
}
if (problems.length) {
  console.error(`[check-groovy-static] 失败 ${problems.length} 项：`);
  for (const p of problems) console.error(` - ${p}`);
  process.exit(1);
}
console.log(`[check-groovy-static] OK（${files.length} 个业务 Groovy 文件）`);
