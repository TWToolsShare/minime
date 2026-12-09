/**
 * 证据元数据公共实现：git 状态 / 脚手架版本 / 阶段会话（session.json）。
 *
 * evidence.mjs（显式 `session` 子命令）与 stage-close.mjs（阶段关闭自动写 session）共用，
 * 避免两处各写一份字段定义导致形状漂移。
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function gitSha(root) {
  const r = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  return r.status === 0 ? String(r.stdout || '').trim() : '';
}

/** 工作区状态：gitDirty + status/diff 摘要。 */
export function gitWorktreeState(root) {
  const status = spawnSync('git', ['-C', root, 'status', '--porcelain'], { encoding: 'utf8' });
  const diff = spawnSync('git', ['-C', root, 'diff', '--stat'], { encoding: 'utf8' });
  const statusText = String(status.stdout || '');
  const digest = createHash('sha256').update(`${statusText}\n${String(diff.stdout || '')}`).digest('hex');
  return { gitDirty: statusText.trim().length > 0, statusDigest: digest };
}

export function scaffoldVersion(root) {
  const file = join(root, '.scaffold', 'manifest.json');
  if (!existsSync(file)) return '';
  try {
    return String(JSON.parse(readFileSync(file, 'utf8')).scaffoldVersion || '');
  } catch {
    return '';
  }
}

/** 阶段级会话元数据（字段形状固定，新增字段只做增量）。 */
export function sessionMeta(root, { stage, model = '', provider = '' }) {
  return {
    schemaVersion: 1,
    stage,
    model,
    provider,
    scaffoldVersion: scaffoldVersion(root),
    gitSha: gitSha(root),
    ...gitWorktreeState(root),
    node: process.version,
    os: `${process.platform} ${process.arch}`,
    generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
  };
}

/** 写 `runtime/evidence/<stage>/session.json`（stage 为短号 00–06，与 evidence run 目录一致）。 */
export function writeSession(root, out, { stage, model = '', provider = '' }) {
  const dir = join(out, stage);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'session.json');
  writeFileSync(file, `${JSON.stringify(sessionMeta(root, { stage, model, provider }), null, 2)}\n`);
  return file;
}
