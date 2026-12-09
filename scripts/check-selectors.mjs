#!/usr/bin/env node
// 测试选择器链一致性校验（零依赖、跨平台、只读）。
//
//   node scripts/check-selectors.mjs [--json] [--schema-only]
//
// 链路：plan.json ⊆ test-design.json ⊆ 实际测试文件/类。
//   - plan stories[].integration_test.selector 必须出现在 test-design stories[].integration_tests；
//   - plan stories[].use_cases[].unit_tests[].selector 必须出现在 test-design useCases[].unit_tests；
//   - server 选择器必须以 `.scaffold/params.json` 的工程包名（packageName / package）为前缀；
//   - server 选择器（FQCN）须在 server/ 下存在同名类文件；
//   - frontend 选择器须存在对应 spec 文件（去掉 frontend/ 前缀与 #case）。
//   --schema-only：只校验 plan/test-design 形状 + 包名（03 阶段尚无可定位的测试类）。
// 逃生口：WEAVE_ALLOW_SELECTOR_PKG_MISMATCH=1 跳过包名前缀校验（仅旧工程排障，不得用于新工程）。
// 退出码：0 一致；1 存在问题；2 用法错误。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isDirectRun } from './lib/direct-run.mjs';
import { joinPlanAndDesign, normalizeTestDesign } from './lib/plan-contract.mjs';

const ROOT = process.cwd();

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function latestDir(parent) {
  if (!existsSync(parent)) return null;
  const dirs = readdirSync(parent).filter((name) => statSync(join(parent, name)).isDirectory()).sort();
  return dirs.length ? join(parent, dirs[dirs.length - 1]) : null;
}

function findByName(root, name, exts) {
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of readdirSync(dir)) {
      const abs = join(dir, entry);
      const st = statSync(abs);
      if (st.isDirectory()) stack.push(abs);
      else if (exts.some((ext) => entry === `${name}${ext}`)) return abs;
    }
  }
  return null;
}

/** 工程包名：`.scaffold/params.json` 的 packageName，兼容既有工程的 package / groupId。 */
function projectPackage(root) {
  const file = join(root, '.scaffold', 'params.json');
  if (!existsSync(file)) return '';
  try {
    const params = readJson(file);
    return String(params.packageName ?? params.package ?? params.groupId ?? '');
  } catch {
    return '';
  }
}

