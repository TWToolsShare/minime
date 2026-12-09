#!/usr/bin/env node
/**
 * `gen-layout-registry` —— 生成设计器与大屏共用的组件注册表（方案 §3.8.2，任务 2.45a）。
 *
 * 注册表 = 「大屏 L2 包注册表」+「工程内布局件 manifest」+「工程内 L3 展示件（@component 标记）」，
 * 两端各跑一次同一脚本，保证设计器面板与大屏渲染器看到的组件、端口协议、可配属性完全一致。
 *
 * 输入：
 *   --pkg <dir>       大屏 L2 包目录（读 <pkg>/dist/weaveRegistry.json，缺则回退 <pkg>/src/registry.json）
 *   --layouts <file>  工程内布局 manifest（可重复）
 *   --modules <dir>   工程内展示件目录（扫描 @component 标记，可重复）
 *   --out <file>      输出文件
 *   --check           只比对不写盘（CI 用），不一致时退出码 1
 *
 * 输出：`{ schemaVersion, generatedBy, canvas, components: { [key]: { name, layer, layoutKind, category, props, slots, dataShape? } } }`
 *
 * 冲突策略：同名组件来自不同来源且内容不一致 → 直接失败（不静默覆盖）。
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const CATEGORIES = ['container', 'leaf', 'chart', 'module'];

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** 花括号配平（>0 表示还没写完；<0 表示多写了 `}`）。 */
function braceDepth(text) {
  let depth = 0;
  for (const ch of text) {
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
  }
  return depth;
}

/**
 * 从 `@component` 注释块解析展示件元信息。
 *
 * `dataShape` 可写成单行或多行 JSON（值必须能 `JSON.parse`）：
 *
 *     @component
 *     name: regionalRank
 *     dataShape: {"fields":{"value":{"label":"数值","kind":"measure"}}}
 *
 * 解析失败**直接报错**（带上文件与行号）：静默丢弃会让设计器字段映射与 `ld.map-key` 判据悄悄失效。
 */
export function parseComponentMarker(code, source = '') {
  const m = code.match(/@component([\s\S]*?)(?:\*\/|-->)/);
  if (!m) return null;
  const meta = {};
  const raw = {};
  let line = 0;
  let inShape = false;
  let shapeBuf = '';

  const shapeStartLine = () => code.slice(0, m.index).split('\n').length + line + 1;

  for (const text of m[1].split('\n')) {
    line += 1;
    const bare = text.replace(/^\s*\*?\s*/, '');
    if (inShape) {
      shapeBuf += `\n${bare}`;
      if (braceDepth(shapeBuf) <= 0) {
        raw.dataShape = shapeBuf;
        inShape = false;
        shapeBuf = '';
      }
      continue;
    }
    const kv = bare.match(/^([a-zA-Z][\w-]*):\s*(.+?)\s*$/);
    if (!kv) continue;
    if (kv[1] === 'dataShape') {
      const first = kv[2].trim();
      if (braceDepth(first) <= 0) raw.dataShape = first;
      else {
        inShape = true;
        shapeBuf = first;
      }
      continue;
    }
    meta[kv[1]] = kv[2];
  }
  if (inShape) {
    throw new Error(`${source ? `${source}:` : ''}${shapeStartLine()} 行的 dataShape 未闭合（缺少结尾 }）`);
  }
  if (!meta.name) return null;

  let dataShape;
  if (raw.dataShape !== undefined) {
    try {
      dataShape = JSON.parse(raw.dataShape);
    } catch (e) {
      throw new Error(`${source ? `${source}:` : ''}${shapeStartLine()} 行的 dataShape 不是合法 JSON：${e.message}`);
    }
    if (!dataShape || typeof dataShape !== 'object' || Array.isArray(dataShape)) {
      throw new Error(`${source ? `${source}:` : ''}${shapeStartLine()} 行的 dataShape 必须是对象`);
    }
  }

  return {
    name: meta.name,
    description: meta.description ?? '',
    category: meta.category ?? undefined,
    layoutKind: meta.layoutKind ?? undefined,
    // 无 dataShape 时不写该键：保证既有展示件的生成物逐字节不变（遗留兼容，方案 §0-10）
    ...(dataShape ? { dataShape } : {}),
  };
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) walk(full, out);
    else if (/\.(vue|ts)$/.test(ent.name) && !ent.name.endsWith('.d.ts') && !ent.name.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

function pascal(key) {
  return key
    .split(/[-_/]/)
    .filter(Boolean)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1))
    .join('');
}

