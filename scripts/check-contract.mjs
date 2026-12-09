#!/usr/bin/env node
// 集成契约校验器（脚手架 ↔ DSH 预留接口）——零依赖、跨平台。
// 契约见 spec/integration-contract.md §1（plan.json）/ §2（test-result-<ts>.json）。
//
// 用法：
//   node scripts/check-contract.mjs <file...>              # 校验指定 JSON（按内容自动识别类型）
//   node scripts/check-contract.mjs --auto                 # 扫描 docs/00-plan/plan.json + .weave/test/*.json
//   node scripts/check-contract.mjs <file...> --task-types <path>   # 指定 task_type 词表快照
//   node scripts/check-contract.mjs --coverage             # G1：契约覆盖面（x-module / 无碎片 / 无孤儿）
//   node scripts/check-contract.mjs --endpoints            # G1：契约端点 ↔ 前端模块组件 api_usage 双向对齐
//
// `--endpoints` 口径（方案 §6.5-6）：
// - 契约侧：`contracts/*.yaml`（业务，根级 `x-module`）取 paths×method 的 `operationId`；
//   `contracts/framework/*.yaml` 是只读副本，其端点由六类框架实现消费，不要求业务组件引用。
// - 组件侧：`frontend/src/weave-components/modules/**/openapi/*.yaml` 是**生成副本**（源在 `contracts/`），
//   其 `operationId` 必须逐一在业务契约中存在（悬空即红）；业务契约里的 operationId 若无人引用则告警。
// - 未进入契约阶段（无 `contracts/` 或无业务契约）时告警跳过，不阻断。
// 退出码：0=通过；1=契约违规；2=用法/IO 错误
//
// 口径：结构 + 取值域 + 引用完整性 + 汇总自洽 + planHash 复算（共用 scripts/lib/plan-contract.mjs）；
//       task_type 词表缺失时该项降级为告警（不阻断）。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { computePlanHash, normalizeTestDesign } from './lib/plan-contract.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const SEMVER = /^\d+\.\d+\.\d+$/;
const STORY_ID = /^Story-/;
const UC_ID = /^UC-/;
const PRIORITIES = new Set(['P0', 'P1', 'P2']);
const TARGET_RE = /^(?:server:[A-Za-z0-9_.-]+|frontend)$/;
const PLAN_HASH_RE = /^sha256:/;
const HASH_RE = /^sha256:[0-9a-f]{64}$/;
const SCOPE_KINDS = new Set(['unit', 'integration', 'security', 'impact']);
const RUNTIMES = new Set(['container', 'memory', 'mock']);
const TEST_KINDS = new Set(['unit', 'integration', 'security']);
const STATUSES = new Set(['passed', 'failed', 'skipped']);

const problems = [];
const warnings = [];
const err = (file, path, msg) => problems.push({ file, path, msg });
const warn = (file, path, msg) => warnings.push({ file, path, msg });

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function nonEmptyStr(v) {
  return typeof v === 'string' && v.trim() !== '';
}
// 主版本冻结：契约 §0.1 初始冻结 1.0.0，主版本不匹配须拒绝并提示迁移。
function checkSchemaVersion(file, obj) {
  const sv = obj.schemaVersion;
  if (!nonEmptyStr(sv) || !SEMVER.test(sv)) {
    err(file, 'schemaVersion', '缺失或非 SemVer（形如 1.0.0）');
    return;
  }
  if (sv.split('.')[0] !== '1') {
    err(file, 'schemaVersion', `主版本 ${sv.split('.')[0]} 与当前冻结主版本 1 不匹配：须提供迁移（integration-contract §0.1）`);
  }
}
// 产物按类型分别校验主版本：plan / test-design / use-cases / prototype 为 1，test-result 为 2。
function checkResultSchemaVersion(file, obj) {
  const sv = obj.schemaVersion;
  if (!nonEmptyStr(sv) || !SEMVER.test(sv)) {
    err(file, 'schemaVersion', '缺失或非 SemVer（形如 2.0.0）');
    return;
  }
  if (sv.split('.')[0] !== '2') {
    err(file, 'schemaVersion', `test-result 主版本须为 2（实际 ${sv}）：1.x 为历史格式，仅可读，不作成功证据`);
  }
}
// 前端 selector 存在性检查（N3）：selector 的文件部分必须落在生成工程内（cwd 为工程根）。
// 只查文件存在，不硬编码测试目录约定（testDir 事实源在各模板 playwright.config / vitest 约定）。
// cwd 下无 frontend/ 时（如 CI 校验样例契约，非生成工程根）跳过，避免误判。
function checkFrontendSelectorExists(file, path, selector) {
  if (!existsSync(join(process.cwd(), 'frontend'))) return;
  const filePart = selector.split('#')[0];
  const abs = resolve(process.cwd(), filePart);
  if (!existsSync(abs)) err(file, path, `selector 指向的文件不存在：${filePart}（相对工程根）`);
  else if (statSync(abs).isDirectory()) err(file, path, `selector 应指向文件而非目录：${filePart}`);
}

