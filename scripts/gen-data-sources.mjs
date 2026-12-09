#!/usr/bin/env node
/**
 * `gen-data-sources` —— 生成大屏数据源注册表（方案 §3.8.3，任务 2.45d）。
 *
 * 唯一事实源是工程内的 `contracts/data-sources.yml`（数据源清单 + 鉴权方式 + 响应路径 + 字段），
 * 本脚本把它转成两处同源的生成物：
 *   - 大屏端 `src/api/data-sources.generated.ts`（只读渲染用，随布局下发绑定）
 *   - 设计器端 `src/weave-components/modules/screen-designer/lib/data-sources.generated.json`（面板选项）
 *
 * ★ 安全边界：本脚本**拒绝**把凭证写进清单。清单里只允许声明 `auth: none | credential`，
 *   真正的凭证由部署期 `config.json` 的 `screenAuth` 提供（见 deploy/config.example.json）。
 *
 * 用法：
 *   node scripts/gen-data-sources.mjs --src contracts/data-sources.yml --ts <file> --json <file> [--check]
 *   node scripts/gen-data-sources.mjs ... --contracts <dir> [--contracts <dir> ...]
 *   （两个输出位均为可选；只写其一也可）
 *
 * `--contracts <dir>[,…]`（可选，默认关闭）：额外从 OpenAPI 契约里派生数据源。
 * 扫描 `<dir>/**\/*.{yaml,yml,json}` 的 `paths.<path>.<method>.x-weave-data-source`：
 *   - `title` → `title`（缺省取 `summary`）
 *   - `auth` → `auth`（缺省 `none`）
 *   - `responsePath` → `response.path`（缺省 `''`）
 *   - `fields` → `fields`（必填，非空）
 *   - `example` 取 `responses.<2xx|default>.content.application/json.examples.default.value`（缺失即失败）
 *   - `id` 取 `operationId`；缺省由路径推导：去掉前导 `/`、路径参数段丢掉、非字母数字转 `-`，段间用 `.`
 *     （如 `/demo/v1/summary/{id}` → `demo.v1.summary`）
 * 合并优先级：`data-sources.yml` 显式条目 **优先于** 派生条目；同 id 冲突时以 yml 为准并打印告警。
 * 不传 `--contracts` 时行为与不带该参数时**完全一致**。
 *
 * YAML 支持子集：两级缩进映射 + 标量 + 行内 `[]`/`{}` + `|`/`>` 块文本 + `#` 注释 + `- ` 行内列表。
 * 不引入 YAML 依赖（脚手架零外部依赖），遇到不支持的结构直接报错而不是静默降级。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

const AUTH_SCOPES = ['none', 'credential'];
const METHODS = ['get', 'post'];
const FIELD_KINDS = ['dimension', 'measure'];
const CREDENTIAL_KEYS = ['token', 'credential', 'authorization', 'secret', 'password', 'apikey', 'api_key'];
const ID_PATTERN = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)*$/;
const PATH_PATTERN = /^\/[A-Za-z0-9._~\-/]*$/;

// ---------------------------------------------------------------------------
// 极简 YAML → JS（只覆盖清单需要的结构，未知结构抛错）
// ---------------------------------------------------------------------------

function parseScalar(text) {
  const t = text.trim();
  if (t === '' || t === '~' || t === 'null') return null;
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^-?\d+(?:\.\d+)?$/.test(t)) return Number(t);
  if (t.startsWith('"') && t.endsWith('"')) return JSON.parse(t);
  if (t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  if (t.startsWith('[') && t.endsWith(']')) {
    const inner = t.slice(1, -1).trim();
    return inner ? inner.split(',').map((s) => parseScalar(s)) : [];
  }
  if (t.startsWith('{') && t.endsWith('}')) {
    const inner = t.slice(1, -1).trim();
    const out = {};
    if (!inner) return out;
    for (const pair of inner.split(',')) {
      const idx = pair.indexOf(':');
      if (idx < 0) throw new Error(`不支持的 YAML 行内映射：${pair.trim()}`);
      out[pair.slice(0, idx).trim()] = parseScalar(pair.slice(idx + 1));
    }
    return out;
  }
  return t;
}

/** 去掉行尾注释（引号内的 `#` 不算）。 */
function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#') return line.slice(0, i);
  }
  return line;
}

