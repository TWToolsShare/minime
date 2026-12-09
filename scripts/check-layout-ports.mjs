#!/usr/bin/env node
/**
 * `check-layout-ports` —— 布局容器与端口协议门禁（方案 §3.6.2 / D26，任务 2.4a）。
 *
 * 校验两件事：
 *   A. 静态源码：manifest 是否完整；container 组件是否零自持 height/overflow/padding/背景；
 *   B. 布局 schema（可选 `--schema`）：shell 不得作子节点、父子组合必须命中父端口 `accepts`、
 *      端口容量、嵌套深度 ≤ 4、组件必须在 manifest 内。
 *
 * 规则码：
 *   lp.manifest-missing    布局目录存在但 manifest.json 缺失/不可解析
 *   lp.manifest-invalid    条目缺 file/name/layoutKind，或 layoutKind / accepts / capacity 非法
 *   lp.file-missing        manifest 登记的 .vue 文件不存在
 *   lp.container-self-style container 源码出现 height/overflow/padding/background
 *   lp.unknown-component   schema 引用了 manifest 中不存在的组件
 *   lp.shell-nested        shell 作为子节点
 *   lp.slot-unknown        schema 使用了父组件未声明的端口
 *   lp.accepts             父子组合不在父端口 accepts 内
 *   lp.capacity            端口子节点数量越界
 *   lp.depth               嵌套深度超过 4
 *
 * 用法：
 *   node scripts/check-layout-ports.mjs [--root <dir>] [--schema <file>]... [--json]
 * 退出码：0 = 通过；1 = 有违规。
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const MAX_DEPTH = 4;
export const LAYOUT_KINDS = ['shell', 'container', 'leaf'];
export const ACCEPT_VALUES = ['container', 'leaf', 'chart', 'module'];

/** container 不允许自持的声明（min-/max-/line-height 不算）。 */
const FORBIDDEN_SELF_STYLE = /(^|[\s;{])(height|overflow|padding|background)(-[a-z-]+)?\s*:/i;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** 读取 manifest.json；返回 { manifest, violations }。 */
export function loadManifest(dir) {
  const file = join(dir, 'manifest.json');
  if (!existsSync(file)) {
    return { manifest: null, violations: [{ code: 'lp.manifest-missing', path: rel(dir), message: '缺少 manifest.json（新增布局组件必须登记 layoutKind 与端口协议）' }] };
  }
  try {
    return { manifest: JSON.parse(readFileSync(file, 'utf8')), violations: [] };
  } catch (e) {
    return { manifest: null, violations: [{ code: 'lp.manifest-missing', path: rel(file), message: `manifest.json 无法解析：${e.message}` }] };
  }
}

/** 校验 manifest 结构；返回 violations。 */
export function validateManifest(manifest, dir) {
  const out = [];
  if (!isObj(manifest) || !isObj(manifest.components) || Object.keys(manifest.components).length === 0) {
    out.push({ code: 'lp.manifest-invalid', path: rel(join(dir, 'manifest.json')), message: 'components 必须是非空对象' });
    return out;
  }
  for (const [key, entry] of Object.entries(manifest.components)) {
    const path = `components.${key}`;
    if (!isObj(entry)) {
      out.push({ code: 'lp.manifest-invalid', path, message: '条目必须是对象' });
      continue;
    }
    for (const field of ['file', 'name', 'layoutKind']) {
      if (typeof entry[field] !== 'string' || !entry[field]) {
        out.push({ code: 'lp.manifest-invalid', path: `${path}.${field}`, message: '必须是非空字符串' });
      }
    }
    if (entry.layoutKind && !LAYOUT_KINDS.includes(entry.layoutKind)) {
      out.push({ code: 'lp.manifest-invalid', path: `${path}.layoutKind`, message: `只能是 ${LAYOUT_KINDS.join('|')}` });
    }
    // shell 可作为根并提供默认端口（如 screen-canvas），但永远不可作为子节点
    if (entry.slots !== undefined) {
      if (!isObj(entry.slots)) {
        out.push({ code: 'lp.manifest-invalid', path: `${path}.slots`, message: '必须是对象' });
      } else {
        for (const [slot, spec] of Object.entries(entry.slots)) {
          out.push(...validateSlotSpec(spec, `${path}.slots.${slot}`));
        }
      }
    }
    // `file` 以 `@` 开头表示布局件来自包（如大屏 `@weave-spark/weave-basic-vue-screen/screen-canvas`），
    // 不在工程内校验文件存在性；工程内自建布局件仍必须是真实存在的相对路径。
    if (typeof entry.file === 'string' && entry.file && !entry.file.startsWith('@') && !existsSync(join(dir, entry.file))) {
      out.push({ code: 'lp.file-missing', path: `${path}.file`, message: `文件不存在：${entry.file}` });
    }
  }
  return out;
}

function validateSlotSpec(spec, path) {
  const out = [];
  if (!isObj(spec)) {
    out.push({ code: 'lp.manifest-invalid', path, message: '端口规格必须是对象' });
    return out;
  }
  if (spec.accepts !== undefined) {
    if (!Array.isArray(spec.accepts) || spec.accepts.length === 0) {
      out.push({ code: 'lp.manifest-invalid', path: `${path}.accepts`, message: '必须是非空数组' });
    } else {
      const seen = new Set();
      for (const v of spec.accepts) {
        if (!ACCEPT_VALUES.includes(v)) out.push({ code: 'lp.manifest-invalid', path: `${path}.accepts`, message: `只能是 ${ACCEPT_VALUES.join('|')}` });
        else if (seen.has(v)) out.push({ code: 'lp.manifest-invalid', path: `${path}.accepts`, message: `重复类别 ${v}` });
        else seen.add(v);
      }
    }
  }
  if (spec.capacity !== undefined) {
    if (!isObj(spec.capacity)) {
      out.push({ code: 'lp.manifest-invalid', path: `${path}.capacity`, message: '必须是对象' });
    } else {
      const { min, max, required } = spec.capacity;
      for (const [k, v] of Object.entries({ min, max })) {
        if (v !== undefined && (!Number.isInteger(v) || v < 0)) {
          out.push({ code: 'lp.manifest-invalid', path: `${path}.capacity.${k}`, message: '必须是非负整数' });
        }
      }
      if (typeof min === 'number' && typeof max === 'number' && min > max) {
        out.push({ code: 'lp.manifest-invalid', path: `${path}.capacity`, message: 'min 不能大于 max' });
      }
      if (required !== undefined && typeof required !== 'boolean') {
        out.push({ code: 'lp.manifest-invalid', path: `${path}.capacity.required`, message: '必须是 boolean' });
      }
    }
  }
  return out;
}

/** 扫描 container 组件源码，禁止自持 height/overflow/padding/背景。 */
export function scanContainerStyle(file) {
  const src = readFileSync(file, 'utf8');
  const styles = [...src.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]).join('\n');
  if (!styles) return [];
  const cleaned = styles.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const out = [];
  for (const raw of cleaned.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('@') || line === '}') continue;
    const m = FORBIDDEN_SELF_STYLE.exec(line);
    if (m) {
      out.push({
        code: 'lp.container-self-style',
        path: rel(file),
        message: `container 不得自持 ${m[2]}（尺寸/滚动/内边距/背景归父级与 tokens）：${line}`,
      });
    }
  }
  return out;
}

