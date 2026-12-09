#!/usr/bin/env node
/**
 * `check-mobile-targets` —— 移动端编译目标三方一致门禁（P5 §6.4 第 2 条）。
 *
 * 「配了 rn 却没构建」「构建了没声明」都必须失败。三方来源：
 *   1. `app/config/index.ts` 的 `export const mobileTargets = [...]`
 *   2. `app/package.json` 的 `build:h5` / `build:weapp` / `build:rn` scripts
 *   3. `.scaffold/params.json` 的 `mobileTargets`（生成器落痕；缺失时跳过该项）
 *
 * 规则码：
 *   mt.no-config         找不到 config 或 mobileTargets 声明
 *   mt.bad-target        声明了 h5 / weapp / rn 之外的目标
 *   mt.missing-script    声明了目标但 package.json 无对应 build:<target>
 *   mt.undeclared-target package.json 有 build:<target> 但 mobileTargets 未声明
 *   mt.params-mismatch   params.json 与 config 声明不一致
 *
 * 用法：node scripts/check-mobile-targets.mjs [--root .] [--json]
 * 退出码：0 通过；1 不一致；2 无法解析。
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const KNOWN_TARGETS = ['h5', 'weapp', 'rn'];

/**
 * 保留脚本：`rn` 需要原生壳与 Metro，模板恒提供 `build:rn` 但默认不声明为目标，
 * 由使用方显式 `--mobile-targets ...,rn` 后才纳入构建矩阵。故「有脚本未声明」不算违规；
 * 反方向（声明了却没脚本）仍是失败。
 */
const OPTIONAL_TARGET_SCRIPTS = new Set(['rn']);

function findProjectRoot(start) {
  let dir = resolve(start ?? process.cwd());
  for (;;) {
    if (existsSync(join(dir, '.scaffold', 'manifest.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start ?? process.cwd());
    dir = parent;
  }
}

/** 从 config/index.ts 文本里解析 `mobileTargets = ['h5', 'weapp']`。 */
export function parseDeclaredTargets(source) {
  const match = /mobileTargets\s*(?::[^=]+)?=\s*\[([^\]]*)\]/.exec(source);
  if (!match) return null;
  return [...match[1].matchAll(/['"]([a-zA-Z0-9_-]+)['"]/g)].map((m) => m[1]);
}

export function checkMobileTargets({ root } = {}) {
  const projectRoot = findProjectRoot(root);
  const findings = [];
  const configCandidates = [join(projectRoot, 'app', 'config', 'index.ts'), join(projectRoot, 'app', 'config', 'index.js')];
  const configPath = configCandidates.find((p) => existsSync(p));
  if (!configPath) {
    return { ok: false, projectRoot, declared: [], scripts: [], findings: [{ code: 'mt.no-config' }] };
  }

  const declared = parseDeclaredTargets(readFileSync(configPath, 'utf8'));
  if (!declared) {
    return { ok: false, projectRoot, declared: [], scripts: [], findings: [{ code: 'mt.no-config' }] };
  }
  for (const t of declared) {
    if (!KNOWN_TARGETS.includes(t)) findings.push({ code: 'mt.bad-target', target: t });
  }

  const pkgPath = join(projectRoot, 'app', 'package.json');
  if (!existsSync(pkgPath)) {
    findings.push({ code: 'mt.no-config', detail: '缺少 app/package.json' });
    return { ok: false, projectRoot, declared, scripts: [], findings };
  }
  const scripts = Object.keys(JSON.parse(readFileSync(pkgPath, 'utf8')).scripts ?? {});
  const scriptTargets = scripts
    .map((name) => /^build:([a-zA-Z0-9_-]+)$/.exec(name)?.[1])
    .filter((t) => Boolean(t));

  for (const t of declared) {
    if (!scriptTargets.includes(t)) findings.push({ code: 'mt.missing-script', target: t });
  }
  for (const t of scriptTargets) {
    if (declared.includes(t) || !KNOWN_TARGETS.includes(t) || OPTIONAL_TARGET_SCRIPTS.has(t)) continue;
    findings.push({ code: 'mt.undeclared-target', target: t });
  }

  const paramsPath = join(projectRoot, '.scaffold', 'params.json');
  if (existsSync(paramsPath)) {
    const params = JSON.parse(readFileSync(paramsPath, 'utf8'));
    const fromParams = Array.isArray(params.mobileTargets) ? params.mobileTargets : null;
    if (fromParams) {
      const a = [...fromParams].sort().join(',');
      const b = [...declared].sort().join(',');
      if (a !== b) findings.push({ code: 'mt.params-mismatch', detail: `params=${a} config=${b}` });
    }
  }

  return { ok: findings.length === 0, projectRoot, declared, scripts: scriptTargets, findings };
}

function main() {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  let root;
  for (let i = 0; i < argv.length; i += 1) if (argv[i] === '--root') root = argv[++i];
  const report = checkMobileTargets({ root });
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    for (const f of report.findings) {
      console.error(`  ✗ ${f.code}${f.target ? ` ${f.target}` : ''}${f.detail ? `：${f.detail}` : ''}`);
    }
    if (report.ok) {
      console.log(`[check-mobile-targets] 通过 ✓（targets: ${report.declared.join(', ') || '(无)'}）`);
    }
  }
  process.exit(report.ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