function checkTestRef(file, path, t) {
  if (!isObj(t)) {
    err(file, path, '测试引用须为对象 { selector, target }');
    return;
  }
  if (!nonEmptyStr(t.selector)) {
    err(file, `${path}.selector`, 'selector 须为非空字符串');
  } else if (nonEmptyStr(t.target)) {
    // 选择器语法（契约 R4）：后端 FQCN[#method]；前端 <filepath>[#testName]（路径以 frontend/ 起）
    if (t.target === 'frontend' && !t.selector.startsWith('frontend/')) {
      err(file, `${path}.selector`, '前端 target 的 selector 应以 frontend/ 开头的文件路径');
    } else if (t.target === 'frontend') {
      checkFrontendSelectorExists(file, `${path}.selector`, t.selector);
    }
    if (t.target.startsWith('server:') && t.selector.startsWith('frontend/')) {
      err(file, `${path}.selector`, '后端 target 的 selector 应为 FQCN，不应以 frontend/ 开头');
    }
  }
  if (!nonEmptyStr(t.target)) err(file, `${path}.target`, '须为非空字符串（server:<module> | frontend）');
  else if (!TARGET_RE.test(t.target)) err(file, `${path}.target`, `格式应为 server:<module>|frontend，实际 ${JSON.stringify(t.target)}`);
}