/** 组件在布局树中的类别。 */
function categoryOf(entry) {
  if (!entry) return 'leaf';
  if (entry.layoutKind === 'container') return 'container';
  if (entry.layoutKind === 'shell') return 'shell';
  return entry.category || 'leaf';
}

/** 按组件名查找 manifest 条目（支持导出名与键名两种写法）。 */
function findEntry(components, name) {
  if (components[name]) return { key: name, entry: components[name] };
  for (const [key, entry] of Object.entries(components)) {
    if (entry.name === name) return { key, entry };
  }
  return null;
}

/** 校验一份 `LayoutNode` schema。 */
export function validateLayoutTree(schema, manifest) {
  const out = [];
  const components = manifest?.components || {};
  const walk = (node, parent, slotName, depth, path) => {
    if (!isObj(node)) {
      out.push({ code: 'lp.unknown-component', path, message: '节点必须是对象' });
      return;
    }
    const id = typeof node.id === 'string' && node.id ? node.id : path;
    if (depth > MAX_DEPTH) {
      out.push({ code: 'lp.depth', path: `${path}(${id})`, message: `嵌套深度 ${depth} 超过上限 ${MAX_DEPTH}` });
      return;
    }
    const found = findEntry(components, node.component);
    if (!found) {
      out.push({ code: 'lp.unknown-component', path: `${path}(${id})`, message: `组件未在 manifest 登记：${node.component}` });
      return;
    }
    const category = categoryOf(found.entry);

    if (parent) {
      if (category === 'shell') {
        out.push({ code: 'lp.shell-nested', path: `${path}(${id})`, message: `shell 组件 ${node.component} 不能作为子节点` });
        return;
      }
      const parentFound = findEntry(components, parent.component);
      const slotSpec = parentFound?.entry?.slots?.[slotName];
      if (!slotSpec) {
        out.push({ code: 'lp.slot-unknown', path: `${path}(${id})`, message: `父组件 ${parent.component} 未声明端口 ${slotName}` });
      } else {
        const accepts = slotSpec.accepts || ['leaf'];
        if (!accepts.includes(category)) {
          out.push({ code: 'lp.accepts', path: `${path}(${id})`, message: `${parent.component}.${slotName} 不接受 ${category}（accepts=${accepts.join('|')}）` });
        }
      }
    } else if (category !== 'shell') {
      out.push({ code: 'lp.accepts', path: `${path}(${id})`, message: `根节点必须是 shell，实际为 ${category}` });
    }

    const slots = isObj(node.slots) ? node.slots : {};
    for (const [name, children] of Object.entries(slots)) {
      if (!Array.isArray(children)) {
        out.push({ code: 'lp.slot-unknown', path: `${path}(${id}).slots.${name}`, message: '端口值必须是数组' });
        continue;
      }
      const slotSpec = found.entry.slots?.[name] || {};
      const cap = slotSpec.capacity || {};
      const min = Number.isInteger(cap.min) ? cap.min : cap.required ? 1 : 0;
      const max = Number.isInteger(cap.max) ? cap.max : Infinity;
      if (children.length < min) {
        out.push({ code: 'lp.capacity', path: `${path}(${id}).slots.${name}`, message: `子节点 ${children.length} 少于下限 ${min}` });
      }
      if (children.length > max) {
        out.push({ code: 'lp.capacity', path: `${path}(${id}).slots.${name}`, message: `子节点 ${children.length} 超过上限 ${max}` });
      }
      children.forEach((child, i) => walk(child, node, name, depth + 1, `${path}(${id}).slots.${name}[${i}]`));
    }
  };
  walk(schema, null, null, 1, '$');
  return out;
}

