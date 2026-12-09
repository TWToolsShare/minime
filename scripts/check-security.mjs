#!/usr/bin/env node
// 安全契约 ↔ 实现一致性校验（零依赖、跨平台、只读）。
//
//   node scripts/check-security.mjs [--json]
//
// 校验：
//   1. 含 bearerAuth 的契约文件必须声明 403（权限不足）；
//   2. 每个 operationId 在 server/ 下必须能定位到 @Operation，且邻近存在
//      @RequiresPermissions / @PreAuthorize（或显式 x-public / x-internal 豁免）。
// 退出码：0 通过；1 存在问题；2 用法错误。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isDirectRun } from './lib/direct-run.mjs';

const ROOT = process.cwd();

function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    const abs = join(dir, name);
    const st = statSync(abs);
    if (st.isDirectory()) walk(abs, exts, out);
    else if (exts.some((ext) => name.endsWith(ext))) out.push(abs);
  }
  return out;
}

/** 只读校验：返回问题列表。 */
export function checkSecurity(root) {
  const contracts = walk(join(root, 'contracts'), ['.yaml', '.yml']).filter(
    // framework/ 是 hexa jar 抽取的只读副本，规则不属于本工程，跳过。
    (file) => !relative(root, file).split('\\').join('/').startsWith('contracts/framework/'),
  );
  if (!contracts.length) return [];
  const problems = [];
  const hasErrorRegistry = existsSync(join(root, 'contracts', 'framework', 'errors.yaml'));

  for (const file of contracts) {
    const rel = relative(root, file).split('\\').join('/');
    const text = readFileSync(file, 'utf8');
    if (!/bearerAuth/.test(text)) continue;
    if (!/\b403\b/.test(text)) {
      problems.push(`${rel}: 含 bearerAuth 但未声明 403 响应`);
      continue;
    }
    const module = /^x-module:\s*([A-Za-z0-9_-]+)/m.exec(text)?.[1];
    const moduleDir = module
      ? [join(root, 'server', `app-${module}`), join(root, 'server', module)].find((dir) => existsSync(dir))
      : null;
    // 按 operationId 切分端点块：403 / x-error-codes 必须落在该端点自己的 responses 内。
    const matches = [...text.matchAll(/operationId:\s*([A-Za-z0-9_-]+)/g)];
    // 契约存在但实现不在本工程（框架 / 其他服务）→ 跳过实现类校验，不误判。
    if (moduleDir) {
      const serverFiles = walk(moduleDir, ['.java', '.groovy']).map((serverFile) => ({
        file: serverFile,
        text: readFileSync(serverFile, 'utf8'),
      }));
      for (const [index, match] of matches.entries()) {
        const operationId = match[1];
        const block = text.slice(match.index, matches[index + 1]?.index ?? text.length);
        checkContractEndpoint({ rel, block, hasErrorRegistry, operationId, problems });
        const hit = serverFiles.find((entry) => new RegExp(`operationId\\s*[=:]\\s*['"]${operationId}['"]`).test(entry.text));
        if (!hit) {
          problems.push(`${rel}: operationId ${operationId} 在 server/${moduleDir.split(/[\\/]/).pop()}/ 下未找到 @Operation 实现（S1）`);
          continue;
        }
        const lines = hit.text.split(/\r?\n/);
        const at = lines.findIndex((line) => new RegExp(`operationId\\s*[=:]\\s*['"]${operationId}['"]`).test(line));
        const window = lines.slice(Math.max(0, at - 40), at + 5).join('\n');
        if (/x-public|x-internal/.test(window)) continue;
        const codes = permissionCodes(window);
        if (!codes.length) {
          problems.push(`${relative(root, hit.file).split('\\').join('/')}: ${operationId} 缺少权限注解（@RequiresPermissions / @PreAuthorize）（S2）`);
          continue;
        }
        const valid = codes.some((code) => {
          if (code.includes('*') || /\b(permitAll|isAuthenticated)\b/i.test(code)) return false;
          return module ? code.startsWith(`${module}:`) && code.slice(module.length + 1).trim() : code.includes(':');
        });
        if (!valid) {
          problems.push(
            `${relative(root, hit.file).split('\\').join('/')}: ${operationId} 权限码应形如 ${module || '<module>'}:<operation> 且不得通配（S2：${codes.join(', ')}）`,
          );
        }
      }
    }
  }
  return problems;
}

/** @RequiresPermissions / @PreAuthorize 内引号包裹的权限码。 */
function permissionCodes(window) {
  const codes = [];
  for (const m of window.matchAll(/@RequiresPermissions\s*\(([\s\S]{0,300}?)\)/g)) {
    for (const q of m[1].matchAll(/["']([^"']+)["']/g)) codes.push(q[1]);
  }
  for (const m of window.matchAll(/@PreAuthorize\s*\(([\s\S]{0,300}?)\)/g)) {
    for (const q of m[1].matchAll(/["']([^"']+)["']/g)) codes.push(q[1]);
  }
  return codes;
}

/** S3：端点自身 responses 必须有 403；有错误码登记表时 403 需引用 403xxx。 */
function checkContractEndpoint({ rel, block, hasErrorRegistry, operationId, problems }) {
  const has403 = /(^|\n)\s*['"]?403['"]?\s*:/.test(block);
  if (!has403) {
    problems.push(`${rel}: ${operationId} 未声明 403 响应（S3）`);
    return;
  }
  if (!hasErrorRegistry) return;
  const has403Code = /['"]?403\d{3}['"]?/.test(block);
  if (!has403Code) problems.push(`${rel}: ${operationId} 的 403 响应需写 x-error-codes 含 403xxx（S3）`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法：node scripts/check-security.mjs [--json]');
    return;
  }
  if (args.some((arg) => arg !== '--json')) {
    console.error(`未知参数：${args.join(' ')}`);
    process.exit(2);
  }
  const problems = checkSecurity(ROOT);
  if (args.includes('--json')) {
    console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  } else if (problems.length) {
    for (const problem of problems) console.error(`[security] ${problem}`);
    console.error(`[security] 失败 ${problems.length} 项`);
  } else {
    console.log('[security] 契约与权限注解一致');
  }
  process.exit(problems.length ? 1 : 0);
}

if (isDirectRun(import.meta.url)) {
  main();
}
