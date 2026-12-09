/**
 * 中间格式归一化与校验（方案 §3.10.3，任务 2.5）。
 *
 * 本文件是 `design-source.json` 的**单一校验入口**：provider 产出、手写快照、门禁三方共用，
 * 保证「provider 无关」不是口号——换 provider 只换 provider 实现，这里不动。
 */

export const DESIGN_SOURCE_SCHEMA_VERSION = '2.0.0';
export const COMPONENTS_MAP_SCHEMA_VERSION = '1.0.0';
export const GAP_REPORT_SCHEMA_VERSION = '1.0.0';

/** 版本三分：schemaVersion 破坏性变更才升主版本；snapshotRevision 单调递增。 */
const SEMVER_RE = /^\d+\.\d+\.\d+$/;
const NODE_KINDS = ['text', 'component', 'media', 'container'];

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isStr(v) {
  return typeof v === 'string' && v.length > 0;
}

/**
 * 校验 `design-source.json`（方案 §3.10.3 最小 schema）。
 * @returns {{code: string, path: string, message: string}[]}
 */
export function validateDesignSource(doc) {
  const out = [];
  const push = (code, path, message) => out.push({ code, path, message });

  if (!isObj(doc)) return [{ code: 'ds.invalid', path: '$', message: 'design-source 必须是对象' }];

  if (!isStr(doc.schemaVersion) || !SEMVER_RE.test(doc.schemaVersion)) {
    push('ds.schema-version', '$.schemaVersion', 'schemaVersion 必须是 x.y.z');
  }
  if (!Number.isInteger(doc.snapshotRevision) || doc.snapshotRevision < 0) {
    push('ds.revision', '$.snapshotRevision', 'snapshotRevision 必须是非负整数');
  }
  if (!isObj(doc.provider) || !isStr(doc.provider.id) || !isStr(doc.provider.version)) {
    push('ds.provider', '$.provider', 'provider 需含 id 与 version（仅作溯源）');
  }
  if (!isObj(doc.sourceRef) || !isStr(doc.sourceRef.fileKey)) {
    push('ds.source-ref', '$.sourceRef', 'sourceRef 需含 fileKey');
  }
  if (!isStr(doc.capturedAt)) push('ds.captured-at', '$.capturedAt', 'capturedAt 必填（ISO 时间）');

  // —— frames ——
  const frameIds = new Set();
  if (!Array.isArray(doc.frames) || doc.frames.length === 0) {
    push('ds.frames', '$.frames', 'frames 至少一个画板');
  } else {
    doc.frames.forEach((frame, i) => {
      const at = `$.frames[${i}]`;
      if (!isObj(frame)) return push('ds.frame-invalid', at, '画板必须是对象');
      if (!isStr(frame.id)) push('ds.frame-id', `${at}.id`, 'id 必填');
      else if (frameIds.has(frame.id)) push('ds.frame-id', `${at}.id`, `id 重复：${frame.id}`);
      else frameIds.add(frame.id);
      if (!isStr(frame.viewport)) push('ds.frame-viewport', `${at}.viewport`, 'viewport 必填');
      if (!isObj(frame.mapsTo) || !isStr(frame.mapsTo.page)) {
        push('ds.frame-maps-to', `${at}.mapsTo`, 'mapsTo.page 必填');
      }
    });
  }

  // —— sections ——
  const sectionIds = new Set();
  if (!Array.isArray(doc.sections)) {
    push('ds.sections', '$.sections', 'sections 必须是数组');
  } else {
    doc.sections.forEach((section, i) => {
      const at = `$.sections[${i}]`;
      if (!isObj(section)) return push('ds.section-invalid', at, '区块必须是对象');
      if (!isStr(section.id)) push('ds.section-id', `${at}.id`, 'id 必填');
      else if (sectionIds.has(section.id)) push('ds.section-id', `${at}.id`, `id 重复：${section.id}`);
      else sectionIds.add(section.id);
      if (!isStr(section.frameId) || !frameIds.has(section.frameId)) {
        push('ds.section-frame', `${at}.frameId`, `frameId 未指向已声明画板：${section.frameId}`);
      }
      if (!isStr(section.type)) push('ds.section-type', `${at}.type`, 'type 必填');
      if (section.children !== undefined && !Array.isArray(section.children)) {
        push('ds.section-children', `${at}.children`, 'children 必须是数组');
      }
    });
  }

  // —— nodes ——
  const nodeIds = new Set();
  if (!Array.isArray(doc.nodes)) {
    push('ds.nodes', '$.nodes', 'nodes 必须是数组');
  } else {
    doc.nodes.forEach((node, i) => {
      const at = `$.nodes[${i}]`;
      if (!isObj(node)) return push('ds.node-invalid', at, '节点必须是对象');
      if (!isStr(node.id)) push('ds.node-id', `${at}.id`, 'id 必填（provider 无关的稳定标识）');
      else if (nodeIds.has(node.id)) push('ds.node-id', `${at}.id`, `id 重复：${node.id}`);
      else nodeIds.add(node.id);
      if (!NODE_KINDS.includes(node.kind)) {
        push('ds.node-kind', `${at}.kind`, `kind 必须是 ${NODE_KINDS.join(' / ')}：${node.kind}`);
      }
      if (!isStr(node.parent)) push('ds.node-parent', `${at}.parent`, 'parent 必填');
      if (node.kind === 'component' && !isStr(node.mapsTo)) {
        push('ds.node-maps-to', `${at}.mapsTo`, 'component 节点必须有 mapsTo');
      }
      if (node.instancePath !== null && node.instancePath !== undefined) {
        if (!Array.isArray(node.instancePath) || node.instancePath.some((p) => !isStr(p))) {
          push('ds.node-instance-path', `${at}.instancePath`, 'instancePath 必须是非空字符串数组或 null');
        }
      }
    });
    // 父子引用必须闭合（离线可重建的前提）
    for (const node of doc.nodes) {
      if (!isObj(node) || !isStr(node.parent)) continue;
      if (!nodeIds.has(node.parent) && !sectionIds.has(node.parent)) {
        push('ds.node-parent', `$.nodes[${node.id}].parent`, `parent 未指向已声明节点或区块：${node.parent}`);
      }
    }
  }

  // —— assets ——
  if (!Array.isArray(doc.assets)) {
    push('ds.assets', '$.assets', 'assets 必须是数组');
  } else {
    doc.assets.forEach((asset, i) => {
      const at = `$.assets[${i}]`;
      if (!isObj(asset)) return push('ds.asset-invalid', at, '资源必须是对象');
      if (!isStr(asset.id)) push('ds.asset-id', `${at}.id`, 'id 必填');
      if (!isStr(asset.path) || asset.path.startsWith('/') || asset.path.includes('..')) {
        push('ds.asset-path', `${at}.path`, 'path 必须是 assets/ 下的相对路径');
      }
      if (!isStr(asset.sha256) || !/^[a-f0-9]{64}$/.test(asset.sha256)) {
        push('ds.asset-sha', `${at}.sha256`, 'sha256 必须是 64 位小写十六进制（缺失即校验失败）');
      }
      if (!isStr(asset.alt)) push('ds.asset-alt', `${at}.alt`, 'alt 必填（可访问性）');
      if (!isObj(asset.ref) || !isStr(asset.ref.kind)) {
        push('ds.asset-ref', `${at}.ref`, 'ref 需含导出语义（kind 等），保证可重导出');
      }
    });
  }

  return out;
}