export function parseYaml(source) {
  const lines = [];
  source.split(/\r?\n/).forEach((raw, index) => {
    const text = stripComment(raw).replace(/\s+$/, '');
    if (!text.trim()) return;
    if (/^\t/.test(text) || /^ *\t/.test(text)) throw new Error(`第 ${index + 1} 行含制表符，YAML 只允许空格缩进`);
    lines.push({ indent: text.length - text.trimStart().length, text: text.trim(), no: index + 1 });
  });

  let pos = 0;

  const parseBlock = (indent) => {
    const first = lines[pos];
    if (!first || first.indent < indent) return null;
    if (first.text.startsWith('- ')) return parseList(first.indent);
    return parseMap(first.indent);
  };

  const parseList = (indent) => {
    const out = [];
    while (pos < lines.length && lines[pos].indent === indent && lines[pos].text.startsWith('- ')) {
      const item = lines[pos].text.slice(2).trim();
      pos += 1;
      if (item === '') out.push(parseBlock(indent + 2));
      else if (/^[\w.-]+:\s/.test(item)) {
        // `- key: value` 形式的列表项：先造出一个映射，再继续吃缩进更深的兄弟键
        const obj = {};
        const idx = item.indexOf(':');
        obj[item.slice(0, idx).trim()] = parseScalar(item.slice(idx + 1));
        while (pos < lines.length && lines[pos].indent > indent) {
          const sub = parseMap(lines[pos].indent);
          Object.assign(obj, sub);
          break;
        }
        out.push(obj);
      } else out.push(parseScalar(item));
    }
    return out;
  };

  const parseMap = (indent) => {
    const out = {};
    while (pos < lines.length && lines[pos].indent === indent && !lines[pos].text.startsWith('- ')) {
      const line = lines[pos];
      // 键允许 OpenAPI 路径写法（`/manage/...`）与带引号的键，`--contracts` 会解析到这类契约
      const match = /^("[^"]*"|'[^']*'|\$[\w.-]*|[\w.\/-]+):\s*(.*)$/.exec(line.text);
      if (!match) throw new Error(`第 ${line.no} 行不是合法的 YAML 映射：${line.text}`);
      const key = /^["']/.test(match[1]) ? match[1].slice(1, -1) : match[1];
      const rest = match[2];
      pos += 1;
      if (rest === '|' || rest === '>') {
        const blockLines = [];
        while (pos < lines.length && lines[pos].indent > indent) {
          blockLines.push(lines[pos].text);
          pos += 1;
        }
        out[key] = rest === '|' ? blockLines.join('\n') : blockLines.join(' ');
        continue;
      }
      if (rest !== '') {
        out[key] = parseScalar(rest);
        continue;
      }
      const next = lines[pos];
      out[key] = next && next.indent > indent ? parseBlock(next.indent) : null;
    }
    return out;
  };

  const result = parseBlock(0);
  if (pos < lines.length) throw new Error(`第 ${lines[pos].no} 行缩进无法解析`);
  return result ?? {};
}

// ---------------------------------------------------------------------------
// 校验
// ---------------------------------------------------------------------------

function validate(doc) {
  const errors = [];
  const fail = (msg) => errors.push(msg);

  if (!doc || typeof doc !== 'object') return ['清单为空或不是映射'];
  if (doc.schemaVersion !== 1) fail(`schemaVersion 必须为 1（当前 ${doc.schemaVersion}）`);
  const list = doc.sources;
  if (!Array.isArray(list) || list.length === 0) fail('sources 必须是非空列表');

  const seen = new Map();
  for (const [index, spec] of (Array.isArray(list) ? list : []).entries()) {
    const at = `sources[${index}]`;
    if (!spec || typeof spec !== 'object') {
      fail(`${at} 不是映射`);
      continue;
    }
    const id = spec.id;
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) fail(`${at}.id 非法（须形如 order.list）：${id}`);
    else if (seen.has(id)) fail(`${at}.id 重复：${id}（与 ${seen.get(id)} 冲突）`);
    else seen.set(id, at);

    if (typeof spec.title !== 'string' || !spec.title.trim()) fail(`${at}.title 必填`);
    const method = (spec.method ?? 'get').toLowerCase();
    if (!METHODS.includes(method)) fail(`${at}.method 只支持 ${METHODS.join(' / ')}`);
    if (typeof spec.path !== 'string' || !PATH_PATTERN.test(spec.path)) fail(`${at}.path 必须是以 / 开头的相对路径`);
    if (method === 'get' && spec.body) fail(`${at}.body 只能用于 post`);

    const auth = spec.auth ?? 'none';
    if (!AUTH_SCOPES.includes(auth)) fail(`${at}.auth 只支持 ${AUTH_SCOPES.join(' / ')}`);

    // 凭证泄露：任何层级的键名命中 CREDENTIAL_KEYS 直接失败
    const scan = (value, path) => {
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) {
        if (CREDENTIAL_KEYS.includes(key.toLowerCase())) fail(`${at}.${path}${key} 是凭证类字段，禁止写入数据源清单（凭证只能来自部署期 screenAuth）`);
        else scan(child, `${path}${key}.`);
      }
    };
    scan(spec, '');

    if (spec.params !== undefined && spec.params !== null) {
      if (typeof spec.params !== 'object' || Array.isArray(spec.params)) fail(`${at}.params 必须是映射`);
      else
        for (const [key, def] of Object.entries(spec.params)) {
          if (!def || !['string', 'number', 'boolean'].includes(def.type)) fail(`${at}.params.${key}.type 只支持 string / number / boolean`);
        }
    }

    if (!spec.response || typeof spec.response !== 'object') fail(`${at}.response 必填`);
    else if (spec.response.path !== undefined && typeof spec.response.path !== 'string') fail(`${at}.response.path 必须是字符串`);

    if (!spec.fields || typeof spec.fields !== 'object' || Array.isArray(spec.fields) || !Object.keys(spec.fields).length)
      fail(`${at}.fields 必须是非空映射（字段名 → { label, kind }）`);
    else
      for (const [key, def] of Object.entries(spec.fields)) {
        if (!def || typeof def !== 'object') fail(`${at}.fields.${key} 必须是映射`);
        else {
          if (typeof def.label !== 'string' || !def.label.trim()) fail(`${at}.fields.${key}.label 必填`);
          if (def.kind !== undefined && !FIELD_KINDS.includes(def.kind)) fail(`${at}.fields.${key}.kind 只支持 ${FIELD_KINDS.join(' / ')}`);
        }
      }

    if (spec.example === undefined) fail(`${at}.example 必填（离线演示与字段不匹配自检依赖样例响应）`);
  }

  return errors;
}

