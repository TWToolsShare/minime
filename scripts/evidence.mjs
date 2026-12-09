#!/usr/bin/env node
// 运行证据结构化：包装一条命令，落 JSON + 原始日志 + 索引，供 REV / 发布 checklist 直接复核。
//
//   node scripts/evidence.mjs run --stage 04 --name it [--model qwen3.8:27b] [--out runtime/evidence] -- \
//     ./gradlew :app-profile:integrationTest --tests 'com.x.*IT'
//   node scripts/evidence.mjs report [--stage 04] [--json]
//
// 字段：stage / name / command / cwd / exitCode / durationMs / startedAt / gitSha / model / counts /
//       stdoutPath / stderrPath / gates。
// 退出码：等于被包装命令；用法错误 2。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countExecuted } from './test-gate.mjs';
import { gitSha, gitWorktreeState, writeSession } from './lib/evidence-meta.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');
const DEFAULT_OUT = join(ROOT, 'runtime', 'evidence');

function parseArgs(argv) {
  const [sub, ...rest] = argv;
  const opts = { sub, out: DEFAULT_OUT, json: false, model: process.env.WEAVE_MODEL || process.env.MODEL_NAME || '', provider: process.env.WEAVE_PROVIDER || '' };
  let command = null;
  for (let i = 0; i < rest.length; i += 1) {
    const a = rest[i];
    if (a === '--') {
      command = rest.slice(i + 1);
      break;
    }
    if (a === '--stage' || a === '--name' || a === '--model' || a === '--out' || a === '--provider' || a === '--run-id') {
      const v = rest[++i];
      if (v === undefined) throw new Error(`${a} 需要一个值`);
      opts[a.slice(2)] = v;
    } else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else throw new Error(`未知参数：${a}`);
  }
  return { opts, command };
}

function safe(part) {
  const v = String(part || '').trim();
  if (!v || !/^[A-Za-z0-9._-]+$/.test(v)) throw new Error(`非法 stage/name：${part}（只允许字母数字 . _ -）`);
  return v;
}

// 递归统计 JUnit XML（Gradle 默认落 server/<module>/build/test-results/<task>）。
// sinceMs：只统计本次运行后更新的报告，避免历史 XML 污染计数。
function countJUnit(dir, acc = { tests: 0, failed: 0, skipped: 0, files: 0 }, sinceMs = 0) {
  if (!existsSync(dir)) return acc;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', '.git', 'dist', 'build'].includes(entry.name) && entry.name !== 'build') continue;
      countJUnit(abs, acc, sinceMs);
      continue;
    }
    if (!entry.name.endsWith('.xml')) continue;
    if (sinceMs && statSync(abs).mtimeMs < sinceMs) continue;
    const text = readFileSync(abs, 'utf8');
    const head = /<testsuite\b[^>]*>/.exec(text)?.[0] || '';
    const num = (key) => Number((new RegExp(`${key}="(\\d+)"`).exec(head) || [])[1] || 0);
    acc.tests += num('tests');
    acc.failed += num('failures') + num('errors');
    acc.skipped += num('skipped');
    acc.files += 1;
  }
  return acc;
}

function reportRoots() {
  const roots = [];
  const server = join(ROOT, 'server');
  if (!existsSync(server)) return roots;
  for (const name of readdirSync(server)) {
    const r = join(server, name, 'build', 'test-results');
    if (existsSync(r)) roots.push(r);
  }
  return roots;
}

function collectCounts(output, startedMs) {
  const fromText = countExecuted(output);
  const junit = { tests: 0, failed: 0, skipped: 0, files: 0 };
  for (const root of reportRoots()) countJUnit(root, junit, startedMs);
  // 只认本次运行后更新的 XML（避免历史报告污染计数）
  let fresh = 0;
  for (const root of reportRoots()) {
    for (const f of walkXml(root)) {
      if (statSync(f).mtimeMs >= startedMs) fresh += 1;
    }
  }
  return {
    executed: Math.max(fromText, junit.tests),
    passed: junit.tests ? Math.max(0, junit.tests - junit.failed - junit.skipped) : fromText,
    failed: junit.failed,
    skipped: junit.skipped,
    junitFiles: junit.files,
    freshJunitFiles: fresh,
  };
}

function* walkXml(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) yield* walkXml(abs);
    else if (entry.name.endsWith('.xml')) yield abs;
  }
}