// ---------- plan.json（契约 §1）----------
function checkPlan(file, obj, vocab) {
  checkSchemaVersion(file, obj);
  if (!Number.isInteger(obj.revision) || obj.revision < 1) err(file, 'revision', '须为 ≥1 的整数');
  if (!nonEmptyStr(obj.planHash)) err(file, 'planHash', '缺失（规范化计划体摘要）');
  else if (!PLAN_HASH_RE.test(obj.planHash)) err(file, 'planHash', '应以 sha256: 前缀标识摘要算法');
  else if (!/^sha256:[0-9a-f]{64}$/.test(obj.planHash)) err(file, 'planHash', '须为 sha256:<64 位小写 hex>（占位文本不接受）');
  else {
    // 与 plan-breakdown 的生产实现共用同一 helper（方案 §5.1 冻结算法），禁第二份实现。
    const actual = computePlanHash(obj);
    if (actual !== obj.planHash) err(file, 'planHash', `复算不一致：文件 ${obj.planHash}，按算法应为 ${actual}`);
  }
  if (!nonEmptyStr(obj.taskTypeVocabulary)) err(file, 'taskTypeVocabulary', '缺失（对齐的 DSH 词表标识）');
  if (!nonEmptyStr(obj.generatedAt)) err(file, 'generatedAt', '缺失（ISO 时间戳）');
  // 顶层 dev_tasks（可选）：不属于任何 UC 的项目管理任务（如 00 阶段的 plan-breakdown）
  if (obj.dev_tasks !== undefined) {
    if (!Array.isArray(obj.dev_tasks)) err(file, 'dev_tasks', '须为数组');
    else
      obj.dev_tasks.forEach((dt, k) => {
        const dp = `dev_tasks[${k}]`;
        if (!isObj(dt)) return err(file, dp, '须为对象');
        if (!nonEmptyStr(dt.task_type)) err(file, `${dp}.task_type`, '缺失');
        else if (vocab && !vocab.has(dt.task_type)) err(file, `${dp}.task_type`, `不在 task_type 词表内：${dt.task_type}`);
        if (!nonEmptyStr(dt.layer)) err(file, `${dp}.layer`, '缺失');
        if (!nonEmptyStr(dt.desc)) err(file, `${dp}.desc`, '缺失');
      });
  }
  if (!Array.isArray(obj.stories) || obj.stories.length === 0) {
    err(file, 'stories', '须为非空数组');
    return;
  }
  const storyIds = new Set();
  const ucIds = new Set();
  obj.stories.forEach((s, i) => {
    const sp = `stories[${i}]`;
    if (!isObj(s)) return err(file, sp, '须为对象');
    if (!nonEmptyStr(s.id) || !STORY_ID.test(s.id)) err(file, `${sp}.id`, '缺失或未以 Story- 开头');
    else if (storyIds.has(s.id)) err(file, `${sp}.id`, `故事 id 重复：${s.id}`);
    else storyIds.add(s.id);
    if (!nonEmptyStr(s.title)) err(file, `${sp}.title`, '缺失');
    if (!PRIORITIES.has(s.priority)) err(file, `${sp}.priority`, `须为 P0|P1|P2，实际 ${JSON.stringify(s.priority)}`);
    if (s.depends_on !== undefined && !Array.isArray(s.depends_on)) err(file, `${sp}.depends_on`, '须为数组');
    if (!isObj(s.integration_test)) err(file, `${sp}.integration_test`, '缺失（故事级集成测试）');
    else checkTestRef(file, `${sp}.integration_test`, s.integration_test);
    if (!Array.isArray(s.use_cases) || s.use_cases.length === 0) {
      err(file, `${sp}.use_cases`, '须为非空数组');
      return;
    }
    s.use_cases.forEach((uc, j) => {
      const up = `${sp}.use_cases[${j}]`;
      if (!isObj(uc)) return err(file, up, '须为对象');
      if (!nonEmptyStr(uc.id) || !UC_ID.test(uc.id)) err(file, `${up}.id`, '缺失或未以 UC- 开头');
      else if (ucIds.has(uc.id)) err(file, `${up}.id`, `用例 id 重复：${uc.id}`);
      else ucIds.add(uc.id);
      if (!nonEmptyStr(uc.title)) err(file, `${up}.title`, '缺失');
      if (!Array.isArray(uc.acceptance) || uc.acceptance.length === 0) err(file, `${up}.acceptance`, '须为非空数组（可证伪的验收条件）');
      if (!Array.isArray(uc.unit_tests) || uc.unit_tests.length === 0) err(file, `${up}.unit_tests`, '须为非空数组');
      else uc.unit_tests.forEach((t, k) => checkTestRef(file, `${up}.unit_tests[${k}]`, t));
      if (!Array.isArray(uc.dev_tasks) || uc.dev_tasks.length === 0) {
        err(file, `${up}.dev_tasks`, '须为非空数组');
        return;
      }
      uc.dev_tasks.forEach((dt, k) => {
        const dp = `${up}.dev_tasks[${k}]`;
        if (!isObj(dt)) return err(file, dp, '须为对象');
        if (!nonEmptyStr(dt.task_type)) err(file, `${dp}.task_type`, '缺失');
        else if (vocab && !vocab.has(dt.task_type)) err(file, `${dp}.task_type`, `不在 task_type 词表内：${dt.task_type}`);
        if (!nonEmptyStr(dt.layer)) err(file, `${dp}.layer`, '缺失');
        if (!nonEmptyStr(dt.desc)) err(file, `${dp}.desc`, '缺失');
      });
    });
  });
  // 引用完整性 + 自环 + 环
  obj.stories.forEach((s, i) => {
    if (!isObj(s) || !Array.isArray(s.depends_on)) return;
    s.depends_on.forEach((d) => {
      if (!storyIds.has(d)) err(file, `stories[${i}].depends_on`, `引用了不存在的故事：${d}`);
      if (d === s.id) err(file, `stories[${i}].depends_on`, '故事不得依赖自身');
    });
  });
  if (hasCycle(obj.stories)) err(file, 'stories', 'depends_on 存在环（无法拓扑排序）');
}

function hasCycle(stories) {
  const deps = new Map();
  for (const s of stories) if (isObj(s) && nonEmptyStr(s.id)) deps.set(s.id, Array.isArray(s.depends_on) ? s.depends_on : []);
  const state = new Map();
  const visit = (id) => {
    if (state.get(id) === 1) return true;
    if (state.get(id) === 2) return false;
    state.set(id, 1);
    for (const d of deps.get(id) || []) if (deps.has(d) && visit(d)) return true;
    state.set(id, 2);
    return false;
  };
  for (const id of deps.keys()) if (visit(id)) return true;
  return false;
}

