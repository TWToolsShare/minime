/**
 * `figma` provider（方案 §3.10.2，任务 2.5）——唯一与外部设计工具耦合的实现。
 *
 * 取数通道是设计工具 MCP（`figma-developer-mcp`，**版本锁定**）：本 provider 不内嵌 MCP 客户端，
 * 而是把 MCP 的原始响应（由 Agent 调 MCP 后落盘）归一化。理由：
 * - MCP 连接由宿主持有，构建期与 `upgrade` 一律只读快照、禁止访问设计工具（§3.10.4 第 4 条）；
 * - 原始响应落 `design-source/raw/<nodeId>.json` 后可重放，便于审计与离线复现。
 *
 * 输入：`design-source/raw/` 下的 MCP 原始响应（`get_figma_data` 的返回）。
 * 凭据：只从环境变量 `FIGMA_API_KEY` 读（若需现场拉取时由外部脚本注入），本文件不写任何 token。
 *
 * 硬约束：
 * - `variables: false`：该 MCP 不提供 design variables 独立查询，令牌只能反推 → `tokensInferred: true`；
 * - 原始响应全文不进入上下文、不入库；只有归一化摘要进入 `design-source.json`；
 * - `instancePath`（实例覆盖链）必须保留，否则「所见」与「导出 props」不一致。
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ProviderError } from '../provider.mjs';

export const RAW_DIR_REL = 'design-source/raw';

/** 该 provider 固化的 MCP 版本（禁止裸 npx 跟随 latest）。 */
export const PINNED_MCP = { mcp: 'figma-developer-mcp', version: '1.0.0' };

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** `I5666:180910;1:10515;1:10336` → 覆盖链数组；无覆盖返回 null。 */
export function parseInstancePath(nodeId) {
  if (typeof nodeId !== 'string' || !nodeId.startsWith('I') || !nodeId.includes(';')) return null;
  const parts = nodeId.slice(1).split(';').filter(Boolean);
  return parts.length ? parts : null;
}

/** 纯 id（去掉实例覆盖前缀）。 */
export function bareNodeId(nodeId) {
  if (typeof nodeId !== 'string') return nodeId;
  const parts = nodeId.split(';');
  return parts[parts.length - 1].replace(/^I/, '');
}

