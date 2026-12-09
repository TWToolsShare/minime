#!/usr/bin/env node
// 证据索引门禁（06 交付前，只读、零依赖）。
//
//   node scripts/check-evidence.mjs [--json]
//
// 校验：
//   1. runtime/evidence/index.json 存在且为数组；
//   2. stage 00–06 每个阶段至少 1 条运行证据；
//   3. 每条证据含 runId / model / provider / gitSha / counts / exitCode；
//   4. 04 / 05 阶段存在 session.json（阶段会话元数据）。
// 退出码：0 通过；1 存在问题；2 用法错误。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(SCRIPT_DIR, '..');
const EVIDENCE_DIR = join(ROOT, 'runtime', 'evidence');
const INDEX = join(EVIDENCE_DIR, 'index.json');
const STAGES = ['00', '01', '02', '03', '04', '05', '06'];
const SESSION_STAGES = { '04': ['04', '04-development'], '05': ['05', '05-testing'] };
const SESSION_FIELDS = ['model', 'provider', 'scaffoldVersion', 'gitSha', 'node', 'os'];

function readJson(file) {
  try {
    return { ok: true, value: JSON.parse(readFileSync(file, 'utf8')) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function checkEntry(entry, i, problems) {
  const where = `index.json[${i}]`;
  for (const key of ['runId', 'model', 'provider', 'gitSha', 'counts', 'exitCode']) {
    if (!(key in entry)) problems.push(`${where} 缺字段 ${key}`);
  }
  if (!entry.runId) problems.push(`${where} runId 为空`);
  if (entry.counts !== undefined && (typeof entry.counts !== 'object' || entry.counts === null)) {
    problems.push(`${where} counts 不是对象`);
  }
  if (entry.exitCode !== undefined && typeof entry.exitCode !== 'number') {
    problems.push(`${where} exitCode 不是数字`);
  }
}

function checkSession(stage, candidates, problems) {
  const found = candidates.map((name) => join(EVIDENCE_DIR, name, 'session.json')).find((file) => existsSync(file));
  if (!found) {
    problems.push(`阶段 ${stage} 缺 session.json（runtime/evidence/${stage}/session.json）`);
    return;
  }
  const parsed = readJson(found);
  if (!parsed.ok) {
    problems.push(`session.json 解析失败：${parsed.error}`);
    return;
  }
  for (const key of SESSION_FIELDS) {
    if (!(key in parsed.value)) problems.push(`${stage}/session.json 缺字段 ${key}`);
  }
}

function main() {
  const json = process.argv.includes('--json');
  const problems = [];

  if (!existsSync(INDEX)) {
    problems.push('runtime/evidence/index.json 不存在（06 交付不得引用不存在的索引）');
  } else {
    const parsed = readJson(INDEX);
    if (!parsed.ok) {
      problems.push(`index.json 解析失败：${parsed.error}`);
    } else if (!Array.isArray(parsed.value)) {
      problems.push('index.json 不是数组');
    } else {
      parsed.value.forEach((entry, i) => checkEntry(entry ?? {}, i, problems));
      const seen = new Set(parsed.value.map((e) => String(e?.stage ?? '')));
      const succeeded = new Set(parsed.value.filter((e) => Number(e?.exitCode) === 0).map((e) => String(e.stage)));
      for (const stage of STAGES) {
        if (!seen.has(stage)) problems.push(`阶段 ${stage} 没有任何运行证据`);
        else if (!succeeded.has(stage)) problems.push(`阶段 ${stage} 只有失败记录，没有成功完成的运行证据`);
      }
    }
  }
  for (const [stage, candidates] of Object.entries(SESSION_STAGES)) checkSession(stage, candidates, problems);

  if (json) {
    console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  } else if (problems.length) {
    for (const p of problems) console.error(`[check-evidence] ${p}`);
  } else {
    console.log('[check-evidence] 证据索引完整（00–06 各 ≥1、字段齐全、04/05 session 存在）');
  }
  process.exit(problems.length ? 1 : 0);
}

main();
