#!/usr/bin/env node
/**
 * context.mjs — 按需上下文检查点（零依赖，Node 标准库）。
 *
 * 只做「写摘要 + 换窗交接」，不做压缩、不做 token 计量、不自动删档。
 * 控制面规则见 AGENTS.md §0.8；操作手册见
 * .agents/skills/context-checkpoint/SKILL.md。
 *
 * 用法：
 *   node scripts/context.mjs save --title <t> [--phase <p>] [--file <md> | --text <s>]
 *                                 [--ref <p>]... [--tag <t>]...
 *   node scripts/context.mjs list [--limit 20]
 *   node scripts/context.mjs search "<keyword>"
 *   node scripts/context.mjs show <id>
 *   node scripts/context.mjs status
 *   node scripts/context.mjs prune --keep 20 --yes
 *
 * 存储：默认 <cwd>/runtime/tmp/context/（不入库）；可用 CONTEXT_STORE_DIR 覆盖。
 * 退出码：0 成功 / 1 运行时失败 / 2 用法错误 / 3 检查点文件与索引校验不一致。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

const USAGE = `用法：
  node scripts/context.mjs save --title <t> [--phase <p>] [--file <md> | --text <s>] [--ref <p>]... [--tag <t>]...
  node scripts/context.mjs list [--limit 20]
  node scripts/context.mjs search "<keyword>"
  node scripts/context.mjs show <id>
  node scripts/context.mjs status
  node scripts/context.mjs prune --keep 20 --yes`;

const STORE_DIR = process.env.CONTEXT_STORE_DIR
  ? process.env.CONTEXT_STORE_DIR
  : join(process.cwd(), 'runtime', 'tmp', 'context');
const INDEX_FILE = join(STORE_DIR, 'index.jsonl');

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}

/** 写操作必须落在有 AGENTS.md 的工程根，避免在子仓/子目录误建 runtime/。 */
function assertProjectRoot(command) {
  if (process.env.CONTEXT_STORE_DIR) return;
  if (existsSync(join(process.cwd(), 'AGENTS.md'))) return;
  fail(
    `[context] ${command} 必须在工程根目录执行（当前 cwd 下没有 AGENTS.md）：${process.cwd()}\n` +
      '如需自定义位置，请显式设置 CONTEXT_STORE_DIR。',
    2,
  );
}

function parseArgs(argv) {
  const positional = [];
  const flags = { ref: [], tag: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    const key = token.slice(2);
    if (key === 'yes') {
      flags.yes = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) fail(`缺少 --${key} 的取值\n\n${USAGE}`, 2);
    i += 1;
    if (key === 'ref' || key === 'tag') flags[key].push(value);
    else flags[key] = value;
  }
  return { positional, flags };
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function readIndex() {
  if (!existsSync(INDEX_FILE)) return [];
  const entries = [];
  for (const line of readFileSync(INDEX_FILE, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      entries.push(JSON.parse(trimmed));
    } catch {
      console.error(`[context] 跳过损坏的索引行：${trimmed.slice(0, 80)}`);
    }
  }
  return entries;
}

function writeIndex(entries) {
  mkdirSync(STORE_DIR, { recursive: true });
  const tmp = `${INDEX_FILE}.${randomUUID()}.tmp`;
  writeFileSync(tmp, entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''), 'utf8');
  renameSync(tmp, INDEX_FILE);
}

function renderMarkdown(meta, body) {
  const lines = [`# ${meta.title}`, '', `- id: ${meta.id}`, `- title: ${meta.title}`];
  if (meta.phase) lines.push(`- phase: ${meta.phase}`);
  lines.push(`- createdAt: ${meta.createdAt}`);
  lines.push(`- refs: ${meta.refs.length ? meta.refs.join(', ') : '（无）'}`);
  lines.push(`- tags: ${meta.tags.length ? meta.tags.join(', ') : '（无）'}`);
  lines.push('', '---', '', body.trim(), '');
  return lines.join('\n');
}