/** 稳定 slug：设计层名 → provider 无关 id。 */
export function slugify(name) {
  return String(name ?? '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

/**
 * 从 MCP 原始响应归一化为中间格式（provider 内部完成映射，输出与 manual 同构）。
 *
 * @param {object} raw `get_figma_data` 的返回（`{ nodes }` 或 `{ document }`）
 * @param {{fileKey: string, rootId?: string}} sourceRef
 */
export function normalizeFigmaRaw(raw, sourceRef) {
  const root = isObj(raw?.nodes) ? Object.values(raw.nodes)[0] : raw?.document ?? raw?.node;
  if (!isObj(root)) throw new ProviderError('figma-invalid-raw', '原始响应缺节点树');

  const frames = [];
  const sections = [];
  const nodes = [];
  const componentInstances = [];
  const seenComponents = new Map();

  const visit = (figmaNode, parentFrameId, parentSectionId) => {
    if (!isObj(figmaNode)) return;
    const id = slugify(figmaNode.name || figmaNode.id);
    const instancePath = parseInstancePath(figmaNode.id);

    if (figmaNode.type === 'FRAME' && !parentFrameId) {
      const frameId = `frame-${id}`;
      const mobile = /mobile|sm|xs/i.test(figmaNode.name ?? '');
      frames.push({
        id: frameId,
        providerId: figmaNode.id,
        name: figmaNode.name ?? id,
        viewport: mobile ? 'mobile' : 'desktop',
        breakpoints: mobile ? ['xs', 'sm'] : ['lg', 'xl'],
        mapsTo: { page: '/' },
      });
      for (const child of figmaNode.children ?? []) visit(child, frameId, null);
      return;
    }

    // 画板内的二级 FRAME / GROUP 是**区块**（section），不是新画板
    if (figmaNode.type === 'FRAME' || figmaNode.type === 'GROUP') {
      const sectionId = `section-${id}`;
      const childIds = [];
      sections.push({
        id: sectionId,
        frameId: parentFrameId,
        type: slugify(figmaNode.name) || 'section',
        layout: isObj(figmaNode.layout) ? { mode: figmaNode.layout.mode ?? 'stack' } : { mode: 'stack' },
        children: childIds,
      });
      for (const child of figmaNode.children ?? []) {
        const childNode = visit(child, parentFrameId, sectionId);
        if (childNode) childIds.push(childNode);
      }
      return sectionId;
    }

    if (figmaNode.type === 'TEXT') {
      nodes.push({
        id,
        kind: 'text',
        parent: parentSectionId,
        instancePath,
        text: { i18nKey: null, fallback: figmaNode.characters ?? '' },
        typography: figmaNode.style?.fontSize ? { inferred: true } : null,
      });
      return id;
    }

    if (figmaNode.type === 'INSTANCE' || figmaNode.type === 'COMPONENT') {
      const designName = slugify(figmaNode.name);
      nodes.push({
        id,
        kind: 'component',
        parent: parentSectionId,
        providerId: figmaNode.id,
        instancePath,
        mapsTo: figmaNode.name ? figmaNode.name.replace(/[^A-Za-z0-9]/g, '') : 'Unknown',
        props: {},
        content: null,
      });
      if (!seenComponents.has(designName)) {
        seenComponents.set(designName, true);
        componentInstances.push({
          id: `cmp-${designName}`,
          providerId: figmaNode.id,
          name: figmaNode.name ?? designName,
          mapsTo: null,
        });
      }
      return id;
    }

    if (figmaNode.type === 'RECTANGLE' && figmaNode.fills?.length) {
      nodes.push({
        id,
        kind: 'media',
        parent: parentSectionId,
        instancePath,
        ref: { kind: 'imageRef', imageRef: figmaNode.imageRef ?? null, pngScale: 2 },
      });
      return id;
    }

    for (const child of figmaNode.children ?? []) visit(child, parentFrameId, parentSectionId);
    return null;
  };

  // 遍历起点：根节点本身即画板（当其是 FRAME），否则遍历其子节点
  if (root.type === 'FRAME') visit(root, null, null);
  else for (const child of root.children ?? []) visit(child, null, null);

  return {
    schemaVersion: '2.0.0',
    snapshotRevision: Number.isInteger(raw?.revision) ? raw.revision : 0,
    provider: { id: 'figma', mcp: PINNED_MCP.mcp, version: PINNED_MCP.version },
    sourceRef: { fileKey: sourceRef.fileKey, rootId: sourceRef.rootId ?? bareNodeId(root.id) },
    capturedAt: new Date().toISOString(),
    // 该 MCP 不提供 design variables 独立查询 → 强制留痕降级（§3.10.5）
    degradations: { tokensInferred: true, variables: false },
    frames,
    sections,
    nodes,
    assets: [],
    componentInstances,
  };
}

export function createFigmaProvider({ projectRoot, fileKey }) {
  const rawDir = join(resolve(projectRoot), RAW_DIR_REL);

  const readRaw = (nodeId) => {
    const file = join(rawDir, `${nodeId}.json`);
    if (!existsSync(file)) {
      throw new ProviderError('figma-raw-missing', `缺少原始响应 ${RAW_DIR_REL}/${nodeId}.json（先由 MCP 拉取并落盘）`);
    }
    return JSON.parse(readFileSync(file, 'utf8'));
  };

  return {
    id: 'figma',
    version: PINNED_MCP.version,

    describeCapabilities() {
      return { variables: false, components: true, multiViewport: true, layout: true, assets: ['png', 'svg', 'gif'] };
    },

    async fetchTree(options) {
      const raw = readRaw(bareNodeId(options?.nodeId ?? options?.fileKey ?? 'root'));
      return normalizeFigmaRaw(raw, { fileKey: options?.fileKey ?? fileKey, rootId: options?.nodeId });
    },

    async fetchAssets() {
      // 资产导出由 `download_figma_images` 完成；本 provider 只登记清单（落盘由调用方按工程内路径执行）
      if (!existsSync(rawDir)) return [];
      return readdirSync(rawDir)
        .filter((f) => f.endsWith('.assets.json'))
        .map((f) => JSON.parse(readFileSync(join(rawDir, f), 'utf8')));
    },

    async fetchSnapshot(options) {
      return normalizeFigmaRaw(readRaw(bareNodeId(options?.rootId ?? 'root')), {
        fileKey: options?.fileKey ?? fileKey,
        rootId: options?.rootId,
      });
    },
  };
}