/**
 * 组件映射三分类（方案 §3.10.7 ①）。
 *
 * @param {object} doc design-source.json
 * @param {(name: string) => {props: Record<string, unknown>} | null} lookup
 *        按组件名查契约（返回 null 表示契约内无此组件）
 * @returns {{components: object[], gaps: object[]}}
 */
export function classifyComponents(doc, lookup) {
  const components = [];
  const gaps = [];
  const seen = new Map();

  for (const node of doc?.nodes ?? []) {
    if (!isObj(node) || node.kind !== 'component' || !isStr(node.mapsTo)) continue;
    const known = seen.get(node.mapsTo);
    if (known) {
      // 同一设计组件多次实例化：复用计数与证据节点，避免重复登记缺口
      known.usage += 1;
      known.evidence.push(node.id);
      // 后续实例若带契约未声明的 props，升级为 variant（合并全部实例的 props）
      const contract = lookup(node.mapsTo);
      if (contract && known.classification !== 'missing') {
        const allowed = new Set(Object.keys(contract.props ?? {}));
        const extra = Object.keys(node.props ?? {}).filter((p) => !allowed.has(p));
        if (extra.length) {
          known.classification = 'variant';
          known.mapsTo = node.mapsTo;
          known.unsupportedProps = extra;
        }
      }
      const gap = seen.get(`gap:${node.mapsTo}`);
      if (gap) {
        gap.usageCount = known.usage;
        gap.evidence.push(node.id);
        Object.assign(gap.inferredProps, Object.fromEntries(
          Object.entries(node.props ?? {}).map(([p, v]) => [p, typeof v]),
        ));
      } else if (known.classification !== 'matched') {
        const gapEntry = makeGap(known, node);
        seen.set(`gap:${node.mapsTo}`, gapEntry);
        gaps.push(gapEntry);
      }
      continue;
    }
    const contract = lookup(node.mapsTo);
    const instanceProps = Object.keys(node.props ?? {});
    let kind;
    let details = null;
    if (!contract) {
      kind = 'missing';
    } else {
      const allowed = new Set(Object.keys(contract.props ?? {}));
      const extra = instanceProps.filter((p) => !allowed.has(p));
      kind = extra.length ? 'variant' : 'matched';
      if (extra.length) details = extra;
    }
    const slug = kebabName(node.mapsTo);
    const entry = {
      id: `cmp-${slug}`,
      designName: node.mapsTo,
      mapsTo: kind === 'missing' ? null : node.mapsTo,
      classification: kind,
      unsupportedProps: details ?? [],
      usage: 1,
      evidence: [node.id],
    };
    seen.set(node.mapsTo, entry);
    components.push(entry);
    if (kind !== 'matched') {
      const gap = makeGap(entry, node);
      seen.set(`gap:${node.mapsTo}`, gap);
      gaps.push(gap);
    }
  }
  return { components, gaps };
}

/** 缺口条目（与 `gap.mjs` 的 `gapId()` 同口径；排期字段由 gap.mjs 覆写为推导值）。 */
function makeGap(entry, node) {
  return {
    id: `gap-lib-${kebabName(entry.designName)}`,
    kind: entry.classification,
    designName: entry.designName,
    providerId: node.providerId ?? null,
    inferredProps: Object.fromEntries(Object.entries(node.props ?? {}).map(([p, v]) => [p, typeof v])),
    targetSource: 'library',
    suggestedLayer: 'L1',
    suggestedName: kebabName(entry.designName),
    usedInPages: [],
    usageCount: entry.usage,
    priority: 'P2',
    status: 'pending',
    planTaskId: null,
    evidence: [...entry.evidence],
  };
}

/** 设计组件名 → kebab 片段（去 `W`/`H` 前缀，PascalCase → kebab）。 */
function kebabName(name) {
  return String(name)
    .replace(/^[WH](?=[A-Z])/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[_\s]+/g, '-')
    .toLowerCase();
}
