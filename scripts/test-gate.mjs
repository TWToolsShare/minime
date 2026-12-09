#!/usr/bin/env node
// 研发循环测试门禁（脚手架内，零依赖，跨平台）。CLI 2.0.0。
// 选例来源：docs/00-plan/plan.json × docs/03-system-design/test-design/{ver}/test-design.json 的 join
// （唯一实现见 scripts/lib/plan-contract.mjs，禁止在此另写一份）。
// 结果契约见 spec/integration-contract.md §2（test-result 2.0.0）。
//
//   node scripts/test-gate.mjs --version                        # 打印 CLI/结果 schema 版本（不依赖 runtime）
//   node scripts/test-gate.mjs unit --use-case UC-001           # 某用例的单测
//   node scripts/test-gate.mjs unit --changed [--base <ref>]    # 本批改动涉及点的单测
//   node scripts/test-gate.mjs story --story Story-S01          # 故事级集成测试（scope.kind=integration）
//   node scripts/test-gate.mjs story --all                      # 全部故事的集成测试
//   node scripts/test-gate.mjs impact                           # 收口级：波及面集成测试
//   node scripts/test-gate.mjs <子命令> --dry-run               # 只打印将执行的命令，不产成功证据
//   node scripts/test-gate.mjs <子命令> --run-id <id>           # 指定 runId；缺省自行生成
//
// 口径：工具软（失败返回非零、跳过以告警呈现）、纪律硬（技能规定"必须通过才算完成"）。
//      真实执行要求 WEAVE_TEST_RUNTIME ∈ container|memory|mock，缺失/未知一律非零退出；
//      --version 与 --dry-run 不检查 runtime。
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isDirectRun } from './lib/direct-run.mjs'

// 计划契约 helper 的加载：默认取工程内 `scripts/lib/plan-contract.mjs`；宿主受控执行（S4）把受控脚本
// 复制到不可变快照，此时由 `WEAVE_PLAN_CONTRACT` 指向快照内副本（字节仍经可信清单校验）。
const CONTRACT_MODULE = process.env.WEAVE_PLAN_CONTRACT && existsSync(process.env.WEAVE_PLAN_CONTRACT)
  ? process.env.WEAVE_PLAN_CONTRACT
  : fileURLToPath(new URL('./lib/plan-contract.mjs', import.meta.url))
const {
  ContractError, computePlanHash, executionKey, joinPlanAndDesign,
  loadPlan, loadTestDesign, splitFrontendSelector,
} = await import(pathToFileURL(CONTRACT_MODULE).href)

const ROOT = process.cwd()
/** 工程内相对路径（正斜杠），避免 Windows 分隔符导致剥离失败。 */
const rel = (p) => relative(ROOT, p).split('\\').join('/')
const CLI_VERSION = '2.0.0'
const RESULT_SCHEMA_VERSION = '2.0.0'
const RUNTIMES = new Set(['container', 'memory', 'mock'])

