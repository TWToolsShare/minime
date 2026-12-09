#!/usr/bin/env node
// 阶段关闭证据：真实执行编译 / 测试后写 closeout.json，失败不写「成功」文件。
//
//   node scripts/stage-close.mjs --phase 04-development [--run-id <id>] [--tests unit|story|security|none]
//   node scripts/stage-close.mjs --phase 05-testing [--run-id <id>] [--tests security,story] [--test-result <json>]
//
// 命令来源：.scaffold/verify.json 的 `phases[<phase>]`（缺省回退顶层 `commands[]`）。
// 测试来源：默认 04 → unit、05 → security（调用 scripts/test-gate.mjs）；`--test-result` 复用已有结果。
// 退出码：0 通过并写出 closeout；1 任一命令非零 / 测试未执行 / 测试失败；2 用法错误。
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitSha, gitWorktreeState, writeSession } from './lib/evidence-meta.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');
const PHASES = new Set(['04-development', '05-testing']);

function fail(message, code = 1) {
  console.error(`[stage-close] ${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (['--phase', '--run-id', '--tests', '--test-result', '--out', '--config'].includes(a)) {
      const v = argv[i + 1];
      if (v === undefined) fail(`${a} 需要一个值`, 2);
      opts[a.slice(2)] = v;
      i += 1;
    } else if (a === '--help' || a === '-h') {
      opts.help = true;
    } else {
      fail(`未知参数：${a}`, 2);
    }
  }
  return opts;
}

function loadCommands(configPath, phase) {
  if (!existsSync(configPath)) return [];
  let cfg;
  try {
    cfg = JSON.parse(readFileSync(configPath, 'utf8'));
  } catch (error) {
    fail(`.scaffold/verify.json 解析失败：${error.message}`);
  }
  const byPhase = cfg?.phases?.[phase];
  const list = Array.isArray(byPhase) ? byPhase : Array.isArray(cfg?.commands) ? cfg.commands : [];
  return list.filter((x) => typeof x === 'string' && x.trim());
}

function runCommand(cmd) {
  const startedMs = Date.now();
  console.log(`[stage-close] $ ${cmd}`);
  const r = spawnSync(cmd, {
    cwd: ROOT,
    shell: true,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  });
  const durationMs = Date.now() - startedMs;
  const exitCode = r.status === null ? 124 : r.status;
  const tail = String(r.stderr || r.stdout || '').split(/\r?\n/).filter(Boolean).slice(-3).join(' | ');
  if (exitCode !== 0) console.error(`[stage-close] 命令失败（exit=${exitCode}）：${tail}`);
  return { cmd, cwd: ROOT, exitCode, durationMs };
}

function readTestResult(file, runId) {
  if (!existsSync(file)) fail(`测试结果缺失：${relative(ROOT, file) || file}（${runId}）`);
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    return fail(`测试结果解析失败：${error.message}`);
  }
}

function runTests(sub, runId) {
  const script = join(SCRIPT_DIR, 'test-gate.mjs');
  if (!existsSync(script)) fail(`测试门禁脚本缺失：${relative(ROOT, script)}`);
  const args = [script, sub, '--run-id', runId];
  if (sub === 'story') args.push('--all');
  console.log(`[stage-close] $ node scripts/test-gate.mjs ${sub}${sub === 'story' ? ' --all' : ''} --run-id ${runId}`);
  const startedMs = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: process.env });
  const durationMs = Date.now() - startedMs;
  const exitCode = r.status === null ? 124 : r.status;
  const resultPath = join(ROOT, '.weave', 'test', `test-result-${runId}.json`);
  const command = {
    cmd: `node scripts/test-gate.mjs ${sub}`,
    cwd: ROOT,
    exitCode,
    durationMs,
    kind: 'test-gate',
    sub,
  };
  if (exitCode !== 0 && !existsSync(resultPath)) {
    const tail = String(r.stderr || r.stdout || '').split(/\r?\n/).filter(Boolean).slice(-3).join(' | ');
    console.error(`[stage-close] 测试门禁失败（exit=${exitCode}）：${tail}`);
  }
  return { command, result: existsSync(resultPath) ? readTestResult(resultPath, runId) : null, resultPath, exitCode };
}

function normalizeTests(result, runId, resultPath) {
  const summary = result?.summary ?? {};
  const executed = Number(summary.executed ?? 0);
  const failed = Number(summary.failed ?? 0);
  const skipped = Number(summary.skipped ?? 0);
  return {
    executed,
    // passed 口径对齐「实际执行的用例数」：一个选择器可能执行多个 @Test（如 SecurityIT 3 个），
    // test-gate 的 selections.passed 只统计选择器条目，不能直接当用例通过数。
    passed: executed > 0 ? Math.max(0, executed - failed - skipped) : Number(summary.passed ?? 0),
    failed,
    skipped,
    runIds: [result?.runId ?? runId].filter(Boolean),
    resultPaths: resultPath ? [relative(ROOT, resultPath).split('\\').join('/')] : [],
  };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.phase) {
    console.log(
      '用法：node scripts/stage-close.mjs --phase <04-development|05-testing> [--run-id <id>] ' +
        '[--tests unit|story|security|none] [--test-result <json>] [--out <path>]',
    );
    if (!opts.phase) process.exit(2);
    return;
  }
  const phase = opts.phase;
  if (!PHASES.has(phase)) fail(`不支持的阶段：${phase}（可选：${[...PHASES].join(' / ')}）`, 2);

  const runId = opts['run-id'] || process.env.WEAVE_RUN_ID || `${Date.now()}`;
  if (!/^[A-Za-z0-9._-]+$/.test(runId)) fail(`非法 runId：${runId}（只允许字母数字 . _ -）`, 2);

  const configPath = resolve(ROOT, opts.config || join('.scaffold', 'verify.json'));
  const commands = loadCommands(configPath, phase).map(runCommand);
  const failedCommands = commands.filter((c) => c.exitCode !== 0);
  if (phase === '04-development' && commands.length === 0) {
    fail('04-development 需要至少一条编译命令（在 .scaffold/verify.json 的 phases["04-development"] 配置）');
  }

  // 05 可一次跑多类测试：`--tests security,story`（默认仍为 security，保持旧行为）。
  const testsArg = opts.tests ?? (phase === '05-testing' ? 'security' : 'unit');
  const subs = [...new Set(String(testsArg).split(',').map((s) => s.trim()).filter(Boolean))];
  const allowed = new Set(['unit', 'story', 'security', 'none']);
  const unknown = subs.filter((s) => !allowed.has(s));
  if (!subs.length || unknown.length) fail(`--tests 只支持 ${[...allowed].join(' / ')}；收到：${testsArg}`, 2);
  if (subs.includes('none') && subs.length > 1) fail('--tests none 不能与其它测试类型组合', 2);
  if (opts['test-result'] && subs.length > 1) fail('--tests 多个类型时不能与 --test-result 组合', 2);

  const tests = { executed: 0, passed: 0, failed: 0, skipped: 0, runIds: [], resultPaths: [] };
  let testExitCode = 0;
  if (!subs.includes('none')) {
    if (opts['test-result']) {
      const file = resolve(ROOT, opts['test-result']);
      const reused = normalizeTests(readTestResult(file, runId), runId, file);
      Object.assign(tests, reused);
      const command = {
        cmd: `reuse test-result ${opts['test-result']}`,
        cwd: ROOT,
        exitCode: tests.failed === 0 && tests.executed > 0 ? 0 : 1,
        durationMs: 0,
        kind: 'test-gate',
        sub: subs[0],
      };
      commands.push(command);
      testExitCode = command.exitCode;
    } else {
      for (const sub of subs) {
        const subRunId = subs.length > 1 ? `${runId}-${sub}` : runId;
        const r = runTests(sub, subRunId);
        commands.push(r.command);
        const part = normalizeTests(r.result, subRunId, r.resultPath);
        tests.executed += part.executed;
        tests.passed += part.passed;
        tests.failed += part.failed;
        tests.skipped += part.skipped;
        tests.runIds.push(...part.runIds);
        tests.resultPaths.push(...part.resultPaths);
        if (r.exitCode !== 0) testExitCode = r.exitCode;
      }
    }
  }

  const outPath = resolve(ROOT, opts.out || join('docs', phase, 'closeout.json'));
  const ok =
    failedCommands.length === 0 &&
    testExitCode === 0 &&
    tests.executed > 0 &&
    tests.failed === 0 &&
    tests.skipped === 0;

  if (!ok) {
    // 失败不得留下旧的成功文件（否则 check-stage-close 会继续放行）。
    if (existsSync(outPath)) rmSync(outPath, { force: true });
    const reasons = [];
    if (failedCommands.length) reasons.push(`${failedCommands.length} 条命令非零退出`);
    if (tests.executed === 0) reasons.push('测试实际执行数为 0');
    if (tests.failed > 0) reasons.push(`测试失败 ${tests.failed} 项`);
    if (tests.skipped > 0) reasons.push(`测试跳过 ${tests.skipped} 项`);
    if (testExitCode !== 0) reasons.push(`test-gate exit=${testExitCode}`);
    fail(`阶段 ${phase} 关闭失败：${reasons.join('；')}（未写 closeout）`);
  }

  const model = process.env.WEAVE_MODEL || process.env.MODEL_NAME || '';
  const provider = process.env.WEAVE_PROVIDER || '';
  // 阶段会话证据必须在阶段内产生：关闭成功即写 runtime/evidence/<stage>/session.json。
  const sessionFile = writeSession(ROOT, join(ROOT, 'runtime', 'evidence'), { stage: phase.slice(0, 2), model, provider });
  const closeout = {
    schemaVersion: 1,
    phase,
    runId,
    gitSha: gitSha(ROOT),
    ...gitWorktreeState(ROOT),
    model,
    generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    commands,
    tests,
    evidencePaths: tests.resultPaths,
  };
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(closeout, null, 2)}\n`, 'utf8');
  console.log(
    `[stage-close] ${phase} 关闭通过：命令 ${commands.length} 条，测试 executed=${tests.executed} passed=${tests.passed} -> ` +
      `${relative(ROOT, outPath).split('\\').join('/')}；session -> ${relative(ROOT, sessionFile).split('\\').join('/')}`,
  );
}

main();