// ---------- test-result-<runId>.json（契约 §2，schema 2.0.0）----------
function checkTestResult(file, obj) {
  checkResultSchemaVersion(file, obj);
  if (!nonEmptyStr(obj.runId)) err(file, 'runId', '缺失（2.0.0 必填：缺 runId 的旧结果不作成功证据）');
  if (!nonEmptyStr(obj.cliVersion)) err(file, 'cliVersion', '缺失');
  else if (!SEMVER.test(obj.cliVersion)) err(file, 'cliVersion', '须为 SemVer');
  else if (obj.cliVersion.split('.')[0] !== '2') err(file, 'cliVersion', `主版本 ${obj.cliVersion.split('.')[0]} 与结果协议主版本 2 不匹配`);
  if (!nonEmptyStr(obj.generatedAt)) err(file, 'generatedAt', '缺失（ISO 时间戳）');
  if (!Number.isInteger(obj.revision) || obj.revision < 1) err(file, 'revision', '须为 ≥1 的整数');
  if (!nonEmptyStr(obj.planHash) || !/^sha256:[0-9a-f]{64}$/.test(obj.planHash)) err(file, 'planHash', '须为 sha256:<64 hex>（来源绑定）');
  if (!nonEmptyStr(obj.testDesignHash)) err(file, 'testDesignHash', '缺失（来源绑定）');
  if (!isObj(obj.scope)) err(file, 'scope', '缺失');
  else if (!SCOPE_KINDS.has(obj.scope.kind)) err(file, 'scope.kind', `须为 unit|integration|security|impact，实际 ${JSON.stringify(obj.scope.kind)}`);
  if (!RUNTIMES.has(obj.runtime)) err(file, 'runtime', `须为 container|memory|mock，实际 ${JSON.stringify(obj.runtime)}`);
  if (typeof obj.passed !== 'boolean') err(file, 'passed', '须为布尔');
  const s = obj.summary;
  if (!isObj(s)) {
    err(file, 'summary', '缺失');
  } else {
    for (const k of ['total', 'passed', 'failed', 'skipped', 'executed']) {
      if (!Number.isInteger(s[k]) || s[k] < 0) err(file, `summary.${k}`, '须为 ≥0 的整数');
    }
    if (s.executed === 0 && obj.passed === true) err(file, 'summary.executed', '实际执行数为 0 时不得判 passed（零测试假绿）');
  }
  if (!Array.isArray(obj.tests)) {
    err(file, 'tests', '须为数组');
    return;
  }
  obj.tests.forEach((t, i) => {
    const tp = `tests[${i}]`;
    if (!isObj(t)) return err(file, tp, '须为对象');
    if (!nonEmptyStr(t.id)) err(file, `${tp}.id`, '缺失');
    if (!TEST_KINDS.has(t.kind)) err(file, `${tp}.kind`, `须为 unit|integration|security，实际 ${JSON.stringify(t.kind)}`);
    if (!nonEmptyStr(t.selector)) err(file, `${tp}.selector`, '缺失');
    if (!nonEmptyStr(t.target)) err(file, `${tp}.target`, '缺失');
    if (!STATUSES.has(t.status)) err(file, `${tp}.status`, `须为 passed|failed|skipped，实际 ${JSON.stringify(t.status)}`);
    if (t.status === 'skipped' && !nonEmptyStr(t.detail)) err(file, `${tp}.detail`, 'skipped 须在 detail 说明原因（不得伪装通过）');
  });
  // scope.kind 与 tests[].kind 一致（impact 允许混合）
  if (isObj(obj.scope) && ['unit', 'integration', 'security'].includes(obj.scope.kind)) {
    obj.tests.forEach((t, i) => {
      if (isObj(t) && TEST_KINDS.has(t.kind) && t.kind !== obj.scope.kind) {
        err(file, `tests[${i}].kind`, `scope.kind=${obj.scope.kind} 时用例 kind 应为 ${obj.scope.kind}`);
      }
    });
  }
  // 汇总自洽
  if (isObj(s) && Number.isInteger(s.total)) {
    if (s.total !== obj.tests.length) err(file, 'summary.total', `与 tests.length(${obj.tests.length}) 不一致`);
    const cnt = (st) => obj.tests.filter((t) => isObj(t) && t.status === st).length;
    if (s.passed !== cnt('passed')) err(file, 'summary.passed', `与 tests 中 passed 计数(${cnt('passed')}) 不一致`);
    if (s.failed !== cnt('failed')) err(file, 'summary.failed', `与 tests 中 failed 计数(${cnt('failed')}) 不一致`);
    if (s.skipped !== cnt('skipped')) err(file, 'summary.skipped', `与 tests 中 skipped 计数(${cnt('skipped')}) 不一致`);
    if (typeof obj.passed === 'boolean' && obj.passed !== (s.failed === 0 && s.skipped === 0)) err(file, 'passed', '须等价于 summary.failed === 0 且 summary.skipped === 0（跳过不算通过）');
    if (Number.isInteger(s.executed) && obj.tests.length > 0 && s.executed < s.passed) err(file, 'summary.executed', `实际执行数(${s.executed}) 小于通过项数(${s.passed})`);
  }
}