function cmdSave(argv) {
  assertProjectRoot('save');
  const { flags } = parseArgs(argv);
  const title = (flags.title || '').trim();
  if (!title) fail(`save 需要 --title\n\n${USAGE}`, 2);
  if (!flags.file && flags.text === undefined) fail(`save 需要 --file 或 --text\n\n${USAGE}`, 2);

  let body;
  if (flags.file) {
    const file = flags.file;
    if (!existsSync(file)) fail(`--file 不存在：${file}`, 1);
    body = readFileSync(file, 'utf8');
  } else {
    body = flags.text;
  }

  const id = `cp-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();
  const meta = {
    id,
    title,
    phase: flags.phase || '',
    createdAt,
    refs: flags.ref,
    tags: flags.tag,
  };
  const markdown = renderMarkdown(meta, body);
  const buffer = Buffer.from(markdown, 'utf8');

  mkdirSync(STORE_DIR, { recursive: true });
  const fileName = `${id}.md`;
  const filePath = join(STORE_DIR, fileName);
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  writeFileSync(tmp, buffer);
  renameSync(tmp, filePath);

  writeIndex([
    ...readIndex(),
    { ...meta, bytes: buffer.length, sha256: sha256(buffer), file: fileName },
  ]);

  console.log(`已保存检查点 ${id}`);
  console.log(`  文件：${filePath}`);
  console.log(`  标题：${title}${meta.phase ? `（阶段 ${meta.phase}）` : ''}`);
}

function cmdList(argv) {
  const { flags } = parseArgs(argv);
  const limit = Number(flags.limit || 20);
  if (!Number.isFinite(limit) || limit <= 0) fail(`--limit 必须是正整数\n\n${USAGE}`, 2);
  const entries = readIndex().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  if (!entries.length) {
    console.log(`没有检查点（store: ${STORE_DIR}）`);
    return;
  }
  for (const entry of entries.slice(0, limit)) {
    const tags = entry.tags?.length ? ` [${entry.tags.join(',')}]` : '';
    console.log(`${entry.id}  ${entry.createdAt}  ${entry.title}${tags}  refs=${entry.refs?.length || 0}`);
  }
}

function cmdSearch(argv) {
  const { positional } = parseArgs(argv);
  const keyword = (positional[0] || '').trim();
  if (!keyword) fail(`search 需要关键词\n\n${USAGE}`, 2);
  const needle = keyword.toLowerCase();
  const entries = readIndex();
  const hits = [];
  for (const entry of entries) {
    const filePath = join(STORE_DIR, entry.file);
    let body = '';
    try {
      body = readFileSync(filePath, 'utf8');
    } catch {
      body = '';
    }
    const haystack = `${entry.title}\n${entry.phase || ''}\n${(entry.refs || []).join('\n')}\n${(entry.tags || []).join('\n')}\n${body}`;
    if (haystack.toLowerCase().includes(needle)) hits.push(entry);
  }
  if (!hits.length) {
    console.log(`未命中：${keyword}`);
    return;
  }
  for (const entry of hits) {
    const filePath = join(STORE_DIR, entry.file);
    const lines = [];
    try {
      for (const line of readFileSync(filePath, 'utf8').split(/\r?\n/)) {
        if (line.toLowerCase().includes(needle)) lines.push(line.trim());
      }
    } catch {
      /* 文件缺失时仍报 id 命中 */
    }
    console.log(`命中 ${entry.id}  ${entry.title}`);
    for (const line of lines.slice(0, 3)) console.log(`  ${line.slice(0, 160)}`);
  }
}

function cmdShow(argv) {
  const { positional } = parseArgs(argv);
  const id = (positional[0] || '').trim();
  if (!id) fail(`show 需要检查点 id\n\n${USAGE}`, 2);
  const entry = readIndex().find((e) => e.id === id);
  if (!entry) fail(`未找到检查点：${id}`, 2);
  const filePath = join(STORE_DIR, entry.file);
  if (!existsSync(filePath)) fail(`检查点文件缺失：${filePath}`, 3);
  const buffer = readFileSync(filePath);
  if (entry.sha256 && sha256(buffer) !== entry.sha256) {
    fail(`检查点 ${id} 内容与索引记录不一致（文件被改动？）：${filePath}`, 3);
  }
  process.stdout.write(buffer.toString('utf8'));
}

function cmdStatus() {
  const entries = readIndex();
  const bytes = entries.reduce((sum, e) => sum + (e.bytes || 0), 0);
  console.log(`store：${STORE_DIR}`);
  console.log(`条数：${entries.length}`);
  console.log(`总字节：${bytes}`);
  if (entries.length) {
    const latest = entries.reduce((a, b) => (String(a.createdAt) >= String(b.createdAt) ? a : b));
    console.log(`最新：${latest.id}  ${latest.createdAt}  ${latest.title}`);
  }
  console.log('提示：本工具不做 token 估算、不自动清理。');
}

function cmdPrune(argv) {
  assertProjectRoot('prune');
  const { flags } = parseArgs(argv);
  const keep = Number(flags.keep);
  if (!Number.isFinite(keep) || keep < 0) fail(`prune 需要 --keep <非负整数>\n\n${USAGE}`, 2);
  if (!flags.yes) fail('prune 是破坏性操作，必须显式加 --yes', 2);

  const entries = readIndex();
  const sorted = [...entries].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const drop = sorted.slice(keep);
  if (!drop.length) {
    console.log(`无需清理（共 ${entries.length} 条，保留 ${keep}）`);
    return;
  }
  let removed = 0;
  for (const entry of drop) {
    const filePath = join(STORE_DIR, entry.file);
    if (existsSync(filePath)) {
      unlinkSync(filePath);
      removed += 1;
    }
  }
  writeIndex(sorted.slice(0, keep));
  console.log(`已清理 ${drop.length} 条（删除文件 ${removed} 个，保留 ${Math.min(keep, entries.length)} 条）`);
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case 'save':
      return cmdSave(rest);
    case 'list':
      return cmdList(rest);
    case 'search':
      return cmdSearch(rest);
    case 'show':
      return cmdShow(rest);
    case 'status':
      return cmdStatus();
    case 'prune':
      return cmdPrune(rest);
    case undefined:
    case '-h':
    case '--help':
      console.log(USAGE);
      return process.exit(command === undefined ? 2 : 0);
    default:
      return fail(`未知命令：${command}\n\n${USAGE}`, 2);
  }
}

main();