/** 工程级检查：扫描 frontend / screen 两个布局目录 + 可选 schema 文件。 */
export function checkProject(root, schemaFiles = []) {
  const dirs = [
    join(root, 'frontend', 'src', 'weave-components', 'layouts'),
    join(root, 'screen', 'src', 'weave-components', 'layouts'),
  ].filter((d) => existsSync(d) && statSync(d).isDirectory());

  const out = [];
  if (dirs.length === 0) {
    return [{ code: 'lp.manifest-missing', path: rel(root), message: '未找到任何布局目录（frontend/…/layouts 或 screen/…/layouts）' }];
  }
  let lastManifest = null;
  for (const dir of dirs) {
    const { manifest, violations } = loadManifest(dir);
    out.push(...violations);
    if (!manifest) continue;
    lastManifest = manifest;
    out.push(...validateManifest(manifest, dir));
    for (const entry of Object.values(manifest.components || {})) {
      if (!isObj(entry) || entry.layoutKind !== 'container' || typeof entry.file !== 'string') continue;
      const file = join(dir, entry.file);
      if (existsSync(file)) out.push(...scanContainerStyle(file));
    }
  }
  for (const file of schemaFiles) {
    let schema;
    try {
      schema = JSON.parse(readFileSync(file, 'utf8'));
    } catch (e) {
      out.push({ code: 'lp.unknown-component', path: rel(file), message: `schema 无法解析：${e.message}` });
      continue;
    }
    out.push(...validateLayoutTree(schema, lastManifest));
  }
  return out;
}

function rel(p) {
  const abs = resolve(p);
  const cwd = process.cwd();
  return abs.startsWith(cwd) ? abs.slice(cwd.length + 1) || '.' : abs;
}

function main() {
  const argv = process.argv.slice(2);
  const has = (f) => argv.includes(f);
  const arg = (f) => {
    const i = argv.indexOf(f);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const schemaFiles = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] !== '--schema' || !argv[i + 1]) continue;
    for (const part of String(argv[i + 1]).split(',')) if (part.trim()) schemaFiles.push(resolve(part.trim()));
  }
  const root = resolve(arg('--root') || process.cwd());
  const violations = checkProject(root, schemaFiles);
  if (has('--json')) {
    console.log(JSON.stringify({ ok: violations.length === 0, root, violations }, null, 2));
  } else if (violations.length === 0) {
    console.log(`check-layout-ports: ok（${root}）`);
  } else {
    console.error(`check-layout-ports: ${violations.length} 个违规`);
    for (const v of violations) console.error(`  [${v.code}] ${v.path} — ${v.message}`);
  }
  process.exit(violations.length === 0 ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('check-layout-ports.mjs')) {
  main();
}