// ---------- test-design.json（03 固定路径；§5.2 join 的设计侧）----------
// 判据：schemaVersion 主版本 1；designHash 为 sha256:<64hex>（禁占位）；stories[].story 唯一且集成选择器非空；
// useCases[].useCase 唯一、unit_tests 与 security_cases 均为字符串数组；选择器不得是 `.vue#case` 伪路径。
function checkTestDesign(file, obj) {
  // 运行时形状（方案 §5.2：{ use_cases:[{id,cases}], stories:[{id,integration_selector,target}] }）
  // 由 normalizeTestDesign 折成历史形状后复用同一组判据；历史形状原样通过。
  if (Array.isArray(obj.use_cases)) obj = normalizeTestDesign(obj);
  checkSchemaVersion(file, obj);
  if (!Number.isInteger(obj.revision) || obj.revision < 1) err(file, 'revision', '须为 ≥1 的整数');
  if (!HASH_RE.test(String(obj.designHash || ''))) err(file, 'designHash', '须为 sha256:<64位小写hex>（禁占位）');
  const sel = (p, s) => {
    if (!nonEmptyStr(s)) return err(file, p, '选择器须为非空字符串');
    if (/\.vue#/.test(s)) err(file, p, `禁止 .vue#case 伪路径：${s}`);
    if (s.startsWith('frontend/') === false && /^(src|frontend)\//.test(s)) err(file, p, `前端选择器须带 frontend/ 前缀：${s}`);
    else if (s.startsWith('frontend/')) checkFrontendSelectorExists(file, p, s);
  };
  if (!Array.isArray(obj.stories)) err(file, 'stories', '须为数组');
  else {
    const seen = new Set();
    obj.stories.forEach((s, i) => {
      const p = `stories[${i}]`;
      if (!isObj(s)) return err(file, p, '须为对象');
      if (!nonEmptyStr(s.story)) return err(file, `${p}.story`, '缺失');
      if (seen.has(s.story)) err(file, `${p}.story`, `重复：${s.story}`);
      seen.add(s.story);
      if (!Array.isArray(s.integration_tests) || s.integration_tests.length === 0) err(file, `${p}.integration_tests`, '每个 Story 须 ≥1 条集成测试');
      else s.integration_tests.forEach((x, j) => sel(`${p}.integration_tests[${j}]`, x));
    });
  }
  if (!Array.isArray(obj.useCases) || obj.useCases.length === 0) return err(file, 'useCases', '须为非空数组');
  const ucs = new Set();
  obj.useCases.forEach((u, i) => {
    const p = `useCases[${i}]`;
    if (!isObj(u) || !nonEmptyStr(u.useCase)) return err(file, p, '须含 useCase 字符串');
    if (ucs.has(u.useCase)) err(file, `${p}.useCase`, `重复：${u.useCase}`);
    ucs.add(u.useCase);
    if (!Array.isArray(u.unit_tests) || u.unit_tests.length === 0) err(file, `${p}.unit_tests`, '每个 UC 须 ≥1 条单测选择器');
    else u.unit_tests.forEach((x, j) => sel(`${p}.unit_tests[${j}]`, x));
    if (u.security_cases !== undefined) {
      if (!Array.isArray(u.security_cases)) err(file, `${p}.security_cases`, '须为数组');
      else u.security_cases.forEach((x, j) => sel(`${p}.security_cases[${j}]`, x));
    }
  });
}

function classify(obj) {
  // 判定顺序按「键名唯一性」由强到弱，避免同有 stories 的产物被前一条吞掉：
  // 1) 运行时 test-design（§5.2 形状）：stories 条目带 integration_selector；
  // 2) use-cases 用例册：stories 条目以 { id, title, priority } 描述故事、但**不带 use_cases**，
  //    同时顶层有 use_cases 清单（plan 的 use_cases 内嵌在 stories[] 里，故顶层无 use_cases）；
  // 3) 历史 test-design：stories 条目是 { story, integration_tests }（无 id）；
  // 4) plan：其余带 stories 的；
  // 5) test-result。
  if (Array.isArray(obj.stories) && obj.stories.some((s) => isObj(s) && s.integration_selector !== undefined)) return 'test-design';
  if (Array.isArray(obj.use_cases) && Array.isArray(obj.stories)) return 'use-cases';
  if (Array.isArray(obj.useCases) || (Array.isArray(obj.stories) && obj.stories.some((s) => isObj(s) && s.story !== undefined && s.id === undefined))) return 'test-design';
  if (Array.isArray(obj.stories)) return 'plan';
  if (isObj(obj.scope) && Array.isArray(obj.tests)) return 'test-result';
  return null;
}

// ---------- use-cases.json（01 覆盖基准，契约见 use-case-decomposition Step 5）----------
function checkUseCaseBook(file, obj) {
  checkSchemaVersion(file, obj);
  if (!Number.isInteger(obj.revision) || obj.revision < 1) err(file, 'revision', '须为 ≥1 的整数');
  if (!Array.isArray(obj.stories) || obj.stories.length === 0) {
    err(file, 'stories', '须为非空数组');
    return;
  }
  const storyIds = new Set();
  obj.stories.forEach((s, i) => {
    const p = `stories[${i}]`;
    if (!isObj(s)) return err(file, p, '须为对象');
    if (!nonEmptyStr(s.id) || !STORY_ID.test(s.id)) err(file, `${p}.id`, '缺失或未以 Story- 开头');
    else if (storyIds.has(s.id)) err(file, `${p}.id`, `故事 id 重复：${s.id}`);
    else storyIds.add(s.id);
  });
  if (!Array.isArray(obj.use_cases) || obj.use_cases.length === 0) {
    err(file, 'use_cases', '须为非空数组');
    return;
  }
  const ucIds = new Set();
  const coveredStories = new Set();
  obj.use_cases.forEach((uc, i) => {
    const p = `use_cases[${i}]`;
    if (!isObj(uc)) return err(file, p, '须为对象');
    if (!nonEmptyStr(uc.id) || !UC_ID.test(uc.id)) err(file, `${p}.id`, '缺失或未以 UC- 开头');
    else if (ucIds.has(uc.id)) err(file, `${p}.id`, `用例 id 重复：${uc.id}`);
    else ucIds.add(uc.id);
    if (!nonEmptyStr(uc.story)) err(file, `${p}.story`, '缺失（所属故事）');
    else if (!storyIds.has(uc.story)) err(file, `${p}.story`, `引用了不存在的故事：${uc.story}`);
    else coveredStories.add(uc.story);
    if (!Array.isArray(uc.acceptance) || uc.acceptance.length === 0) err(file, `${p}.acceptance`, '须为非空数组（可证伪的验收条件）');
  });
  for (const id of storyIds) if (!coveredStories.has(id)) err(file, 'use_cases', `故事 ${id} 没有任何用例（每 Story ≥1 UC）`);
}

function loadVocab(argPath) {
  // 词表来源仅两处：显式 --task-types 路径与生成工程根 spec/（managed 交付物）。
  // 不回退到脚本目录自带副本：工程内 spec/ 缺失即交付物丢失，必须显式降级（DEGRADED），
  // 否则降级路径不可达，CI 无法区分「真通过」与「带病通过」。
  const candidates = [];
  if (argPath) candidates.push(resolve(argPath));
  candidates.push(join(process.cwd(), 'spec', 'task-types.json'));
  for (const p of candidates) {
    if (existsSync(p)) {
      try {
        const v = JSON.parse(readFileSync(p, 'utf8'));
        if (Array.isArray(v.types)) return new Set(v.types);
      } catch { /* 忽略损坏的词表，降级为告警 */ }
    }
  }
  return null;
}

function collectAuto() {
  const out = [];
  const plan = join(process.cwd(), 'docs', '00-plan', 'plan.json');
  if (existsSync(plan)) out.push(plan);
  // 01 用例册（覆盖基准）与 03 测试设计（join 设计侧）：固定路径，取目录下唯一版本
  const pickVersioned = (rel) => {
    const dir = join(process.cwd(), ...rel.split('/'));
    if (!existsSync(dir)) return;
    for (const ver of readdirSync(dir)) {
      const f = join(dir, ver, rel.endsWith('use-cases') ? 'use-cases.json' : 'test-design.json');
      if (existsSync(f)) {
        out.push(f);
        return;
      }
    }
  };
  pickVersioned('docs/01-requirements/use-cases');
  pickVersioned('docs/03-system-design/test-design');
  const tdir = join(process.cwd(), '.weave', 'test');
  if (existsSync(tdir)) for (const f of readdirSync(tdir)) if (f.startsWith('test-result-') && f.endsWith('.json')) out.push(join(tdir, f));
  return out;
}

// ---------- 契约覆盖面（G1 的 --coverage 分支）----------
// 判据：contracts/ 下每个业务契约根级必须有 x-module；x-module 与文件名一致且唯一（无孤儿/碎片）；
// contracts/framework/ 只读、不参与本检查。目录不存在时视为「未进入契约阶段」，告警不阻断。
function checkContractsCoverage() {
  const root = join(process.cwd(), 'contracts');
  if (!existsSync(root)) {
    warn(root, 'contracts', '未发现 contracts/ 目录：覆盖面检查跳过（未进入契约阶段或未纳管）');
    return;
  }
  const owners = new Map();
  for (const name of readdirSync(root)) {
    if (name === 'framework' || name === 'README.md') continue;
    const file = join(root, name);
    if (!name.endsWith('.yaml') && !name.endsWith('.yml')) continue;
    const text = readFileSync(file, 'utf8');
    const m = /^x-module:\s*(\S+)/m.exec(text);
    if (!m) {
      err(file, 'x-module', '业务契约根级缺少 x-module（无法判定归属域）');
      continue;
    }
    const mod = m[1];
    const expected = name.replace(/\.ya?ml$/, '');
    if (mod !== expected) err(file, 'x-module', `x-module=${mod} 与文件名 ${expected} 不一致`);
    if (owners.has(mod)) err(file, 'x-module', `x-module=${mod} 已由 ${owners.get(mod)} 声明（同域契约碎片）`);
    else owners.set(mod, name);
  }
  for (const f of ['framework']) {
    const dir = join(root, f);
    if (existsSync(dir) && readdirSync(dir).length === 0) warn(dir, f, '框架契约副本为空（生成器未抽取？）');
  }
}

// ---------- 端点双向对齐（G1 的 --endpoints 分支）----------
// 契约 → 组件：业务契约的 operationId 必须被至少一个前端模块组件引用（否则告警：可能漏实现）；
// 组件 → 契约：组件 yaml 的 operationId 必须存在于业务契约（悬空即红：自造端点）。
// 同一 operationId 在契约内重复出现 = 红（无法判定归属）。
const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

/** 极简 OpenAPI 读取：只取 `paths:` 下 `/<path>:` 与其下 method 块的 `operationId:`（行级，够用且零依赖）。 */
function readOperationIds(file) {
  const out = [];
  let inPaths = false;
  let curPath = null;
  let curMethod = null;
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (/^\S/.test(raw)) {
      inPaths = /^paths:\s*$/.test(raw);
      curPath = null;
      curMethod = null;
      continue;
    }
    if (!inPaths) continue;
    const p = /^ {2}(\S.*?):\s*$/.exec(raw);
    if (p) {
      curPath = p[1];
      curMethod = null;
      continue;
    }
    const mth = /^ {4}([a-z]+):\s*$/.exec(raw);
    if (mth && HTTP_METHODS.includes(mth[1])) {
      curMethod = mth[1];
      continue;
    }
    const op = /^ {6}operationId:\s*(\S+)\s*$/.exec(raw);
    if (op && curPath && curMethod) out.push({ operationId: op[1], method: curMethod.toUpperCase(), path: curPath });
  }
  return out;
}

function walkYaml(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, e.name);
    if (e.isDirectory()) walkYaml(abs, out);
    else if (/\.ya?ml$/.test(e.name)) out.push(abs);
  }
  return out;
}