function loadIndex(out) {
  const file = join(out, 'index.json');
  if (!existsSync(file)) return [];
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

/** 阶段级会话元数据：模型 / 提供方 / 脚手架版本 / git / node / os。 */
function session(opts) {
  const stage = safe(opts.stage);
  const file = writeSession(ROOT, resolve(opts.out), { stage, model: opts.model || '', provider: opts.provider || '' });
  console.log(`[evidence] session ${stage} -> ${relative(ROOT, file)}`);
  return file;
}

function writeIndex(out, entries) {
  const sorted = [...entries].sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
  writeFileSync(join(out, 'index.json'), `${JSON.stringify(sorted, null, 2)}\n`);
  const lines = [
    '# 运行证据索引',
    '',
    `- 生成时间：${new Date().toISOString()}`,
    '',
    '| 阶段 | runId | 名称 | 退出码 | 耗时 | 模型 | gitSha | 执行数 | 失败 | 证据 |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const e of sorted) {
    lines.push(
      `| ${e.stage} | ${e.runId ?? '-'} | ${e.name} | ${e.exitCode} | ${Math.round((e.durationMs || 0) / 1000)}s | ${e.model || '(未记录)'} | ` +
        `${(e.gitSha || '').slice(0, 8)} | ${e.counts?.executed ?? 0} | ${e.counts?.failed ?? 0} | \`${e.jsonPath}\` |`,
    );
  }
  writeFileSync(join(out, 'README.md'), `${lines.join('\n')}\n`);
}

function run(opts, command) {
  if (!command || !command.length) throw new Error('run 需要 -- 后的命令');
  const stage = safe(opts.stage);
  const name = safe(opts.name);
  const runId = safe(opts['run-id'] || `${Date.now()}`);
  const out = resolve(opts.out);
  // 每次执行独立目录：同 stage/name 重跑不覆盖旧证据（REQ-005）。
  const runDir = join(out, stage, runId);
  mkdirSync(runDir, { recursive: true });
  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const result = spawnSync(command[0], command.slice(1), {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: process.env,
  });
  const durationMs = Date.now() - startedMs;
  const exitCode = result.status === null ? 124 : result.status;
  const stdout = result.stdout || '';
  const stderr = result.stderr || '';
  const stdoutPath = join(runDir, `${name}.stdout.log`);
  const stderrPath = join(runDir, `${name}.stderr.log`);
  writeFileSync(stdoutPath, stdout);
  writeFileSync(stderrPath, stderr);
  const jsonPath = join(runDir, `${name}.json`);
  const entry = {
    stage,
    name,
    runId,
    command: command.join(' '),
    cwd: ROOT,
    exitCode,
    durationMs,
    startedAt,
    gitSha: gitSha(),
    ...gitWorktreeState(),
    model: opts.model || '',
    provider: opts.provider || '',
    modelSource: opts.model ? (process.env.WEAVE_MODEL === opts.model || process.env.MODEL_NAME === opts.model ? 'env' : 'flag') : 'missing',
    counts: collectCounts(`${stdout}\n${stderr}`, startedMs),
    stdoutPath: relative(ROOT, stdoutPath),
    stderrPath: relative(ROOT, stderrPath),
    jsonPath: relative(ROOT, jsonPath),
    gates: [],
  };
  writeFileSync(jsonPath, `${JSON.stringify(entry, null, 2)}\n`);
  const entries = loadIndex(out);
  entries.push(entry);
  writeIndex(out, entries);
  console.log(`[evidence] ${stage}/${runId}/${name} exit=${exitCode} ${Math.round(durationMs / 1000)}s -> ${relative(ROOT, jsonPath)}`);
  process.exitCode = exitCode;
}

function report(opts) {
  const out = resolve(opts.out);
  const entries = loadIndex(out).filter((e) => !opts.stage || e.stage === opts.stage);
  if (opts.json) {
    console.log(JSON.stringify(entries, null, 2));
    return;
  }
  if (!entries.length) {
    console.log(`[evidence] 无记录${opts.stage ? `（stage ${opts.stage}）` : ''}`);
    return;
  }
  console.log(`[evidence] ${entries.length} 条${opts.stage ? `（stage ${opts.stage}）` : ''}`);
  for (const e of entries) {
    console.log(
      `  - ${e.stage}/${e.runId ?? '-'}/${e.name}: exit=${e.exitCode} ${Math.round(e.durationMs / 1000)}s model=${e.model || '(未记录)'} ` +
        `git=${(e.gitSha || '').slice(0, 8)} executed=${e.counts?.executed ?? 0} failed=${e.counts?.failed ?? 0}`,
    );
  }
}

function main() {
  let parsed;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[evidence] ${error.message}`);
    process.exit(2);
  }
  const { opts, command } = parsed;
  if (opts.help || !opts.sub) {
    console.log('用法：node scripts/evidence.mjs run --stage <s> --name <n> [--run-id <id>] [--model <m>] [--provider <p>] [--out <dir>] -- <command...>');
    console.log('      node scripts/evidence.mjs session --stage <s> [--model <m>] [--provider <p>] [--out <dir>]');
    console.log('      node scripts/evidence.mjs report [--stage <s>] [--json] [--out <dir>]');
    return;
  }
  try {
    if (opts.sub === 'run') run(opts, command);
    else if (opts.sub === 'session') session(opts);
    else if (opts.sub === 'report') report(opts);
    else throw new Error(`未知子命令：${opts.sub}`);
  } catch (error) {
    console.error(`[evidence] ${error.message}`);
    process.exit(2);
  }
}

main();