export function collect(options) {
  const components = {};
  const origin = {};
  const pkgKeys = new Set();
  let canvas = null;

  const add = (key, entry, source) => {
    if (components[key]) {
      const same = JSON.stringify(normalize(components[key])) === JSON.stringify(normalize(entry));
      if (!same) throw new Error(`组件 ${key} 在 ${origin[key]} 与 ${source} 中定义不一致`);
      return;
    }
    components[key] = entry;
    origin[key] = source;
  };

  if (options.pkg) {
    const distFile = join(options.pkg, 'dist', 'weaveRegistry.json');
    const srcFile = join(options.pkg, 'src', 'registry.json');
    const file = existsSync(distFile) ? distFile : srcFile;
    if (!existsSync(file)) throw new Error(`大屏 L2 包注册表缺失：${distFile}（先执行包构建）`);
    const reg = readJson(file);
    canvas = reg.canvas ?? null;
    for (const [key, entry] of Object.entries(reg.components ?? {})) {
      add(key, { layer: 'L2', ...entry }, file);
      pkgKeys.add(key);
    }
  }

  for (const layoutsFile of options.layouts ?? []) {
    // 大屏工程可能与管理端并存（`../screen/...`），只有管理端的工程没有该文件 —— 静默跳过
    if (!existsSync(layoutsFile)) continue;
    const manifest = readJson(layoutsFile);
    for (const [key, entry] of Object.entries(manifest.components ?? {})) {
      // 包内布局件（`file` 以 `@` 开头）以 L2 包注册表为唯一事实源：
      // 工程 manifest 里的同名条目只供 `check-layout-ports` 做端口/存在性校验，不重复进注册表。
      if (pkgKeys.has(key) && typeof entry.file === 'string' && entry.file.startsWith('@')) continue;
      const layer = entry.layer ?? (entry.layoutKind === 'shell' || entry.layoutKind === 'container' ? 'L4' : 'L3');
      add(
        key,
        {
          name: entry.name ?? pascal(key),
          layer,
          layoutKind: entry.layoutKind,
          category: entry.category ?? (entry.layoutKind === 'container' ? 'container' : entry.layoutKind === 'shell' ? 'shell' : 'leaf'),
          props: entry.props ?? {},
          slots: entry.slots ?? {},
          file: entry.file,
        },
        layoutsFile,
      );
    }
  }

  for (const modulesDir of options.modules ?? []) {
    for (const file of walk(modulesDir)) {
      const entryFile = /index\.vue$/.test(file) ? file : null;
      const marker = parseComponentMarker(readFileSync(file, 'utf8'), relative(options.root ?? '.', file));
      if (!marker) continue;
      if (!entryFile) continue;
      const key = marker.name;
      add(
        key,
        {
          name: key.charAt(0).toUpperCase() + key.slice(1),
          layer: 'L3',
          layoutKind: marker.layoutKind ?? 'leaf',
          category: marker.category && CATEGORIES.includes(marker.category) ? marker.category : 'module',
          description: marker.description,
          props: {},
          slots: {},
          ...(marker.dataShape ? { dataShape: marker.dataShape } : {}),
          file: relative(options.root ?? '.', entryFile).split('\\').join('/'),
        },
        file,
      );
    }
  }

  const sorted = {};
  for (const key of Object.keys(components).sort()) sorted[key] = normalize(components[key]);
  return { schemaVersion: 1, generatedBy: 'scripts/gen-layout-registry.mjs', canvas, components: sorted };
}

/** 稳定化：固定字段顺序，便于 `--check` 逐字节比对。 */
function normalize(entry) {
  const out = {};
  for (const key of ['name', 'layer', 'layoutKind', 'category', 'description', 'props', 'slots', 'dataShape', 'file']) {
    if (entry[key] !== undefined) out[key] = entry[key];
  }
  return out;
}

export function render(result) {
  return `${JSON.stringify(result, null, 2)}\n`;
}

function main() {
  const argv = process.argv.slice(2);
  const list = (flag) => {
    const out = [];
    argv.forEach((a, i) => {
      if (a === flag && argv[i + 1]) out.push(argv[i + 1]);
    });
    return out;
  };
  const arg = (flag) => list(flag)[0];
  const root = resolve(arg('--root') || process.cwd());
  const out = arg('--out');
  if (!out) {
    console.error('gen-layout-registry: 缺少 --out <file>');
    process.exit(1);
  }

  let result;
  try {
    result = collect({
      root,
      pkg: arg('--pkg') ? resolve(root, arg('--pkg')) : undefined,
      layouts: list('--layouts').map((p) => resolve(root, p)),
      modules: list('--modules').map((p) => resolve(root, p)),
    });
  } catch (e) {
    console.error(`gen-layout-registry: ${e.message}`);
    process.exit(1);
  }

  const target = resolve(root, out);
  const text = render(result);
  if (argv.includes('--check')) {
    if (!existsSync(target)) {
      console.error(`gen-layout-registry: 缺少生成物 ${out}（先执行 gen:registry）`);
      process.exit(1);
    }
    if (readFileSync(target, 'utf8') !== text) {
      console.error(`gen-layout-registry: ${out} 与当前组件不一致（重新执行 gen:registry）`);
      process.exit(1);
    }
    console.log(`gen-layout-registry: ok（${Object.keys(result.components).length} 个组件）`);
    return;
  }

  writeFileSync(target, text);
  console.log(`gen-layout-registry: 写入 ${out}（${Object.keys(result.components).length} 个组件，画布 ${result.canvas ?? '未声明'}）`);
}

if (process.argv[1] && process.argv[1].endsWith('gen-layout-registry.mjs')) main();
