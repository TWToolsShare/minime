/**
 * `manual` provider（方案 §3.10.1，任务 2.5）。
 *
 * **必须存在**：无设计工具或无 MCP 时，允许人工 / Agent 按同一 schema 手写快照，
 * 保证「设计驱动」与「需求驱动」共用同一份输入契约，链路不依赖任何商业工具。
 *
 * 输入目录约定（相对工程根）：`design-source/manual/design-source.json`
 * 该文件即最终中间格式，本 provider 只做读取与轻量归一（补 provenance 字段）。
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { ProviderError } from '../provider.mjs';
import { DESIGN_SOURCE_SCHEMA_VERSION } from '../normalize.mjs';

export const MANUAL_SNAPSHOT_REL = 'design-source/manual/design-source.json';

export function createManualProvider({ projectRoot }) {
  const root = resolve(projectRoot);

  return {
    id: 'manual',
    version: '1.0.0',

    describeCapabilities() {
      return {
        variables: true,
        components: true,
        multiViewport: true,
        layout: true,
        assets: ['png', 'svg', 'gif'],
      };
    },

    async fetchTree() {
      const doc = this._read();
      return { frames: doc.frames ?? [], sections: doc.sections ?? [], nodes: doc.nodes ?? [] };
    },

    async fetchAssets() {
      const doc = this._read();
      return doc.assets ?? [];
    },

    async fetchSnapshot() {
      return this._read();
    },

    _read() {
      const file = join(root, MANUAL_SNAPSHOT_REL);
      let raw;
      try {
        raw = readFileSync(file, 'utf8');
      } catch {
        throw new ProviderError('manual-missing', `缺少手写快照：${MANUAL_SNAPSHOT_REL}`);
      }
      let doc;
      try {
        doc = JSON.parse(raw);
      } catch (e) {
        throw new ProviderError('manual-invalid', `手写快照不是合法 JSON：${e.message}`);
      }
      // 手写快照允许省略溯源字段：统一补齐，下游无需判空
      return {
        schemaVersion: doc.schemaVersion ?? DESIGN_SOURCE_SCHEMA_VERSION,
        snapshotRevision: doc.snapshotRevision ?? 0,
        provider: { id: 'manual', mcp: null, version: '1.0.0' },
        sourceRef: doc.sourceRef ?? { fileKey: 'manual', rootId: doc.frames?.[0]?.id ?? null },
        capturedAt: doc.capturedAt ?? new Date().toISOString(),
        frames: doc.frames ?? [],
        sections: doc.sections ?? [],
        nodes: doc.nodes ?? [],
        assets: doc.assets ?? [],
        componentInstances: doc.componentInstances ?? [],
      };
    },
  };
}
