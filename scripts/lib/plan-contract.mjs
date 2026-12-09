// 计划/测试设计契约共享 helper（零依赖、跨平台）——生产、校验、选例共用同一规范。
//
// 规范来源（唯一实现）：
//   - planHash：方案 §5.1 冻结算法 —— 删除根级 planHash 与 generatedAt，对象键递归按
//     JS 字符串序排序、数组保持原序、JSON 标准紧凑序列化，UTF-8 取 SHA-256，
//     输出 `sha256:<64位小写hex>`；不裁剪字符串、不做 Unicode 归一化；
//     非有限数、重复 JSON 键须拒绝。
//   - designHash：test-design.json 同口径（删除根级 designHash）。
//   - 覆盖基准：docs/01-requirements/use-cases/{ver}/use-cases.json。
//   - join：plan.json × test-design.json 按 (Story, UC) 关联，选例集合供 test-gate 消费。
//
// 禁止在本文件外另写第二份 hash / join 实现（方案 §5.1、§11.1）。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** 契约违规（用 value 而非 message，避免与 Error.message 混淆）。 */
export class ContractError extends Error {
  constructor(value) {
    super(value)
    this.name = 'ContractError'
    this.value = value
  }
}

// ---------------------------------------------------------------------------
// 严格 JSON 解析：拒绝重复键、非法数值
// ---------------------------------------------------------------------------

/**
 * 解析 JSON 文本并拒绝重复键与非有限数。
 * JSON.parse 的 reviver 拿到的是已覆盖值，故用扫描器按「对象作用域」检测重复键。
 * @param {string} text
 * @param {string} [label] 报错时的来源标识
 * @returns {unknown}
 */
export function parseStrictJson(text, label = '<json>') {
  const source = String(text)
  detectDuplicateKeys(source, label)
  verifyNoNonFinite(source, label)
  return JSON.parse(source)
}

/** 栈式扫描：只比较同一对象字面量内的键，不同层级的同名键合法。 */
function detectDuplicateKeys(source, label) {
  const stack = []
  let i = 0
  let inStr = false
  let esc = false
  let strStart = -1
  const lastStr = () => JSON.parse(source.slice(strStart, i + 1))

  while (i < source.length) {
    const ch = source[i]
    if (inStr) {
      if (esc) esc = false
      else if (ch === '\\') esc = true
      else if (ch === '"') {
        inStr = false
        let j = i + 1
        while (j < source.length && /\s/.test(source[j])) j += 1
        const scope = stack[stack.length - 1]
        if (source[j] === ':' && scope && scope.type === '{') {
          const key = lastStr()
          if (scope.keys.has(key)) throw new ContractError(`${label}: 存在重复键 ${JSON.stringify(key)}`)
          scope.keys.add(key)
        }
      }
      i += 1
      continue
    }
    if (ch === '"') {
      inStr = true
      strStart = i
    } else if (ch === '{') stack.push({ type: '{', keys: new Set() })
    else if (ch === '[') stack.push({ type: '[', keys: null })
    else if (ch === '}' || ch === ']') stack.pop()
    i += 1
  }
  if (stack.length !== 0) throw new ContractError(`${label}: JSON 括号不配对`)
}

/** 拒绝 NaN / Infinity 字面量与超出安全整数范围的裸数字（JSON 标准不允许，但 JS 解析器会静默处理）。 */
function verifyNoNonFinite(source, label) {
  if (/(?:^|[\s:,[{])(?:NaN|Infinity|-Infinity)(?=$|[\s,\]}:])/.test(source)) {
    throw new ContractError(`${label}: 含非有限数值（NaN/Infinity）`)
  }
  return source
}

// ---------------------------------------------------------------------------
// 规范化与摘要
// ---------------------------------------------------------------------------

/** 递归按键排序（数组保序）。 */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value).sort()) out[key] = canonical(value[key])
    return out
  }
  return value
}

/** `sha256:` + 64 位小写 hex。 */
export function sha256Hex(text) {
  return `sha256:${createHash('sha256').update(String(text), 'utf8').digest('hex')}`
}

/**
 * 计划摘要：删除根级 planHash 与 generatedAt 后规范化取 SHA-256。
 * @param {object} plan
 */
