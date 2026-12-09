/**
 * `spec.json` 投影（方案 §3.10.6，任务 2.5）。
 *
 * **单向投影**：`design-source.json` → `spec.json`，禁止反向写回。
 * `spec.json` 是生成物（gitignore、可重建），只读投影，不接收 patch。
 */

export const SPEC_SCHEMA_VERSION = '1.0.0';

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** 区块类型 → 契约组件名（`hero` → `Hero`）。 */
function sectionTypeToComponent(type) {
  if (!type) return 'PageSection';
  return `${type
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((s) => s[0].toUpperCase() + s.slice(1))
    .join('')}`;
}

/** 文本节点投影为内容槽（不投影成 props）。 */
function textProps(node) {
  const props = {};
  if (isObj(node.text)) {
    if (node.text.i18nKey) props.i18nKey = node.text.i18nKey;
    if (node.text.fallback) props.fallback = node.text.fallback;
  }
  if (isObj(node.typography) && node.typography.token) props.typography = node.typography.token;
  return props;
}

/**
 * 投影为扁平 `{ root, elements }`。
 *
 * @param {object} doc design-source.json
 * @param {{root?: string}} [options] 可选指定根（缺省取第一个画板的第一个区块）
 * @returns {{schemaVersion: string, revision: number, root: string|null, elements: Record<string, object>}}
 */
export function projectSpec(doc, options = {}) {
  const elements = {};
  const sections = Array.isArray(doc?.sections) ? doc.sections : [];
  const nodes = Array.isArray(doc?.nodes) ? doc.nodes : [];

  // 区块 → 元素
  for (const section of sections) {
    if (!isObj(section) || !section.id) continue;
    elements[section.id] = {
      type: sectionTypeToComponent(section.type),
      props: { ...(isObj(section.layout) ? { layout: section.layout.mode } : {}), ...(isObj(section.constraints) ? { constraints: section.constraints } : {}) },
      children: [...(section.children ?? [])],
      source: 'section',
    };
  }

  // 节点 → 元素
  for (const node of nodes) {
    if (!isObj(node) || !node.id) continue;
    if (node.kind === 'text') {
      elements[node.id] = { type: 'Text', props: textProps(node), children: [], source: 'node' };
      continue;
    }
    if (node.kind === 'component') {
      elements[node.id] = {
        type: node.mapsTo || 'Unknown',
        props: { ...(node.props ?? {}), ...(isObj(node.content) ? { content: node.content } : {}) },
        children: [...(node.slots?.default ?? node.children ?? [])],
        source: 'node',
      };
      continue;
    }
    if (node.kind === 'media') {
      elements[node.id] = {
        type: 'Media',
        props: { asset: node.asset ?? null, ...(node.alt ? { alt: node.alt } : {}) },
        children: [],
        source: 'node',
      };
      continue;
    }
    elements[node.id] = { type: 'Container', props: {}, children: [...(node.children ?? [])], source: 'node' };
  }

  const root =
    options.root ??
    sections[0]?.id ??
    nodes.find((n) => n?.kind === 'component' || n?.kind === 'media')?.id ??
    null;

  return {
    schemaVersion: SPEC_SCHEMA_VERSION,
    revision: doc?.snapshotRevision ?? 0,
    root,
    elements,
  };
}

/**
 * 校验投影结果：`type` 必须来自契约（含站点 L2 组件名）或内置内容槽类型。
 * 出现契约外 `type` 即触发缺口流程（方案 §3.10.6）。
 *
 * @param {object} spec
 * @param {(type: string) => boolean} isContractType
 * @param {string[]} [contentTypes] 允许的内置内容槽类型
 */
export function validateSpec(spec, isContractType, contentTypes = ['Text', 'Media', 'Container']) {
  const out = [];
  const push = (code, path, message) => out.push({ code, path, message });
  const elements = spec?.elements ?? {};

  if (!isObj(elements)) {
    push('ds.invalid', '$.elements', 'elements 必须是对象');
    return out;
  }
  if (spec?.root != null && !elements[spec.root]) {
    push('ds.spec-root', '$.root', `root 未指向已声明元素：${spec.root}`);
  }
  for (const [id, el] of Object.entries(elements)) {
    const at = `$.elements.${id}`;
    if (!isObj(el)) {
      push('ds.invalid', at, '元素必须是对象');
      continue;
    }
    if (typeof el.type !== 'string' || !el.type) {
      push('ds.spec-type', at, 'type 必填');
      continue;
    }
    const known = contentTypes.includes(el.type) || isContractType(el.type);
    if (!known) push('ds.unknown-type', at, `契约外类型：${el.type}（应先登记组件缺口）`);
    for (const child of el.children ?? []) {
      if (!elements[child]) push('ds.spec-child', at, `子元素不存在：${child}`);
    }
  }
  return out;
}
