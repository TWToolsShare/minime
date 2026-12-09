#!/usr/bin/env node
// 产物 CSS 浏览器基线护栏：chrome >= 86 / firefox >= 78（信创现场基线）。
//
// 判定方式：
//   1. 内置规则表（零依赖）——直接扫产物 CSS 文本，命中基线之后才可用的特性即失败；
//   2. 可选 doiuse 深度检查——本仓安装了 postcss + doiuse 时追加逐特性诊断，两者取并集。
//
// 用法：node scripts/check-css-compat.mjs [dir...]
//   默认扫描 `dist/`；仓库级调用可传 `packages`（只取各包 dist / dist-ssr 下的 CSS）。
// 退出码：0 通过；1 命中不兼容特性；2 用法/IO 错误（含未找到任何产物 CSS）。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const BROWSERS = 'chrome >= 86, firefox >= 78';

// 只扫构建产物：路径中必须含 dist / dist-ssr 段
const PRODUCT_DIRS = new Set(['dist', 'dist-ssr']);
const SKIP_DIRS = new Set(['node_modules', '.git', '.aoci']);

/**
 * 基线（Chromium 86 / Firefox 78）之后才可用的 CSS 特性。
 * `since` 写明首次可用版本，便于判断是「必须改」还是「可降级」。
 */
const RULES = [
  { name: ':has()', re: /:has\(/g, since: 'Chrome 105 / Firefox 121' },
  { name: 'aspect-ratio', re: /\baspect-ratio\s*:/g, since: 'Chrome 88 / Firefox 89' },
  { name: ':where()', re: /:where\(/g, since: 'Chrome 88 / Firefox 78' },
  { name: ':is()', re: /:is\(/g, since: 'Chrome 88 / Firefox 78' },
  { name: 'color-mix()', re: /color-mix\(/g, since: 'Chrome 111 / Firefox 113' },
  { name: 'dvh/svh/lvh', re: /\b(?:dvh|svh|lvh)\b/g, since: 'Chrome 108 / Firefox 101' },
  { name: 'inset 简写', re: /\binset\s*:/g, since: 'Chrome 87 / Firefox 66' },
  { name: '@container', re: /@container\b/g, since: 'Chrome 105 / Firefox 110' },
  { name: '@layer', re: /@layer\b/g, since: 'Chrome 99 / Firefox 97' },
  { name: 'overflow: clip', re: /overflow\s*:\s*clip\b/g, since: 'Chrome 90 / Firefox 81' },
  { name: 'accent-color', re: /\baccent-color\s*:/g, since: 'Chrome 93 / Firefox 92' },
  { name: 'subgrid', re: /grid-template-[a-z-]+\s*:[^;{}]*\bsubgrid\b/g, since: 'Chrome 117 / Firefox 71' },
];

const toPosix = (p) => p.split(sep).join('/');

function walk(dir, acc) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(abs, acc);
    } else if (extname(entry.name) === '.css') {
      acc.push(abs);
    }
  }
  return acc;
}

function collectFiles(roots) {
  const files = [];
  for (const root of roots) {
    if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
      console.error(`[css-compat] 目录不存在：${root}`);
      process.exit(2);
    }
    for (const file of walk(root, [])) {
      const segments = toPosix(relative(root, file)).split('/');
      if (segments.some((s) => PRODUCT_DIRS.has(s))) files.push(file);
    }
  }
  return files;
}

function scanBuiltin(files) {
  const hits = [];
  for (const file of files) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      // 注释行不参与判定（文档里常引用特性名做说明）
      if (/^\s*(?:\/\/|\/\*|\*)/.test(line)) return;
      for (const rule of RULES) {
        rule.re.lastIndex = 0;
        if (rule.re.test(line)) {
          hits.push(`${toPosix(file)}:${index + 1}  ${rule.name}（${rule.since}）`);
        }
      }
    });
  }
  return hits;
}

/** 本仓安装了 postcss + doiuse 时追加做逐特性诊断；未安装则跳过（内置规则表仍生效）。 */
async function scanDoiuse(files) {
  let doiuse;
  let postcss;
  try {
    ({ default: doiuse } = await import('doiuse'));
    ({ default: postcss } = await import('postcss'));
  } catch {
    console.log('[css-compat] 未安装 postcss/doiuse，跳过 doiuse 深度检查（内置规则表已执行）');
    return [];
  }
  const hits = [];
  for (const file of files) {
    const messages = [];
    await postcss([
      doiuse({
        browsers: BROWSERS.split(',').map((s) => s.trim()),
        onFeatureUsage: (usage) => messages.push(`${usage.feature}：${usage.message}`),
      }),
    ]).process(readFileSync(file, 'utf8'), { from: file });
    for (const message of messages) hits.push(`${toPosix(file)}  ${message}`);
  }
  return hits;
}

const roots = process.argv.slice(2).filter((a) => !a.startsWith('-')).map((r) => resolve(r));
const files = collectFiles(roots.length ? roots : [join(SCRIPT_DIR, '..', 'dist')]);

if (files.length === 0) {
  console.error('[css-compat] 未找到产物 CSS（dist/**/*.css）；请先构建再运行。');
  process.exit(2);
}

const hits = [...scanBuiltin(files), ...(await scanDoiuse(files))];

if (hits.length === 0) {
  console.log(`[css-compat] 通过：${files.length} 个 CSS 文件均不高于基线（${BROWSERS}）。`);
  process.exit(0);
}

console.error(`[css-compat] 发现 ${hits.length} 处不高于基线（${BROWSERS}）的 CSS 特性：`);
for (const hit of hits) console.error(`  - ${hit}`);
process.exit(1);