/** 按 id 排序并固定字段顺序，保证 `--check` 逐字节稳定。 */
export function toRegistry(doc) {
  const sources = {};
  const list = [...(doc.sources ?? [])].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (const spec of list) {
    const entry = {
      id: spec.id,
      title: spec.title,
      method: (spec.method ?? 'get').toLowerCase(),
      path: spec.path,
      auth: spec.auth ?? 'none',
    };
    if (spec.params) entry.params = spec.params;
    if (spec.body) entry.body = spec.body;
    entry.response = { path: spec.response?.path ?? '' };
    entry.fields = spec.fields;
    entry.example = spec.example;
    entry.version = doc.version ?? null;
    sources[spec.id] = entry;
  }
  return { schemaVersion: 1, generatedBy: 'scripts/gen-data-sources.mjs', version: doc.version ?? null, sources };
}

// ---------------------------------------------------------------------------
// 契约注解派生（`--contracts`，默认关闭）
// ---------------------------------------------------------------------------

const CONTRACT_EXTS = ['.yaml', '.yml', '.json'];
const MARKER = 'x-weave-data-source';

/** 递归收集契约文件（跳过 node_modules / 隐藏目录）。 */
export function collectContractFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  const visit = (current) => {
    for (const ent of readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (ent.name.startsWith('.') || ent.name === 'node_modules') continue;
      const full = join(current, ent.name);
      if (ent.isDirectory()) visit(full);
      else if (CONTRACT_EXTS.some((ext) => ent.name.endsWith(ext))) out.push(full);
    }
  };
  visit(dir);
  return out;
}

function parseContractFile(file) {
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.json')) return JSON.parse(text);
  return parseYaml(text);
}

/** 由路径推导 id：`/demo/v1/summary/{id}` → `demo.v1.summary`。 */
export function deriveId(path) {
  return String(path)
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg && !/^\{.*\}$/.test(seg))
    .map((seg) => seg.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase())
    .filter(Boolean)
    .join('.');
}

