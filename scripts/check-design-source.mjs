#!/usr/bin/env node
/**
 * `check-design-source` —— 设计源中间格式门禁（方案 §3.9 / §3.10，任务 2.5）。
 *
 * 判据（规则码前缀 `ds.*`）：
 *   ① 中间格式 schema（`design-source.json` 结构 / 版本三分 / 父子闭合）；
 *   ② 节点树 · 布局 · 资源引用完整（`assets[].path` 必须实存且 `sha256` 匹配）；
 *   ③ `id` / `mapsTo` 完整性（provider 无关 id 稳定、component 节点必须映射）；
 *   ④ `instancePath` 保留（有覆盖链的节点必须记下来，否则「所见≠导出」）；
 *   ⑤ `assets[].ref` 可重导出字段齐全；
 *   ⑥ `raw/` 未入库（`.gitignore` 必须忽略 `design-source/raw/` 与 `spec.json`）；
 *   ⑦ `fileName` 不含路径分隔符；`localPath` 由工程根推导且落在工程内；
 *   ⑧ provider 版本锁定（禁用 `latest` / 通配）；
 *   ⑨ 下游零 `provider` 字段读取（源码中不得以 `design-source.*provider` 分支）；
 *   ⑩ 降级留痕字段齐备（能力缺失必须在快照标 `degradations`）。
 *
 * 用法：node scripts/check-design-source.mjs [--root .] [--json]
 * 退出码：0 = 通过；1 = 有违规。无 `design-source/` 时视为未接入设计源，直接通过。
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { validateDesignSource } from './design-source/normalize.mjs';

const DESIGN_DIR = 'design-source';
const DESIGN_SOURCE = `${DESIGN_DIR}/design-source.json`;
const SPEC_FILE = `${DESIGN_DIR}/spec.json`;
const RAW_DIR = `${DESIGN_DIR}/raw`;
/** 设计工具专名只允许出现在 provider 实现内部。 */
const PROVIDER_DIR = join('scripts', 'design-source', 'providers');
const PINNED_MCP_RE = /figma-developer-mcp@\d+\.\d+\.\d+/;

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name !== 'node_modules' && ent.name !== 'dist') walk(full, out);
    } else out.push(full);
  }
  return out;
}

/** ⑦ 资产必须是 `assets/<文件名>`（不含路径分隔符与 `..`），且文件实存、sha256 匹配。 */
export function checkAssetPaths(doc, root) {
  const out = [];
  for (const asset of doc?.assets ?? []) {
    const at = `$.assets[${asset?.id ?? '?'}]`;
    const file = asset?.path ?? '';
    if (!/^assets\/[^/\\]+$/.test(file) || file.includes('..')) {
      out.push({ code: 'ds.asset-path', path: at, message: `资源路径非法（必须 assets/<文件名>）：${file}` });
      continue;
    }
    const abs = join(resolve(root), DESIGN_DIR, file);
    if (!existsSync(abs)) {
      out.push({ code: 'ds.asset-missing', path: at, message: `资源文件缺失：${DESIGN_DIR}/${file}` });
      continue;
    }
    const actual = createHash('sha256').update(readFileSync(abs)).digest('hex');
    if (asset.sha256 !== actual) {
      out.push({ code: 'ds.asset-sha', path: at, message: `sha256 不匹配（文件已变更）：${file}` });
    }
  }
  return out;
}

/** ④ instancePath 保留 + ③ mapsTo 完整性。 */
export function checkNodes(doc) {
  const out = [];
  for (const node of doc?.nodes ?? []) {
    const at = `$.nodes[${node?.id ?? '?'}]`;
    if (node?.kind === 'component') {
      if (!node.mapsTo) out.push({ code: 'ds.maps-to', path: at, message: 'component 节点缺 mapsTo（设计组件未映射）' });
      if (node.providerId && node.instancePath === undefined) {
        out.push({ code: 'ds.instance-path', path: at, message: '有 providerId 的实例必须保留 instancePath（无覆盖写 null）' });
      }
    }
  }
  return out;
}

/** ⑤ 资源可重导出语义。 */
export function checkAssetRefs(doc) {
  const out = [];
  for (const asset of doc?.assets ?? []) {
    const at = `$.assets[${asset?.id ?? '?'}]`;
    const ref = asset?.ref;
    if (!ref || typeof ref !== 'object' || !ref.kind) {
      out.push({ code: 'ds.asset-ref', path: at, message: '缺 ref.kind（导出语义），无法重导出' });
      continue;
    }
    if (ref.kind === 'imageRef' && !ref.imageRef && !ref.gifRef) {
      out.push({ code: 'ds.asset-ref', path: at, message: 'imageRef 类资源必须记录 imageRef 或 gifRef' });
    }
  }
  return out;
}