function arg(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const has = (f) => process.argv.includes(f)

// ---------------------------------------------------------------------------
// 选例
// ---------------------------------------------------------------------------

function changedFiles(base) {
  const r = spawnSync('git', ['diff', '--name-only', base || 'HEAD'], { encoding: 'utf8' })
  if (r.status !== 0) return null
  return String(r.stdout).split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
}

// 路径 → 目标标识：后端 `server:<module>`；前端 `frontend`。
function targetOf(path) {
  const m = /^server\/([^/]+)\//.exec(path)
  return m ? `server:${m[1]}` : path.startsWith('frontend/') ? 'frontend' : null
}

/** 从 join 结果取选例元组：{ id, kind, selector, target, useCase|story }。 */
function select(joint, plan, { sub, useCase, story, changed }) {
  const out = []
  const targetFilter = changed ? new Set(changed.map(targetOf).filter(Boolean)) : null
  const targetOfSelector = new Map()
  for (const s of plan.stories || []) {
    for (const uc of s.use_cases || []) {
      for (const t of uc.unit_tests || []) targetOfSelector.set(t.selector, t.target)
    }
  }

  if (sub === 'unit') {
    for (const [ucId, v] of joint.byUseCase) {
      if (useCase && ucId !== useCase) continue
      for (const sel of v.unit) {
        const target = targetOfSelector.get(sel) ?? ''
        if (targetFilter && target && !targetFilter.has(target)) continue
        out.push({ id: `${ucId}:${sel}`, kind: 'unit', selector: sel, target, useCase: ucId })
      }
    }
    return out
  }

  if (sub === 'security') {
    for (const [ucId, v] of joint.byUseCase) {
      if (useCase && ucId !== useCase) continue
      const story = (plan.stories || []).find((s) => s.id === v.story)
      const target = story?.integration_test?.target ?? ''
      for (const sel of v.security ?? []) {
        out.push({ id: `${ucId}:security:${sel}`, kind: 'security', selector: sel, target, useCase: ucId })
      }
    }
    return out
  }

  for (const [storyId, sels] of joint.byStory) {
    if (sub === 'story' && story && storyId !== story) continue
    const planned = (plan.stories || []).find((x) => x.id === storyId)?.integration_test
    const target = planned?.target ?? ''
    if (sub === 'impact' && targetFilter && target && !targetFilter.has(target)) continue
    for (const sel of sels) out.push({ id: `${storyId}:${sel}`, kind: 'integration', selector: sel, target, story: storyId })
  }
  return out
}

/** 去重：执行键 (scopeId, kind, target, selector) 唯一。 */
function dedupe(list) {
  const seen = new Set()
  return list.filter((s) => {
    const owner = s.useCase || s.story || ''
    const k = executionKey(owner, s.kind, s.target, s.selector)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

/**
 * 执行级去重：同一 `(kind,target,selector)` 只执行一次，保留所有 owner（UC/Story）映射。
 * 目的：多个 UC 引用同一测试类时不重复跑 Gradle，也不把重复执行次数记成用例数。
 */
function collapseExecutions(list) {
  const map = new Map()
  for (const item of list) {
    const key = `${item.kind}\u0000${item.target}\u0000${item.selector}`
    const found = map.get(key)
    if (found) found.owners.push(item.id)
    else map.set(key, { ...item, owners: [item.id] })
  }
  return [...map.values()]
}

// ---------------------------------------------------------------------------
// 执行
// ---------------------------------------------------------------------------

/**
 * selector → runner 过滤器翻译。
 * plan 契约 R4 的 server selector 指向被测领域类（如 `com.x.AccountCreator`），而 JUnit/Gradle
 * `--tests` 需要测试类。约定：领域类 → `<Symbol>Spec`（Spock 命名约定，可用
 * `WEAVE_TEST_SELECTOR_SUFFIX` 覆盖，设为空串关闭翻译）。
 * 跳过翻译：selector 已带 `#method`（调用方显式指定测试方法）或已以测试类后缀结尾。
 */
function translateSelector(selector) {
  const suffix = process.env.WEAVE_TEST_SELECTOR_SUFFIX === undefined ? 'Spec' : process.env.WEAVE_TEST_SELECTOR_SUFFIX
  // 已是测试类全名（ResourceTest / SecurityIT / *Spec）时原样使用，避免二次追加后缀。
  if (/\.[A-Za-z_$][\w$]*(?:Test|Tests|IT|Spec)$/.test(selector)) return selector
  if (!suffix || selector.includes('#') || selector.endsWith(`.${suffix}`) || selector.endsWith(suffix)) return selector
  return `${selector}.${suffix}`
}

function resolveCommand(sel) {
  if (sel.target && sel.target.startsWith('server:')) {
    const gradlew = join(ROOT, 'server', process.platform === 'win32' ? 'gradlew.bat' : 'gradlew')
    if (!existsSync(gradlew)) return { skipped: 'server/gradlew 缺失' }
    // target 支持显式 Gradle 项目路径（如 server:app-auth → :app-auth:test，原样取用）；
    // 语义名模块（如 server:auth）按字面拼 :auth:test，需与 settings.gradle 项目名一致。
    const module = sel.target.slice('server:'.length)
    const task = ['integration', 'security'].includes(sel.kind) ? 'integrationTest' : 'test'
    // --rerun：强制 Test 任务重新执行（Gradle 7.6+），避免 UP-TO-DATE 用旧 JUnit 报告冒充本次证据。
    // 排障可用 WEAVE_TEST_NO_RERUN=1 关闭，但此时不得把结果当作有效证据。
    const args = [`:${module}:${task}`, '--tests', translateSelector(sel.selector)]
    if (process.env.WEAVE_TEST_NO_RERUN !== '1') args.push('--rerun')
    return {
      cwd: join(ROOT, 'server'),
      cmd: gradlew,
      args,
      server: { module, task }
    }
  }
  if (sel.target === 'frontend') {
    if (!existsSync(join(ROOT, 'frontend', 'package.json'))) return { skipped: 'frontend 工程缺失' }
    // 前端选择器：执行期 cwd 已为 frontend/，只去一次前缀。
    // 集成测试分流：selector 落在 e2e/ 段（如 frontend/e2e/story-*.spec.ts）→ Playwright；
    // 其余（规格单测）→ vitest。`#case` 分别交给 -g / -t 过滤。
    const { file, caseName } = splitFrontendSelector(sel.selector)
    const runner = file.includes('/e2e/') || /^e2e\//.test(file) ? 'playwright' : 'vitest'
    const args = runner === 'playwright' ? ['exec', 'playwright', 'test', file] : ['exec', 'vitest', 'run', file]
    if (caseName) args.push(runner === 'playwright' ? '-g' : '-t', caseName)
    return { cwd: join(ROOT, 'frontend'), cmd: process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm', args }
  }
  return { skipped: '无法识别的目标' }
}

function runOne(sel, dryRun, startedMs) {
  const r = resolveCommand(sel)
  const base = { id: sel.id, kind: sel.kind, selector: sel.selector, target: sel.target }
  if (r.skipped) return { ...base, status: 'skipped', detail: r.skipped, executed: 0 }
  console.log(`  $ (cd ${rel(r.cwd)} && ${r.cmd} ${r.args.join(' ')})`)
  if (dryRun) return { ...base, status: 'skipped', detail: 'dry-run（不产成功证据）', executed: 0 }
  const res = spawnSync(r.cmd, r.args, { cwd: r.cwd, encoding: 'utf8' })
  if (res.error) return { ...base, status: 'skipped', detail: `执行不可用：${res.error.message}`, executed: 0 }
  const ok = res.status === 0
  const tail = String(res.stderr || res.stdout || '').split(/\r?\n/).filter(Boolean).slice(-2).join(' ')
  // executed 为该项的实际测试执行数：server 目标只认**本次运行后更新**的 JUnit XML；
  // 文本计数仅用于前端 runner（Gradle 控制台默认不打印用例总数）。
  const textExecuted = r.server ? 0 : countExecuted(String(res.stdout || '')) + countExecuted(String(res.stderr || ''))
  const serverCases = r.server
    ? freshServerCases(r.server.module, r.server.task, sel.selector, startedMs)
    : []
  const executed = textExecuted + serverCases.length
  if (r.server && ok && serverCases.length === 0) {
    return {
      ...base,
      status: 'failed',
      detail: '无本次运行产生的 JUnit 报告（Gradle 可能 UP-TO-DATE）；请确认已启用 --rerun 后重跑',
      executed: 0,
      cases: [],
    }
  }
  return { ...base, status: ok ? 'passed' : 'failed', detail: ok ? '' : tail, executed, cases: serverCases }
}

/**
 * 从 Gradle 的 JUnit XML 报告提取本次运行的用例（`classname#name`）。
 * 路径约定：server/<module>/build/test-results/<task>/TEST-<FQCN>.xml。
 * sinceMs：只统计本次运行开始后更新的报告，避免旧 XML 冒充本次证据。
 */
function freshServerCases(module, task, selector, sinceMs = 0) {
  const dir = join(ROOT, 'server', module, 'build', 'test-results', task)
  if (!existsSync(dir)) return []
  const cls = String(selector).split('#')[0]
  const cases = []
  for (const f of readdirSync(dir)) {
    if (!f.startsWith('TEST-') || !f.endsWith('.xml')) continue
    // JUnit 5 @Nested 会为每个内部类生成 `TEST-<FQCN>$<Nested>.xml`：按类名前缀匹配，
    // 只允许完全相等或以 `$` 结尾，避免把同前缀的其它类误算进来。
    const name = f.slice('TEST-'.length, -'.xml'.length)
    if (cls && name !== cls && !name.startsWith(`${cls}$`)) continue
    const abs = join(dir, f)
    if (sinceMs && statSync(abs).mtimeMs < sinceMs) continue
    const text = readFileSync(abs, 'utf8')
    for (const m of text.matchAll(/<testcase\b([^>]*)>/g)) {
      const className = /(?:^|\s)classname="([^"]*)"/.exec(m[1])?.[1] ?? name
      const caseName = /(?:^|\s)name="([^"]*)"/.exec(m[1])?.[1] ?? ''
      cases.push(`${className}#${caseName}`)
    }
  }
  return [...new Set(cases)]
}

/**
 * 解析 runner 输出的「实际执行数」：JUnit/gradle 的 `N tests completed`、vitest 的 `Tests  N passed`。
 * 必须先剥离 ANSI（vitest 4 在非 TTY 下仍输出颜色码，`Tests \e[1m\e[32m1 passed` 会把数字吞掉 →
 * 真实通过却算 executed=0，永远拿不到证据）。
 */
export function countExecuted(text) {
  const plain = String(text).replace(/\u001b\[[0-9;]*m/g, '')
  let n = 0
  for (const m of plain.matchAll(/(\d+)\s+tests?\s+completed/g)) n = Math.max(n, Number(m[1]))
  for (const m of plain.matchAll(/Tests\s+(\d+)\s+(?:passed|failed)/g)) n = Math.max(n, Number(m[1]))
  return n
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function printVersion() {
  console.log(JSON.stringify({ cliVersion: CLI_VERSION, resultSchemaVersion: RESULT_SCHEMA_VERSION }, null, 2))
}

function main() {
  const sub = process.argv[2]
  if (sub === '--version' || sub === 'version') {
    printVersion()
    return
  }
  if (!['unit', 'story', 'impact', 'security'].includes(sub)) {
    console.error('用法：test-gate.mjs <unit|story|impact|security> [--changed] [--base <ref>] [--use-case UC-xxx] [--story Story-Sxx] [--dry-run] [--run-id <id>]');
    console.error('      test-gate.mjs --version');
    process.exit(2)
  }
  const dryRun = has('--dry-run')
  const runtime = process.env.WEAVE_TEST_RUNTIME || ''

  // runtime 门禁：真实执行必须声明受支持的 runtime；dry-run / version 豁免。
  // 放在读取 plan / test-design 之前：环境未声明时直接拒绝，不让契约错误掩盖环境问题。
  if (!dryRun && !RUNTIMES.has(runtime)) {
    console.error(`[test-gate] WEAVE_TEST_RUNTIME=${JSON.stringify(runtime)} 不受支持（须为 container|memory|mock）：拒绝执行，不产证据。`)
    process.exit(1)
  }

  const plan = loadPlan(ROOT)
  if (!plan) {
    console.warn('[test-gate] 未找到 docs/00-plan/plan.json（先由 plan-breakdown 产出计划）；跳过，退出 0。')
    return
  }
  const design = loadTestDesign(ROOT)
  if (!design) {
    console.error('[test-gate] 未找到 docs/03-system-design/test-design/{ver}/test-design.json：测试设计是选例来源，拒绝执行。')
    process.exit(1)
  }

  let joint
  try {
    joint = joinPlanAndDesign(plan, design)
  } catch (e) {
    if (e instanceof ContractError) {
      console.error(`[test-gate] 计划与测试设计冲突：${e.value}`)
      process.exit(1)
    }
    throw e
  }

  let scope
  let selected
  if (sub === 'unit') {
    const changed = has('--changed') ? changedFiles(arg('--base')) : undefined
    selected = select(joint, plan, { sub, useCase: arg('--use-case'), changed })
    scope = { kind: 'unit', useCase: arg('--use-case') || null, changed: changed || [] }
  } else if (sub === 'story') {
    const story = arg('--story')
    if (!story && !has('--all')) {
      console.error('[test-gate] story 子命令需要 --story Story-Sxx 或 --all')
      process.exit(2)
    }
    selected = select(joint, plan, { sub, story })
    scope = { kind: 'integration', story: story || 'all' }
  } else if (sub === 'security') {
    selected = select(joint, plan, { sub, useCase: arg('--use-case') })
    scope = { kind: 'security', useCase: arg('--use-case') || null }
  } else {
    const changed = changedFiles(arg('--base'))
    selected = select(joint, plan, { sub, changed })
    scope = { kind: 'impact', changed: changed || [] }
  }
  selected = dedupe(selected)
  // 执行级去重：先记录 owner 级选例数，再按 (kind,target,selector) 合并执行。
  const ownerSelections = selected
  selected = collapseExecutions(selected)

  const runId = arg('--run-id') || randomUUID()
  console.log(`[test-gate] ${sub}：runId=${runId}，选中 ${selected.length} 项${dryRun ? '（dry-run）' : ''}`)

  if (!dryRun && selected.length === 0) {
    console.error('[test-gate] 零选例：不产成功证据（检查 plan/test-design 的 join 与 --use-case/--story 取值）。')
    process.exit(1)
  }

  const startedMs = Date.now()
  const tests = selected.map((s) => runOne(s, dryRun, startedMs))
  const executed = tests.reduce((n, t) => n + (t.executed || 0), 0)
  const uniqueCases = new Set()
  for (const t of tests) for (const c of t.cases ?? []) uniqueCases.add(c)
  const summary = {
    total: tests.length,
    selections: ownerSelections.length,
    uniqueTests: uniqueCases.size,
    passed: tests.filter((t) => t.status === 'passed').length,
    failed: tests.filter((t) => t.status === 'failed').length,
    skipped: tests.filter((t) => t.status === 'skipped').length,
    executed,
  }
  const result = {
    schemaVersion: RESULT_SCHEMA_VERSION,
    runId,
    cliVersion: CLI_VERSION,
    generatedAt: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    revision: plan.revision ?? null,
    planHash: computePlanHash(plan),
    testDesignHash: design.designHash ?? null,
    scope,
    runtime,
    passed: summary.failed === 0 && !dryRun && summary.skipped === 0,
    summary,
    tests,
  }

  const dir = join(ROOT, '.weave', 'test')
  mkdirSync(dir, { recursive: true })
  const out = join(dir, `test-result-${runId}.json`)
  if (!dryRun) {
    writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`)
    // 结果索引：失败尝试也留痕（可追溯），但 closeout 只引用显式 runId。
    const indexFile = join(dir, 'index.json')
    let index = []
    if (existsSync(indexFile)) {
      try {
        const parsed = JSON.parse(readFileSync(indexFile, 'utf8'))
        if (Array.isArray(parsed)) index = parsed
      } catch {
        index = []
      }
    }
    index.push({
      runId,
      scope: scope.kind,
      selections: summary.selections,
      uniqueTests: summary.uniqueTests,
      executed,
      passed: result.passed,
      generatedAt: result.generatedAt,
      resultPath: rel(out),
    })
    writeFileSync(indexFile, `${JSON.stringify(index, null, 2)}\n`)
  }

  console.log(
    `[test-gate] 结果：passed ${summary.passed} / failed ${summary.failed} / skipped ${summary.skipped} / ` +
      `executed ${executed}（选例 ${summary.selections}，唯一用例 ${summary.uniqueTests}）`,
  )
  if (summary.skipped) console.warn(`[test-gate] 告警：${summary.skipped} 项被跳过（环境受限，需在 detail 说明；不得视为通过）`)
  if (dryRun) return
  if (summary.executed === 0) console.error('[test-gate] 实际执行测试数为 0：不得作为成功证据。')
  if (summary.failed) {
    for (const t of tests.filter((x) => x.status === 'failed')) console.error(`  ✗ ${t.id}：${t.detail}`)
  }
  console.log(`[test-gate] 结果落盘：${rel(out)}`)
  process.exit(summary.failed > 0 || summary.executed === 0 || summary.skipped > 0 ? 1 : 0)
}

// 仅在直接执行时跑 CLI；被 evidence.mjs 等 import 时只提供纯函数（countExecuted）。
if (isDirectRun(import.meta.url)) main()