/** 只读校验：返回问题列表。 */
export function checkSelectors(root, { schemaOnly = false } = {}) {
  const problems = [];
  const pkg = projectPackage(root);
  const planFile = join(root, 'docs', '00-plan', 'plan.json');
  if (!existsSync(planFile)) return ['缺少 docs/00-plan/plan.json'];
  const plan = readJson(planFile);

  const tdRoot = join(root, 'docs', '03-system-design', 'test-design');
  const tdDir = latestDir(tdRoot);
  if (!tdDir || !existsSync(join(tdDir, 'test-design.json'))) return ['缺少 docs/03-system-design/test-design/*/test-design.json'];
  const tdRaw = readJson(join(tdDir, 'test-design.json'));
  // 三种契约形状（扁平 useCases / 运行时 use_cases / 嵌套 stories[].use_cases）先归一，
  // 否则受支持的形状会被误判「缺少用例」。无法归一时转成门禁失败。
  let td;
  try {
    td = normalizeTestDesign(tdRaw);
  } catch (error) {
    const message = String(error?.value ?? error?.message ?? error);
    return [message.startsWith('test-design 无法归一') ? message : `test-design 无法归一：${message}`];
  }
  if (schemaOnly) {
    try {
      joinPlanAndDesign(plan, tdRaw);
    } catch (error) {
      problems.push(`test-design 与 plan 无法关联：${error?.value ?? error?.message ?? error}`);
    }
  }

  const tdStories = new Map((td.stories ?? []).map((s) => [s.story ?? s.id, s]));
  const tdUseCases = new Map((td.useCases ?? []).map((u) => [u.useCase ?? u.id, u]));
  const serverRoot = join(root, 'server');

  const checkPkg = (selector, where) => {
    if (!selector || !pkg) return;
    if (process.env.WEAVE_ALLOW_SELECTOR_PKG_MISMATCH === '1') return;
    if (!selector.startsWith('frontend/') && !selector.startsWith(`${pkg}.`)) {
      problems.push(`${where}: 服务端选择器 ${selector} 不属于工程包 ${pkg}`);
    }
  };

  const checkLocatable = (selector, where) => {
    if (!selector) return;
    checkPkg(selector, where);
    if (schemaOnly) return;
    if (selector.startsWith('frontend/')) {
      const file = selector.split('#')[0].slice('frontend/'.length);
      const abs = join(root, 'frontend', ...file.split('/'));
      if (!existsSync(abs)) {
        problems.push(`${where}: 前端选择器文件不存在 ${selector}`);
        return;
      }
      if (!readFileSync(abs, 'utf8').trim()) problems.push(`${where}: 前端选择器文件为空 ${selector}`);
      return;
    }
    const cls = selector.split('#')[0].split('.').pop();
    const found = existsSync(serverRoot) ? findByName(serverRoot, cls, ['.java', '.groovy']) : null;
    if (!found) {
      problems.push(`${where}: 服务端选择器类不存在 ${selector}`);
      return;
    }
    // 0 字节空文件 / 只有类壳没有测试方法也算「不可定位」——B6 P-12 暴露过空文件可过的问题。
    const text = readFileSync(found, 'utf8');
    if (!text.trim()) {
      problems.push(`${where}: 服务端选择器文件为空 ${selector}`);
      return;
    }
    if (!/(@Test|@ParameterizedTest|def\s+["']|void\s+[A-Za-z_$][\w$]*\s*\()/.test(text)) {
      problems.push(`${where}: 服务端选择器未包含测试方法 ${selector}`);
    }
  };

  for (const story of plan.stories ?? []) {
    const planned = story.integration_test ?? (story.integration_tests ? story.integration_tests[0] : null);
    const selector = typeof planned === 'string' ? planned : planned?.selector;
    if (!selector) continue;
    const target = tdStories.get(story.id);
    if (!target) {
      problems.push(`test-design 缺少故事 ${story.id}`);
    } else if (!(target.integration_tests ?? []).includes(selector)) {
      problems.push(`plan ${story.id} 的集成选择器 ${selector} 未出现在 test-design`);
    }
    checkLocatable(selector, `plan ${story.id}`);

    for (const useCase of story.use_cases ?? []) {
      const targetUc = tdUseCases.get(useCase.id);
      if (!targetUc) problems.push(`test-design 缺少用例 ${useCase.id}`);
      for (const unit of useCase.unit_tests ?? []) {
        const unitSelector = typeof unit === 'string' ? unit : unit?.selector;
        if (!unitSelector) continue;
        if (targetUc && !(targetUc.unit_tests ?? []).includes(unitSelector)) {
          problems.push(`plan ${useCase.id} 的单元选择器 ${unitSelector} 未出现在 test-design`);
        }
        checkLocatable(unitSelector, `plan ${useCase.id}`);
      }
    }
  }
  return problems;
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log('用法：node scripts/check-selectors.mjs [--json] [--schema-only]');
    return;
  }
  if (args.some((arg) => !['--json', '--schema-only'].includes(arg))) {
    console.error(`未知参数：${args.join(' ')}`);
    process.exit(2);
  }
  const problems = checkSelectors(ROOT, { schemaOnly: args.includes('--schema-only') });
  if (args.includes('--json')) {
    console.log(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  } else if (problems.length) {
    for (const problem of problems) console.error(`[selectors] ${problem}`);
    console.error(`[selectors] 失败 ${problems.length} 项`);
  } else {
    console.log('[selectors] 选择器链一致');
  }
  process.exit(problems.length ? 1 : 0);
}

if (isDirectRun(import.meta.url)) {
  main();
}
