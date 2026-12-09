/**
 * provider 注册表（方案 §3.10.1，任务 2.5）。
 *
 * 新增 provider = 在此登记一行工厂函数；下游（归一化 / 投影 / 缺口 / 门禁）零改动。
 */
import { createFigmaProvider } from './figma.mjs';
import { createManualProvider } from './manual.mjs';

/** provider id → 工厂。 */
export const PROVIDERS = {
  manual: createManualProvider,
  figma: createFigmaProvider,
};

export const DEFAULT_PROVIDER = 'manual';

/**
 * 按 id 创建 provider 实例。
 * @param {string} id
 * @param {object} options `{ projectRoot, fileKey? }`
 */
export function createProvider(id, options) {
  const factory = PROVIDERS[id];
  if (!factory) {
    const available = Object.keys(PROVIDERS).join(' / ');
    throw new Error(`未知 provider：${id}（可用：${available}）`);
  }
  return factory(options);
}

export function listProviders() {
  return Object.keys(PROVIDERS);
}