/** 取契约里的样例值（`examples.default.value`，缺省退回 `example`）。 */
function exampleOfOperation(op) {
  const responses = op.responses ?? {};
  const keys = [...Object.keys(responses).sort(), 'default'];
  for (const key of keys) {
    const media = responses[key]?.content?.['application/json'];
    if (!media) continue;
    if (media.examples?.default && media.examples.default.value !== undefined) return { found: true, value: media.examples.default.value };
    if (media.example !== undefined) return { found: true, value: media.example };
  }
  return { found: false };
}

/**
 * 从契约文件派生数据源条目。
 * @returns {{ sources: object[], errors: string[] }}
 */
export function deriveFromContracts(dirs) {
  const sources = [];
  const errors = [];
  const seen = new Map();
  for (const dir of dirs) {
    for (const file of collectContractFiles(resolve(dir))) {
      let doc;
      try {
        doc = parseContractFile(file);
      } catch (e) {
        errors.push(`${relative(process.cwd(), file)}：契约无法解析（${e.message}）`);
        continue;
      }
      for (const [path, item] of Object.entries(doc?.paths ?? {})) {
        if (!item || typeof item !== 'object') continue;
        for (const [method, op] of Object.entries(item)) {
          if (!op || typeof op !== 'object') continue;
          const marker = op[MARKER];
          if (!marker || typeof marker !== 'object') continue;
          const at = `${relative(process.cwd(), file)}#${method.toUpperCase()} ${path}`;
          const id = typeof marker.id === 'string' && marker.id ? marker.id : op.operationId ?? deriveId(path);
          if (!ID_PATTERN.test(id)) {
            errors.push(`${at}：派生 id 非法（${id}）`);
            continue;
          }
          if (seen.has(id)) {
            errors.push(`${at}：id 重复：${id}（与 ${seen.get(id)} 冲突）`);
            continue;
          }
          seen.set(id, at);
          const example = exampleOfOperation(op);
          if (!example.found) {
            errors.push(`${at}：缺少样例（responses.<code>.content.application/json.examples.default.value）`);
            continue;
          }
          sources.push({
            id,
            title: marker.title ?? op.summary ?? id,
            method: method.toLowerCase(),
            path,
            auth: marker.auth ?? 'none',
            ...(marker.params ? { params: marker.params } : {}),
            response: { path: marker.responsePath ?? '' },
            fields: marker.fields,
            example: example.value,
            __at: at,
          });
        }
      }
    }
  }
  return { sources, errors };
}

/**
 * 合并：`data-sources.yml` 显式条目优先，派生条目补充；同 id 冲突以 yml 为准并告警。
 * @param {object[]} explicit 来自 yml 的 sources（未校验顺序）
 * @param {object[]} derived 来自契约的 sources
 * @returns {{ sources: object[], warnings: string[] }}
 */
export function mergeSources(explicit, derived) {
  const warnings = [];
  const byId = new Map();
  for (const spec of explicit) byId.set(spec.id, spec);
  for (const spec of derived) {
    if (byId.has(spec.id)) {
      warnings.push(`${spec.id}：契约注解（${spec.__at}）与 data-sources.yml 同 id，以 yml 为准`);
      continue;
    }
    byId.set(spec.id, spec);
  }
  return { sources: [...byId.values()], warnings };
}



const HEADER = `// 由 scripts/gen-data-sources.mjs 生成，请勿手改。
// 事实源：contracts/data-sources.yml（改完执行 npm run gen:data）
`;

export function renderTs(registry) {
  const body = JSON.stringify(registry, null, 2);
  return `${HEADER}import type { DataSourceSpec } from '@weave-spark/weave-contracts';

export const DATA_SOURCE_REGISTRY = ${body} as const;

export const DATA_SOURCES = DATA_SOURCE_REGISTRY.sources as unknown as Record<string, DataSourceSpec>;

export type DataSourceId = keyof typeof DATA_SOURCE_REGISTRY.sources;

/** 数据源列表（面板渲染用，按 id 升序）。 */
export const DATA_SOURCE_LIST: DataSourceSpec[] = Object.values(DATA_SOURCES);

/** 取某个数据源声明的样例响应（离线演示 / 字段自检）。 */
export function exampleOf(id: string): unknown {
  return DATA_SOURCES[id]?.example;
}
`;
}

