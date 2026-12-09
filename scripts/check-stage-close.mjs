#!/usr/bin/env node
// closeout.json 只读校验（由 flow check 调用）。
//
//   node scripts/check-stage-close.mjs <closeout.json 或所在目录>
//
// 判据：
//   R1 文件存在且为合法 JSON，schemaVersion=1；
//   R2 phase 与所在阶段目录一致（04-development / 05-testing）；
//   R3 commands 非空且全部 exitCode=0；
//   R4 tests.executed>0 且 passed+failed===executed；
//   R5 04 至少一条 server 编译命令；05 至少一条 test-gate 命令。
// 退出码：0 通过；1 违规；2 用法错误。
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PHASES = new Set(['04-development', '05-testing']);

function usage(message) {
  console.error(message);
  console.error('用法：node scripts/check-stage-close.mjs <closeout.json 或所在目录>');
  process.exit(2);
}

function resolveFile(arg) {
  const abs = resolve(ROOT, arg);
  if (existsSync(abs) && statSync(abs).isDirectory()) return join(abs, 'closeout.json');
  return abs;
}

function main() {
  const arg = process.argv[2];
  if (!arg || arg.startsWith('--')) usage('缺少 closeout 路径');
  const file = resolveFile(arg);
  const rel = relative(ROOT, file).split('\\').join('/') || file;
  const problems = [];

  if (!existsSync(file)) {
    console.error(`[stage-close:check] 缺少 ${rel}`);
    process.exit(1);
  }
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    console.error(`[stage-close:check] ${rel} 不是合法 JSON：${error.message}`);
    process.exit(1);
  }

  const phaseDir = basename(dirname(file));
  if (data?.schemaVersion !== 1) problems.push(`${rel}: schemaVersion 应为 1`);
  if (!PHASES.has(data?.phase)) problems.push(`${rel}: phase 非法（${data?.phase ?? '空'}）`);
  else if (data.phase !== phaseDir) problems.push(`${rel}: phase=${data.phase} 与目录 ${phaseDir} 不一致`);

  const commands = Array.isArray(data?.commands) ? data.commands : [];
  if (!commands.length) problems.push(`${rel}: commands 为空（未执行任何编译/测试命令）`);
  for (const c of commands) {
    if (typeof c?.cmd !== 'string' || !c.cmd.trim()) problems.push(`${rel}: commands 存在缺少 cmd 的条目`);
    if (c?.exitCode !== 0) problems.push(`${rel}: 命令非零退出（exit=${c?.exitCode}）：${c?.cmd ?? '(空)'}`);
  }

  const tests = data?.tests ?? {};
  const executed = Number(tests.executed ?? 0);
  const passed = Number(tests.passed ?? 0);
  const failed = Number(tests.failed ?? 0);
  if (!(executed > 0)) problems.push(`${rel}: tests.executed=${executed}，未执行测试不得视为通过`);
  if (executed > 0 && passed + failed !== executed) {
    problems.push(`${rel}: tests.passed(${passed}) + failed(${failed}) ≠ executed(${executed})`);
  }
  if (failed > 0) problems.push(`${rel}: tests.failed=${failed}`);

  if (data?.phase === '04-development') {
    const hasCompile = commands.some(
      (c) => typeof c?.cmd === 'string' && /gradlew|mvnw|\bmvn\b|javac|build:type|tsc/i.test(c.cmd) && /compile|build|assemble|typecheck/i.test(c.cmd),
    );
    if (!hasCompile) problems.push(`${rel}: 04 至少需要一条 server/frontend 编译命令（gradlew compile / build:type）`);
  }
  if (data?.phase === '05-testing') {
    const hasTestGate = commands.some((c) => typeof c?.cmd === 'string' && /test-gate\.mjs/.test(c.cmd));
    if (!hasTestGate) problems.push(`${rel}: 05 至少需要一条 test-gate 命令`);
  }

  if (problems.length) {
    for (const p of problems) console.error(`[stage-close:check] ✗ ${p}`);
    console.error(`[stage-close:check] 失败 ${problems.length} 项：${rel}`);
    process.exit(1);
  }
  console.log(`[stage-close:check] 通过：${rel}（命令 ${commands.length} 条，executed=${executed}）`);
}

main();
