/**
 * 判断脚本是否被「直接执行」而非被 import（被 import 时不跑 CLI main）。
 *
 * 必须用 realpath 比较：macOS 的 `/tmp`、`/var` 是 `/private/*` 的符号链接，
 * 直接 `resolve()` 会把「绝对路径调用」误判为被 import，导致静默不执行（无输出、退出 0）。
 * 统一实现，脚本侧只写 `if (isDirectRun(import.meta.url)) main()`。
 */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function isDirectRun(metaUrl, argv = process.argv) {
  const entry = argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}