/** ⑥ raw/ 与 spec.json 必须被忽略。 */
export function checkIgnored(root) {
  const out = [];
  const gitignore = join(resolve(root), '.gitignore');
  const text = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
  const lines = text.split('\n').map((l) => l.trim());
  const ignores = (target) =>
    lines.some((l) => l === target || l === `/${target}` || l === `${target}/` || l === `/${target}/`);

  if (!ignores(RAW_DIR)) out.push({ code: 'ds.raw-committed', path: '.gitignore', message: `原始响应必须忽略：${RAW_DIR}` });
  if (!ignores(SPEC_FILE)) out.push({ code: 'ds.spec-committed', path: '.gitignore', message: `投影产物必须忽略：${SPEC_FILE}` });
  return out;
}

/** ⑧ provider 版本锁定 + ⑨ 下游零 provider 分支。 */
export function checkProviderIsolation(root) {
  const out = [];
  const base = resolve(root);
  const providersDir = join(base, PROVIDER_DIR);

  for (const file of walk(join(base, 'scripts'))) {
    const rel = relative(base, file);
    if (rel.startsWith(PROVIDER_DIR)) continue;
    if (!/\.(mjs|js|ts)$/.test(file)) continue;
    const code = readFileSync(file, 'utf8');
    // 下游不得按 provider id 分支（设计工具专名出现在 provider 目录之外即视为耦合）
    if (/\bfigma\b/i.test(code)) {
      out.push({ code: 'ds.provider-leak', path: rel, message: '设计工具专名出现在 provider 实现之外（下游必须 provider 无关）' });
    }
    if (/figma-developer-mcp/.test(code) && !PINNED_MCP_RE.test(code)) {
      out.push({ code: 'ds.provider-unpinned', path: rel, message: 'MCP 版本未锁定（禁止 latest / 通配）' });
    }
  }

  // provider 实现内部：命令必须锁版本
  for (const file of walk(providersDir)) {
    if (!file.endsWith('.mjs')) continue;
    const code = readFileSync(file, 'utf8');
    if (/npx\s+-y\s+figma-developer-mcp(?!@)/.test(code)) {
      out.push({ code: 'ds.provider-unpinned', path: relative(base, file), message: '禁止裸 npx -y 跟随最新版' });
    }
    if (/FIGMA_API_KEY\s*[:=]\s*['"][A-Za-z0-9_-]{10,}['"]/.test(code)) {
      out.push({ code: 'ds.credential-leak', path: relative(base, file), message: '凭据明文出现在源码中' });
    }
  }
  return out;
}

/** ⑩ 降级留痕：能力缺失必须在快照标 degradations。 */
export function checkDegradations(doc) {
  const out = [];
  const caps = doc?.capabilities;
  const deg = doc?.degradations;
  if (caps && typeof caps === 'object' && !deg) {
    const missing = ['variables', 'components', 'multiViewport', 'layout'].filter((k) => caps[k] === false);
    if (missing.length) {
      out.push({
        code: 'ds.degradation-missing',
        path: '$.degradations',
        message: `能力缺失未留痕：${missing.join(' / ')}`,
      });
    }
  }
  return out;
}

export function checkDesignSource(root) {
  const base = resolve(root);
  if (!existsSync(join(base, DESIGN_SOURCE))) return [];

  const violations = [];
  let doc;
  try {
    doc = readJson(join(base, DESIGN_SOURCE));
  } catch (e) {
    return [{ code: 'ds.invalid', path: DESIGN_SOURCE, message: `不是合法 JSON：${e.message}` }];
  }

  violations.push(...validateDesignSource(doc));
  violations.push(...checkAssetPaths(doc, base));
  violations.push(...checkNodes(doc));
  violations.push(...checkAssetRefs(doc));
  violations.push(...checkDegradations(doc));
  violations.push(...checkIgnored(base));
  violations.push(...checkProviderIsolation(base));
  return violations;
}

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--root');
  const root = resolve(i >= 0 ? argv[i + 1] : process.cwd());
  const violations = checkDesignSource(root);

  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ok: violations.length === 0, root, violations }, null, 2));
  } else if (violations.length === 0) {
    const wired = existsSync(join(root, DESIGN_SOURCE));
    console.log(`check-design-source: ok（${root}${wired ? '' : '；未接入设计源，跳过'}）`);
  } else {
    console.error(`check-design-source: ${violations.length} 个违规`);
    for (const v of violations) console.error(`  [${v.code}] ${v.path} — ${v.message}`);
  }
  process.exit(violations.length === 0 ? 0 : 1);
}

if (process.argv[1] && process.argv[1].endsWith('check-design-source.mjs')) main();
