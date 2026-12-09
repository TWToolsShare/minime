#!/usr/bin/env node
// 后端联调 e2e（本地 / 专项）：起测试环境 → 前端构建 → 起后端 → 等健康 → 跑 Playwright e2e → 收尾。
// 零依赖、跨平台。脚本位置固定为 <工程根>/scripts/，路径按脚本位置解析（与 cwd 无关）。
//
// CI 默认不跑（冒烟 e2e 无需后端，见 .github/workflows/ci.yml 的 e2e 作业）；本脚本用于「需真实后端栈」的联调。
// 用法：
//   node scripts/e2e-full.mjs --dry-run            # 只打印将执行的步骤
//   node scripts/e2e-full.mjs [--port 8089] [--health <url>] [--timeout 180]
// 退出码：0=通过；1=失败；2=跳过（缺 Docker 等环境受限，**不伪装通过**）。
import { spawn, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');
const arg = (n) => {
  const i = process.argv.indexOf(n);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const has = (f) => process.argv.includes(f);

const isWin = process.platform === 'win32';
const pnpm = isWin ? 'pnpm.cmd' : 'pnpm';
const gradlew = join(ROOT, 'server', isWin ? 'gradlew.bat' : 'gradlew');
const port = arg('--port') || '8089';
const healthUrl = arg('--health') || `http://127.0.0.1:${port}/hexa/health`;
const timeoutMs = Number(arg('--timeout') || 180) * 1000;
const frontendDir = arg('--dir') || 'frontend';

const plan = [
  '① 起测试环境：node scripts/test-env.mjs up（Docker MySQL8 + Redis7）',
  `② 前端构建：cd ${frontendDir} && pnpm run build（e2e 以 vite preview 托管 dist）`,
  `③ 起后端：cd server && ${isWin ? 'gradlew.bat' : './gradlew'} :base-start:bootRun --no-daemon`,
  `④ 等健康：GET ${healthUrl} 返回 2xx（上限 ${timeoutMs / 1000}s）`,
  `⑤ 端到端：cd ${frontendDir} && pnpm exec playwright test --project=full`,
  '⑥ 收尾：停后端 + node scripts/test-env.mjs down',
];
if (has('--dry-run')) {
  console.log('[e2e-full] 计划：');
  for (const s of plan) console.log(`  ${s}`);
  process.exit(0);
}

function hasDocker() {
  try {
    return spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;
  } catch {
    return false;
  }
}
if (!hasDocker()) {
  console.warn('[e2e-full] 未检测到可用 Docker：无法起 MySQL/Redis，跳过（退出码 2，不伪装通过）。');
  process.exit(2);
}

let backend = null;
function stopBackend() {
  if (!backend || !backend.pid) return;
  try {
    if (isWin) spawnSync('taskkill', ['/pid', String(backend.pid), '/T', '/F'], { stdio: 'ignore' });
    else process.kill(-backend.pid, 'SIGTERM');
  } catch {
    /* 已退出 */
  }
  backend = null;
}
async function cleanup() {
  stopBackend();
  spawnSync('node', [join(SCRIPT_DIR, 'test-env.mjs'), 'down'], { cwd: ROOT, stdio: 'inherit' });
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await cleanup(); process.exit(130); });

// ① 测试环境（MySQL/Redis）
if (spawnSync('node', [join(SCRIPT_DIR, 'test-env.mjs'), 'up'], { cwd: ROOT, stdio: 'inherit' }).status !== 0) {
  console.warn('[e2e-full] test-env up 失败；跳过（退出码 2）。');
  process.exit(2);
}

// ② 前端构建
if (spawnSync(pnpm, ['run', 'build'], { cwd: join(ROOT, frontendDir), stdio: 'inherit' }).status !== 0) {
  console.error('[e2e-full] 前端构建失败。');
  await cleanup();
  process.exit(1);
}

// ③ 后端（posix 独立进程组，便于整组回收）
backend = spawn(gradlew, [':base-start:bootRun', '--no-daemon'], {
  cwd: join(ROOT, 'server'),
  stdio: 'inherit',
  detached: !isWin,
});

// ④ 等健康
let healthy = false;
const deadline = Date.now() + timeoutMs;
while (Date.now() < deadline) {
  try {
    const res = await fetch(healthUrl, { signal: AbortSignal.timeout(3000) });
    if (res.ok) { healthy = true; break; }
  } catch {
    /* 未就绪 */
  }
  await sleep(2000);
}
if (!healthy) {
  console.error(`[e2e-full] 后端未在 ${timeoutMs / 1000}s 内就绪：${healthUrl}`);
  await cleanup();
  process.exit(1);
}

// ⑤ 端到端
const rc = spawnSync(pnpm, ['exec', 'playwright', 'test', '--project=full'], { cwd: join(ROOT, frontendDir), stdio: 'inherit' }).status;
await cleanup();
process.exit(rc === 0 ? 0 : 1);
