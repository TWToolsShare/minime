#!/usr/bin/env node
// 生成工程 TDesign 直连护栏：L3 模块 / L4 布局 / L5 页面与根 App 不得出现原生 TDesign 组件标签
// （`<t-xxx>` / `</t-xxx>`）。这些层一律经 W* 原子（L1）使用 TDesign，直连会绕过防腐层，
// 使 UI 库升级/替换全量穿透到业务与布局层。
//
// 用法：
//   node scripts/check-tdesign.mjs               # 以工程根（scripts 的上级）为基准
//   node scripts/check-tdesign.mjs --root <dir>  # 指定工程根
// 退出码：0=无违规；1=存在违规；2=用法/IO 错误
// 跨平台：仅使用 Node 标准库，路径一律经 path API 处理（红线 3/4）。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

// 各形态渲染层根（相对工程根）。不存在的形态自动跳过（生成工程只含所选 profile）。
const FORM_ROOTS = [
  'frontend/src',
  'screen/src',
  'desktop/src/renderer',
  'site/src',
  'site-react/src',
];

// 纳管范围：L3 模块 / L4 布局 / L5 页面 + 根 App。
const SCAN_SUBDIRS = ['weave-components/modules', 'weave-components/layouts', 'weave-components/pages'];
const SCAN_FILES = ['App.vue', 'App.tsx'];
const EXTS = ['.vue', '.ts', '.tsx'];

// 仅当 `t-` 紧跟 `<` 或 `</` 时才算「组件标签」，故 CSS 类名（`class="t-icon"`）、
// 选择器（`.t-head-menu__inner`）、字符串（`'t-layout--with-sider'`）均不会误判。
const TAG_RE = /<\/?t-[A-Za-z][\w-]*/g;

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function toPosix(p) {
  return p.split(/[\\/]/).join('/');
}

function exists(p) {
  return Boolean(statSync(p, { throwIfNoEntry: false }));
}

function collect(dir, acc) {
  if (!exists(dir)) return acc;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
      collect(abs, acc);
    } else if (EXTS.some((e) => ent.name.endsWith(e))) {
      acc.push(abs);
    }
  }
  return acc;
}

function checkFile(abs) {
  const hits = [];
  const lines = readFileSync(abs, 'utf8').split(/\r?\n/);
  lines.forEach((line, index) => {
    TAG_RE.lastIndex = 0;
    let matched = TAG_RE.exec(line);
    while (matched !== null) {
      hits.push({ line: index + 1, tag: matched[0] });
      matched = TAG_RE.exec(line);
    }
  });
  return hits;
}

function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('用法：node scripts/check-tdesign.mjs [--root <工程根>]');
    return;
  }
  const rootArg = argValue('--root');
  const projectRoot = rootArg ? resolve(process.cwd(), rootArg) : resolve(SCRIPT_DIR, '..');
  if (!exists(projectRoot)) {
    console.error(`[tdesign] 失败：工程根不存在（${projectRoot}）`);
    process.exit(2);
  }

  const files = [];
  for (const form of FORM_ROOTS) {
    const srcDir = resolve(projectRoot, ...form.split('/'));
    if (!exists(srcDir)) continue;
    files.push(...SCAN_SUBDIRS.flatMap((rel) => collect(resolve(srcDir, ...rel.split('/')), [])));
    files.push(...SCAN_FILES.map((rel) => resolve(srcDir, rel)).filter((abs) => exists(abs)));
  }
  files.sort();

  let violations = 0;
  for (const abs of files) {
    const hits = checkFile(abs);
    if (hits.length === 0) continue;
    violations += hits.length;
    const rel = toPosix(relative(projectRoot, abs));
    for (const hit of hits) {
      console.error(`[tdesign] ✗ ${rel}:${hit.line} 直连 TDesign 组件标签：${hit.tag}`);
    }
  }

  if (violations === 0) {
    console.log(
      `[tdesign] 通过：${files.length} 个文件无 <t-xxx> 直连（L3/L4/L5 与 App 均只使用 W* 原子）。`
    );
    return;
  }
  console.error(
    `[tdesign] 发现 ${violations} 处直连。请改用对应的 W* 原子组件（见 skill atomic-component-dev 与 architecture-review 3.1 / 4.9 / 5.3）。`
  );
  process.exit(1);
}

main();