export function renderJson(registry) {
  return `${JSON.stringify(registry, null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function main() {
  const argv = process.argv.slice(2);
  const arg = (flag) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const root = resolve(arg('--root') || arg('-root') || arg('--project-root') || process.cwd());
  const src = resolve(root, arg('--src') || 'contracts/data-sources.yml');
  const outputs = [
    ['--ts', arg('--ts')],
    ['--json', arg('--json')],
  ].filter(([, v]) => v);

  if (!existsSync(src)) {
    // 管理端始终带 screen-designer 模块（无论是否选了大屏 profile），其数据源清单只在大屏工程里存在。
    // 工程根没有 screen/ 时保留模板自带的空清单生成物并跳过；screen/ 存在却缺清单仍是错误。
    if (!existsSync(join(root, 'screen'))) {
      console.warn('gen-data-sources: 工程未启用大屏 profile（无 screen/），跳过数据源生成');
      process.exit(0);
    }
    console.error(`gen-data-sources: 缺少数据源清单 ${src}`);
    process.exit(1);
  }
  if (!outputs.length) {
    console.error('gen-data-sources: 至少需要一个输出位（--ts <file> / --json <file>）');
    process.exit(1);
  }

  let registry;
  const contractDirs = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] !== '--contracts' || !argv[i + 1]) continue;
    for (const part of String(argv[i + 1]).split(',')) if (part.trim()) contractDirs.push(resolve(root, part.trim()));
  }
  try {
    const doc = parseYaml(readFileSync(src, 'utf8'));
    if (contractDirs.length) {
      const { sources: derived, errors: deriveErrors } = deriveFromContracts(contractDirs);
      if (deriveErrors.length) {
        console.error(`gen-data-sources: 契约派生失败（${deriveErrors.length} 项）`);
        for (const e of deriveErrors) console.error(`  - ${e}`);
        process.exit(1);
      }
      const merged = mergeSources(Array.isArray(doc.sources) ? doc.sources : [], derived);
      for (const w of merged.warnings) console.warn(`gen-data-sources: 告警：${w}`);
      // 派生条目与 yml 同口径校验（标注字段写错要明确失败，不能静默进入生成物）；
      // 只校验 sources，不看 schemaVersion 等清单级字段（那些仍由 yml 自己负责）。
      const atOf = new Map(derived.map((s) => [s, s.__at]));
      const derivedList = merged.sources.filter((s) => atOf.has(s));
      const derivedErrors = validate({ sources: derivedList })
        .filter((e) => e.startsWith('sources['))
        .map((e) => e.replace(/^sources\[(\d+)\]/, (_, i) => derivedList[Number(i)].__at));
      if (derivedErrors.length) {
        console.error(`gen-data-sources: 契约派生的数据源校验失败（${derivedErrors.length} 项）`);
        for (const e of derivedErrors) console.error(`  - ${e}`);
        process.exit(1);
      }
      doc.sources = merged.sources;
    }
    const errors = validate(doc);
    if (errors.length) {
      console.error(`gen-data-sources: 清单校验失败（${errors.length} 项）`);
      for (const e of errors) console.error(`  - ${e}`);
      process.exit(1);
    }
    registry = toRegistry(doc);
  } catch (e) {
    console.error(`gen-data-sources: ${e.message}`);
    process.exit(1);
  }

  const check = argv.includes('--check');
  let drift = 0;
  for (const [flag, rel] of outputs) {
    const target = resolve(root, rel);
    const text = flag === '--ts' ? renderTs(registry) : renderJson(registry);
    if (check) {
      if (!existsSync(target) || readFileSync(target, 'utf8') !== text) {
        console.error(`gen-data-sources: ${rel} 与清单不一致（执行 npm run gen:data）`);
        drift += 1;
      }
      continue;
    }
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }

  const count = Object.keys(registry.sources).length;
  if (check) {
    if (drift) process.exit(1);
    console.log(`gen-data-sources: ok（${count} 个数据源）`);
    return;
  }
  console.log(`gen-data-sources: 写入 ${outputs.map(([, v]) => v).join(' / ')}（${count} 个数据源）`);
}

if (process.argv[1] && process.argv[1].endsWith('gen-data-sources.mjs')) main();