export function computePlanHash(plan) {
  const { planHash: _ph, generatedAt: _ga, ...body } = plan
  return sha256Hex(JSON.stringify(canonical(body)))
}

/**
 * 测试设计摘要：删除根级 designHash 后同口径。
 * @param {object} design
 */
export function computeDesignHash(design) {
  const { designHash: _dh, ...body } = design
  return sha256Hex(JSON.stringify(canonical(body)))
}

// ---------------------------------------------------------------------------
// 选择器规范化
// ---------------------------------------------------------------------------

/**
 * 前端选择器：执行期以 frontend/ 为 cwd，故只去除一次 `frontend/` 前缀；
 * `#case` 部分原样保留，由 runner 适配层单独消费。
 * @param {string} selector
 * @returns {{ file: string, caseName: string }}
 */
export function splitFrontendSelector(selector) {
  const raw = String(selector)
  const body = raw.startsWith('frontend/') ? raw.slice('frontend/'.length) : raw
  const idx = body.indexOf('#')
  return idx < 0 ? { file: body, caseName: '' } : { file: body.slice(0, idx), caseName: body.slice(idx + 1) }
}

/** 执行键：(scopeId, kind, target, selector) —— 去重与匹配的唯一标识。 */
export function executionKey(scopeId, kind, target, selector) {
  return `${scopeId}|${kind}|${target}|${selector}`
}

// ---------------------------------------------------------------------------
// join：plan.json × test-design.json
// ---------------------------------------------------------------------------

/** 选择器既可为字符串，也可为 `{selector,target}` 对象；其他形状视为空。 */
function selectorOf(value) {
  if (typeof value === 'string') return value
  return value && typeof value === 'object' ? String(value.selector ?? '') : ''
}

function selectorList(list) {
  return [...new Set((Array.isArray(list) ? list : []).map(selectorOf).filter(Boolean))]
}

/**
 * 测试设计的读取归一：接受三种契约形状——
 *  - 历史/技能形状 `{ stories:[{story,integration_tests}], useCases:[{useCase,unit_tests,security_cases,cases}] }`
 *  - 运行时形状 `{ use_cases:[{id,cases:[{…,selector,target}]}], stories:[{id,integration_selector,target}] }`
 *  - 嵌套形状 `{ stories:[{id|story,integration_tests,use_cases:[{id|useCase,unit_tests,...}]}] }`
 * 归一后统一为历史形状；选择器字符串 / `{selector,target}` 对象均可。无法识别时抛明确错误。
 * @param {object} design
 */
export function normalizeTestDesign(design) {
  if (!design || typeof design !== 'object' || Array.isArray(design)) {
    throw new ContractError('test-design 无法归一：顶层必须是对象')
  }
  const useCases = new Map()
  const addUseCase = (raw) => {
    if (!raw || typeof raw !== 'object') return
    const id = raw.id ?? raw.useCase
    if (!id) return
    const prev = useCases.get(id)
    const cases = [...(prev?.caseList ?? []), ...(Array.isArray(raw.cases) ? raw.cases : [])]
    useCases.set(id, {
      useCase: id,
      caseList: cases,
      unit_tests: [...new Set([...(prev?.unit_tests ?? []), ...selectorList(raw.unit_tests), ...selectorList(cases)])],
      security_cases: [...new Set([...(prev?.security_cases ?? []), ...selectorList(raw.security_cases ?? raw.securityCases)])],
    })
  }

  for (const uc of Array.isArray(design.use_cases) ? design.use_cases : []) addUseCase(uc)
  for (const uc of Array.isArray(design.useCases) ? design.useCases : []) addUseCase(uc)

  const stories = []
  for (const story of Array.isArray(design.stories) ? design.stories : []) {
    const id = story?.story ?? story?.id
    if (id) {
      stories.push({
        ...story,
        story: id,
        integration_tests: [
          ...new Set([
            ...selectorList(story.integration_tests),
            ...selectorList([story.integration_test, story.integration_selector]),
          ]),
        ],
      })
    }
    for (const uc of Array.isArray(story?.use_cases) ? story.use_cases : []) addUseCase(uc)
    for (const uc of Array.isArray(story?.useCases) ? story.useCases : []) addUseCase(uc)
  }

  if (!stories.length && !useCases.size) {
    throw new ContractError('test-design 无法归一：需 stories[] / useCases[] / use_cases[]（含 stories[].use_cases[] 嵌套形状）')
  }
  return {
    ...design,
    stories,
    useCases: [...useCases.values()].map(({ caseList, ...rest }) => ({ ...rest, cases: caseList })),
  }
}

