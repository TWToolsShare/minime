/**
 * 设计源 provider 接口（方案 §3.10.1，任务 2.5）。
 *
 * **唯一与外部设计工具耦合的地方**：下游（归一化 / 投影 / 缺口登记 / 门禁）一律不感知 provider。
 * 新增 provider 只需实现本文件的接口并登记到 `index.mjs`，中间格式与消费方零改动。
 *
 * 硬约束（由 `check-design-source` 断言）：
 * - 只读：provider 不得写入 `design-source/` 之外的任何位置；
 * - 凭据只经环境变量注入，不落任何文件与日志；
 * - 资产落盘必须限定工程内路径（禁止 HOME 相对基准、禁止 `..`）。
 *
 * @typedef {object} ProviderCapabilities
 * @property {boolean} variables   是否提供 design variables 独立查询
 * @property {boolean} components  是否提供组件实例信息
 * @property {boolean} multiViewport 是否提供多视口画板
 * @property {boolean} layout      是否提供自动布局 / 约束
 * @property {string[]} assets     可导出的资产类型（png / svg / gif）
 *
 * @typedef {object} DesignSourceProvider
 * @property {string} id      provider 标识（写入快照 provider.id，仅作溯源）
 * @property {string} version provider 版本（锁定，不跟随 latest）
 * @property {() => ProviderCapabilities} describeCapabilities
 * @property {(options: object) => Promise<unknown>} fetchTree
 * @property {(options: object) => Promise<unknown>} fetchAssets
 * @property {(options: object) => Promise<unknown>} fetchSnapshot
 */

/** provider 标准错误：`code` 供门禁与日志分类，`detail` 不得含凭据。 */
export class ProviderError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
  }
}

/** 凭据检查：缺失即失败，提示走环境变量（禁止明文写配置文件）。 */
export function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new ProviderError('missing-credential', `缺少环境变量 ${name}（凭据只经环境变量注入，不得写入配置文件）`);
  }
  return value;
}

/**
 * 校验资产落点：必须在 `projectRoot` 之内，且 `fileName` 只能是文件名。
 * 返回写入用的绝对路径（方案 §3.10.2 第 4 条）。
 *
 * @param {string} projectRoot 工程根（绝对路径）
 * @param {string} localPath   落点目录（绝对路径或相对工程根）
 * @param {string} fileName    文件名（禁止路径分隔符与 `..`）
 */
export function resolveAssetTarget(projectRoot, localPath, fileName) {
  if (!fileName || /[/\\]/.test(fileName) || fileName.includes('..')) {
    throw new ProviderError('invalid-asset-name', `资源文件名非法（只允许文件名）：${fileName}`);
  }
  const root = projectRoot.replace(/[/\\]+$/, '');
  const dir = localPath.startsWith('/') ? localPath : `${root}/${localPath}`;
  const normalizedDir = dir.replace(/\\/g, '/').replace(/\/+$/, '');
  if (normalizedDir.includes('/../') || normalizedDir.endsWith('/..')) {
    throw new ProviderError('asset-outside-project', `资源落点包含上级引用：${localPath}`);
  }
  const target = `${normalizedDir}/${fileName}`;
  if (!target.startsWith(`${root}/`)) {
    throw new ProviderError('asset-outside-project', `资源落点不在工程内：${localPath}`);
  }
  return target;
}