/** 按文件名收集（如各模块的 manifest.ts）。 */
function walkNamed(dir, name, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, e.name);
    if (e.isDirectory()) walkNamed(abs, name, out);
    else if (e.name === name) out.push(abs);
  }
  return out;
}

function checkEndpoints() {
  const cwd = process.cwd();
  const cRoot = join(cwd, 'contracts');
  const modulesDir = join(cwd, 'frontend', 'src', 'weave-components', 'modules');
  if (!existsSync(cRoot)) {
    warn(cRoot, 'contracts', '未发现 contracts/：端点对齐跳过（未进入契约阶段）');
    return;
  }
  const bizFiles = readdirSync(cRoot)
    .filter((n) => n !== 'framework' && n !== 'README.md' && /\.ya?ml$/.test(n))
    .map((n) => join(cRoot, n));
  if (bizFiles.length === 0) {
    warn(cRoot, 'contracts', '无业务契约（只有 framework 副本）：端点对齐跳过');
    return;
  }

  const contractOps = new Map(); // operationId → { file, method, path }
  for (const f of bizFiles) {
    for (const op of readOperationIds(f)) {
      const prev = contractOps.get(op.operationId);
      if (prev) err(f, op.operationId, `operationId 与 ${prev.file} 重复（每个 operationId 全局唯一）`);
      else contractOps.set(op.operationId, { file: f, ...op });
    }
  }
  if (contractOps.size === 0) {
    err(bizFiles[0], 'paths', '业务契约未解析出任何 operationId（缩进损坏或未写 operationId）');
    return;
  }

  const used = new Set();
  // 组件侧引用来源：模块 `openapi/manifest.ts` 声明的 `contracts` / `externalContracts`（相对工程根）。
  // 契约迁移后模块内不再放 yaml，故按 manifest 归属判定「哪个契约被哪个模块消费」。
  for (const mf of walkNamed(modulesDir, 'manifest.ts')) {
    const src = readFileSync(mf, 'utf8');
    for (const name of ['contracts', 'externalContracts']) {
      const arr = new RegExp(`${name}\\s*[:=]\\s*\\[([\\s\\S]*?)\\]`).exec(src);
      if (!arr) continue;
      for (const m of arr[1].matchAll(/['"`]([^'"`]+)['"`]/g)) {
        const relFile = m[1].replace(/^\.\//, '');
        const abs = resolve(cwd, relFile);
        if (!existsSync(abs)) {
          err(mf, relFile, 'manifest 引用的契约文件不存在');
          continue;
        }
        if (relFile.startsWith('contracts/framework/')) continue; // 框架副本由 G3 守
        for (const op of readOperationIds(abs)) used.add(op.operationId);
      }
    }
  }
  for (const [id, c] of contractOps) {
    if (!used.has(id)) warn(c.file, id, '业务契约端点未被任何前端模块组件引用（确认是否需要前端接入）');
  }
}

function main() {
  const argv = process.argv.slice(2);
  const auto = argv.includes('--auto');
  const VALUE_FLAGS = new Set(['--task-types']);
  const ttIdx = argv.indexOf('--task-types');
  const ttPath = ttIdx >= 0 ? argv[ttIdx + 1] : undefined;
  const files = argv.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.has(argv[i - 1])).map((f) => resolve(f));
  const targets = auto ? collectAuto() : files;

  // --coverage：契约覆盖面（每域有契约、每契约有 x-module、无孤儿），需 contracts/ 目录。
  if (argv.includes('--coverage')) checkContractsCoverage();
  // --endpoints：业务契约 operationId ↔ 前端模块组件契约双向对齐。
  if (argv.includes('--endpoints')) checkEndpoints();
  const g1Only = argv.includes('--coverage') || argv.includes('--endpoints');

  if (targets.length === 0) {
    if (g1Only) {
      report(0);
      process.exit(problems.length === 0 ? 0 : 1);
    }
    console.log(`[contract] ${auto ? '未发现 docs/00-plan/plan.json 与 .weave/test/*.json（出厂/未规划状态）' : '未提供文件'}，跳过。`);
    process.exit(0);
  }

  const vocab = loadVocab(ttPath);
  if (!vocab) {
    // 显式降级标记：让 CI/人能区分「真通过」与「带病通过」（--strict 时降级即非零退出）。
    console.error('[contract] DEGRADED: 未找到 task-types.json，task_type 词表校验未执行');
    warn(targets[0], 'task_types', '未找到 task-types.json：task_type 词表校验降级（不阻断）');
  }

  let checked = 0;
  for (const f of targets) {
    if (!existsSync(f)) {
      err(f, '', '文件不存在');
      continue;
    }
    let obj;
    try {
      obj = JSON.parse(readFileSync(f, 'utf8'));
    } catch (e) {
      err(f, '', `JSON 解析失败：${e.message}`);
      continue;
    }
    const kind = classify(obj);
    if (kind === 'plan') checkPlan(f, obj, vocab);
    else if (kind === 'use-cases') checkUseCaseBook(f, obj);
    else if (kind === 'test-result') checkTestResult(f, obj);
    else if (kind === 'test-design') checkTestDesign(f, obj);
    else err(f, '', '无法识别契约类型（既非 plan.json / use-cases.json / test-design.json，也非 test-result）');
    checked += 1;
  }

  report(checked);
  // --strict：任何告警/降级都视为不通过（区别于缺省的「仅违规非零」），供 CI 门禁拒绝带病通过。
  const failed = problems.length > 0 || (argv.includes('--strict') && (warnings.length > 0 || !vocab));
  process.exit(failed ? 1 : 0);
}

// 统一落结果并退出（先打印再退出：G1 专用分支无 `checked` 时也必须给出可读结论）。
function report(checked) {
  const rel = (f) => (f.startsWith(process.cwd()) ? f.slice(process.cwd().length + 1) : f);
  for (const w of warnings) console.warn(`WARN  [contract] ${rel(w.file)} @ ${w.path} — ${w.msg}`);
  for (const p of problems) console.error(`ERROR [contract] ${rel(p.file)} @ ${p.path} — ${p.msg}`);
  console.log(`[contract] 校验 ${checked} 个文件，违规 ${problems.length} 处，告警 ${warnings.length} 处。`);
}

main();
