#!/usr/bin/env node
/**
 * `check-mobile-source` —— 移动端源码越界门禁（P5 §6.4 第 1 条）。
 *
 * 移动端一次实现要编译到 H5 / 小程序 / RN，源码不得依赖 Web-only 能力：
 *   ms.window         出现 `window` 标识符
 *   ms.document       出现 `document` 标识符
 *   ms.local-storage  出现 `localStorage` / `sessionStorage`
 *   ms.media-query    出现 `@media`
 *   ms.rem-unit       出现 `rem` 长度单位
 *   ms.css-import     import 了 `.css` / `.less` / `.scss`
 *
 * 扫描范围默认 `<工程根>/app/src`；可用 `--root <dir>` 覆盖、`--extra <dir>` 追加
 * （如本地 link 的移动端组件包源码）。测试文件（`*.test.*` / `__tests__` / `e2e`）跳过。
 *
 * 用法：node scripts/check-mobile-source.mjs [--root .] [--extra ../pkgs/x/src] [--json]
 * 退出码：0 通过；1 命中违规；2 扫描目录不存在。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|vue)$/;
const SKIP_DIR = new Set(['node_modules', '.git', 'dist', 'build', '__tests__', 'e2e', 'coverage']);

const RULES = [
  // 标识符类：去掉字符串再匹配，避免文案里的 "window" 误报；
  // 排除对象属性键写法（如小程序 app.config.ts 的 `window: {...}`，它不是浏览器全局）。
  { code: 'ms.window', pattern: /(?<![.\w$'"])window(?![:\w$])/, scope: 'code' },
  { code: 'ms.document', pattern: /(?<![.\w$'"])document(?![:\w$])/, scope: 'code' },
  { code: 'ms.local-storage', pattern: /(?<![.\w$'"])localStorage(?![:\w$])/, scope: 'code' },
  { code: 'ms.session-storage', pattern: /(?<![.\w$'"])sessionStorage(?![:\w$])/, scope: 'code' },
  // 样式/导入类：保留字符串（样式值、import 路径本来就写在字符串里）
  { code: 'ms.media-query', pattern: /@media/, scope: 'text' },
  { code: 'ms.rem-unit', pattern: /\b\d+(?:\.\d+)?rem\b/, scope: 'text' },
  { code: 'ms.css-import', pattern: /(?:from\s+|import\s+)['"][^'"]+\.(css|less|scss|sass)['"]/, scope: 'text' },
];

/** 去掉注释（保留字符串）。 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** 去掉注释与字符串字面量，只留代码骨架。 */
function stripCommentsAndStrings(source) {
  return stripComments(source)
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/`(?:[^`\\]|\\.)*`/g, '``');
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIR.has(entry.name)) walk(full, out);
      continue;
    }
    if (!SOURCE_EXT.test(entry.name)) continue;
    if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(entry.name)) continue;
    out.push(full);
  }
  return out;
}

function findProjectRoot(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, '.scaffold', 'manifest.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}

/**
 * @param {{root?: string, extra?: string[]}} [opts]
 * @returns {{ok: boolean, files: number, findings: {code: string, file: string, line: number}[]}}
 */
export function checkMobileSource(opts = {}) {
  const projectRoot = findProjectRoot(opts.root ?? process.cwd());
  const dirs = [join(projectRoot, 'app', 'src'), ...(opts.extra ?? [])].map((d) => resolve(d));
  const scanned = dirs.filter((d) => existsSync(d) && statSync(d).isDirectory());
  if (!scanned.length) {
    return { ok: false, files: 0, findings: [], error: 'ms.no-source（未找到 app/src 或 --extra 目录）' };
  }

  const findings = [];
  let files = 0;
  for (const dir of scanned) {
    for (const file of walk(dir)) {
      files += 1;
      const raw = readFileSync(file, 'utf8');
      const linesByScope = {
        code: stripCommentsAndStrings(raw).split(/\r?\n/),
        text: stripComments(raw).split(/\r?\n/),
      };
      for (const rule of RULES) {
        linesByScope[rule.scope].forEach((line, index) => {
          if (rule.pattern.test(line)) {
            findings.push({ code: rule.code, file: relative(projectRoot, file), line: index + 1 });
          }
        });
      }
    }
  }
  return { ok: findings.length === 0, files, findings };
}

function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  const opts = { extra: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--root') opts.root = argv[++i];
    else if (argv[i] === '--extra') opts.extra.push(argv[++i]);
  }
  const report = checkMobileSource(opts);
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    if (report.error) console.error(`[check-mobile-source] ${report.error}`);
    for (const f of report.findings) console.error(`  ✗ ${f.code} ${f.file}:${f.line}`);
    if (report.ok) console.log(`[check-mobile-source] 通过 ✓（扫描 ${report.files} 个文件）`);
  }
  process.exit(report.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