/**
 * 按 (Story, UC) 关联计划与测试设计，产出 test-gate 的选例集合。
 * 冲突（同一 case、同一 owner/selector 但 target 不同、Story 集成绑定不一致）硬失败。
 * @param {object} plan
 * @param {object} rawDesign
 * @returns {{ byUseCase: Map<string, {unit: string[], security: string[], story: string}>, byStory: Map<string, string[]>, keys: Set<string> }}
 */
export function joinPlanAndDesign(plan, rawDesign) {
  const design = normalizeTestDesign(rawDesign)
  const byUseCase = new Map()
  const byStory = new Map()
  const keys = new Set()

  const designStories = new Map()
  for (const s of design?.stories ?? []) designStories.set(s.story, s.integration_tests ?? [])
  const designCases = new Map()
  for (const uc of design?.useCases ?? []) designCases.set(uc.useCase, uc)

  for (const story of plan?.stories ?? []) {
    const planned = story.integration_test?.selector
    const designed = designStories.get(story.id) ?? []
    // 计划声明了集成绑定 → 必须在设计中可见；设计未覆盖该 Story 时以计划为准（否则 join 无事可做）。
    if (planned && designed.length > 0 && !designed.includes(planned)) {
      throw new ContractError(`Story ${story.id}: 计划的 integration_test ${planned} 不在 test-design 中`)
    }
    byStory.set(story.id, planned ? [planned] : [...designed])
    for (const sel of byStory.get(story.id)) keys.add(executionKey(story.id, 'integration', story.integration_test?.target ?? '', sel))

    for (const uc of story.use_cases ?? []) {
      const plannedUnits = (uc.unit_tests ?? []).map((t) => t.selector)
      const dc = designCases.get(uc.id)
      if (!dc) throw new ContractError(`UC ${uc.id}: test-design 缺少对应设计`)
      const designedUnits = dc.unit_tests ?? []
      const missing = plannedUnits.filter((s) => !designedUnits.includes(s))
      if (missing.length > 0) {
        throw new ContractError(`UC ${uc.id}: 计划的 unit_tests 未在设计中选择器 ${missing.join(', ')}`)
      }
      const unitTargets = new Map((uc.unit_tests ?? []).map((t) => [t.selector, t.target]))
      for (const sel of designedUnits) {
        const target = unitTargets.get(sel) ?? ''
        keys.add(executionKey(uc.id, 'unit', target, sel))
      }
      byUseCase.set(uc.id, {
        unit: [...designedUnits],
        security: [...(dc.security_cases ?? [])],
        story: story.id,
      })
    }
  }
  return { byUseCase, byStory, keys }
}

// ---------------------------------------------------------------------------
// 覆盖基准：01 用例册
// ---------------------------------------------------------------------------

/**
 * 读取 01 用例册（覆盖基准）。找不到时返回 null（调用方决定降级或报错）。
 * @param {string} cwd 工程根
 */
export function loadUseCaseBook(cwd = process.cwd()) {
  const dir = join(cwd, 'docs', '01-requirements', 'use-cases')
  if (!existsSync(dir)) return null
  for (const ver of readdirSync(dir)) {
    const file = join(dir, ver, 'use-cases.json')
    if (existsSync(file)) return parseStrictJson(readFileSync(file, 'utf8'), file)
  }
  return null
}

/** 读取 plan.json（工程根固定路径）。 */
export function loadPlan(cwd = process.cwd()) {
  const file = join(cwd, 'docs', '00-plan', 'plan.json')
  return existsSync(file) ? parseStrictJson(readFileSync(file, 'utf8'), file) : null
}

/** 读取 test-design.json（固定路径，取目录下唯一版本）。 */
export function loadTestDesign(cwd = process.cwd()) {
  const dir = join(cwd, 'docs', '03-system-design', 'test-design')
  if (!existsSync(dir)) return null
  for (const ver of readdirSync(dir)) {
    const file = join(dir, ver, 'test-design.json')
    if (existsSync(file)) return parseStrictJson(readFileSync(file, 'utf8'), file)
  }
  return null
}
