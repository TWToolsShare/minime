#!/usr/bin/env node
// 契约形状 lint（G2 门禁，随生成工程分发）。零依赖、跨平台。
//
// 用法：
//   node scripts/contract-lint.mjs <dir|file...>            # 校验 contracts/（或指定文件）
//   node scripts/contract-lint.mjs contracts/ --module demo # 只校验某个业务契约
//   node scripts/contract-lint.mjs contracts/ --fix         # 机械补齐 L7 缺失的 4xx 声明后校验
// 退出码：0=通过；1=有违规；2=用法/IO 错误。
//
// 判据来源：技能 server-infrastructure-dev（端点路由形状与六类端点类型）、server-api-contract（Long 精度 / 鉴权 / 错误码）。
//   L1 路由形状   Resource / Operation 必须是 `/{scope}/{module}/resource|operation/v{n}/`；Derive 必须 `/derive/{module}/`；
//                服务间内部端点必须是 `/open/{module}/internal/v{n}/`
//   L2 方法      Resource 只读（get/post 查询）、Operation 只写（post/put/delete/patch）——读写分离；internal 只接受 get/post
//   L3 鉴权      Resource / Operation 必须有 `security: [{bearerAuth: []}]`；Derive 必须 `@Hidden` 语义（`x-hidden: true`）
//                免登录端点写 `x-public: true`：与 `security` 互斥，且只允许 GET/POST 查询类
//                internal 端点鉴权由框架/业务校验（如服务令牌），不得声明 bearerAuth；可标 `x-internal: true`（与 `x-public` 互斥）
//   L4 operationId 全局唯一、非空、与路径末段同名（实现方法同名的可核对前提）
//   L5 Long 精度 任何 `type: integer` + `format: int64` 必须写成 `type: string`（雪花 ID 超 MAX_SAFE_INTEGER）
//   L6 x-module  业务契约根级必须有 `x-module` 且与文件名一致（framework/ 副本不检查）
//   L7 错误响应 每个端点必须声明至少 1 个 4xx/5xx 响应（`default` 不算）
//   L8 错误码   契约里 `x-error-codes: [码...]` 引用的码必须在 `contracts/framework/errors.yaml` 内登记且唯一；
//                该文件不存在时登记表为空 → 任一引用即失败（先补登记表，再引码）
//
// 说明：本脚本**只读契约文本**，不做缩进之外的 YAML 解析（零依赖）；行级规则对标准 OpenAPI 缩进（2 空格）成立。
//       `--fix` 按行号倒序插入缺失声明，只补 L7，不重排原文。
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'
import { isDirectRun } from './lib/direct-run.mjs'

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']
const SCOPES = ['manage', 'WebAPI', 'mini', 'open']
const ROUTE_RES = /^\/([A-Za-z]+)\/([A-Za-z0-9_-]+)\/(resource|operation)\/v(\d+)\/([A-Za-z0-9_]+)$/
const ROUTE_DERIVE = /^\/derive\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_]+)$/
// 服务间内部端点：scope 固定 open（manage/WebAPI/mini 不开放该通道）
const ROUTE_INTERNAL = /^\/open\/([A-Za-z0-9_-]+)\/internal\/v(\d+)\/([A-Za-z0-9_]+)$/
const ERROR_CODES_FILE = join('contracts', 'framework', 'errors.yaml')

const problems = []
const bad = (file, rule, path, msg) => problems.push({ file, rule, path, msg })

function args() {
  const out = { targets: [], module: null, fix: false }
  for (let i = 2; i < process.argv.length; i += 1) {
    const a = process.argv[i]
    if (a === '--module') out.module = process.argv[++i]
    else if (a === '--fix') out.fix = true
    else if (a.startsWith('--')) {
      console.error(`[contract-lint] 未知参数：${a}`)
      process.exit(2)
    } else out.targets.push(a)
  }
  if (!out.targets.length) out.targets = ['contracts']
  return out
}

function walkYaml(target, out = []) {
  if (!existsSync(target)) return out
  if (statSync(target).isFile()) {
    if (/\.ya?ml$/.test(target)) out.push(target)
    return out
  }
  for (const e of readdirSync(target, { withFileTypes: true })) {
    const abs = join(target, e.name)
    if (e.isDirectory()) {
      if (e.name === 'framework') continue // 框架副本只读，由 hexa 侧 G3 守，不在此重复判
      walkYaml(abs, out)
    } else if (/\.ya?ml$/.test(e.name)) out.push(abs)
  }
  return out
}

/**
 * 错误码登记表：`contracts/framework/errors.yaml` 的 `codes:` 列表，每项至少含 `code: <6 位数字>`。
 * 返回 { found, codes: Map<code, line>, dup: [{code, lines}] }；文件不存在时 found=false、codes 为空。
 */
function loadErrorRegistry() {
  const file = resolve(ERROR_CODES_FILE)
  const out = { file, found: existsSync(file), codes: new Map(), dup: [] }
  if (!out.found) return out
  const lines = readFileSync(file, 'utf8').split(/\r?\n/)
  let inCodes = false
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]
    if (/^\S/.test(raw)) {
      inCodes = /^codes:\s*$/.test(raw)
      continue
    }
    if (!inCodes || !/^\s*-\s/.test(raw)) continue
    // 兼容两种写法：`- code: 401001` 与 `- 401001`
    const m = /^\s*-\s*(?:code:\s*)?'?"?(\d{6})'?"?\s*$/.exec(raw)
    if (!m) continue
    const code = m[1]
    if (out.codes.has(code)) out.dup.push({ code, lines: [out.codes.get(code), i + 1] })
    else out.codes.set(code, i + 1)
  }
  return out
}

/**
 * 行级抽取：返回
 *   { xModule, paths: [{ path, method, line, operationId, hasSecurity, noSecurity, public, hidden, responses, errorCodes }], longInts }
 *   responses：本端点声明的响应码字符串数组（`'200'` / `'4XX'` / `default` …）
 *   errorCodes：[{ code, line }]（`x-error-codes` 内联列表与列表项两种写法）
 */
function parseContract(text) {
  const lines = text.split(/\r?\n/)
  const out = { xModule: null, paths: [], longInts: [] }
  let inPaths = false
  let curPath = null
  let curMethod = null
  let curOp = null
  let inSecurity = false
  let inResponses = false
  let inErrorCodes = false

  const flush = () => {
    if (curOp) out.paths.push(curOp)
    curOp = null
  }

  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i]
    const line = i + 1
    if (/^\S/.test(raw)) {
      flush()
      inPaths = /^paths:\s*$/.test(raw)
      inSecurity = false
      inResponses = false
      inErrorCodes = false
      curPath = null
      curMethod = null
      const xm = /^x-module:\s*(\S+)\s*$/.exec(raw)
      if (xm) out.xModule = xm[1]
      continue
    }
    // Long → string 精度：任意位置出现 int64 都算违规（契约里不应出现该组合）
    if (/format:\s*int64\b/.test(raw)) out.longInts.push({ line, text: raw.trim() })

    if (!inPaths) continue
    const p = /^ {2}(\/\S*?):\s*$/.exec(raw)
    if (p) {
      flush()
      curPath = p[1]
      curMethod = null
      continue
    }
    const m = /^ {4}([a-z]+):\s*$/.exec(raw)
    if (m && HTTP_METHODS.includes(m[1]) && curPath) {
      flush()
      curMethod = m[1]
      curOp = {
        path: curPath,
        method: m[1],
        line,
        operationId: null,
        hasSecurity: false,
        noSecurity: false,
        public: false,
        hidden: false,
        internal: false,
        badSchemes: [],
        responses: [],
        errorCodes: [],
      }
      inSecurity = false
      inResponses = false
      inErrorCodes = false
      continue
    }
    if (!curOp) continue
    // 注意：方法块的键（security / operationId / …）在契约里是 6 空格缩进
    if (/^ {6}security:\s*\[\s*\]\s*$/.test(raw)) {
      curOp.noSecurity = true
      inSecurity = false
      inResponses = false
      inErrorCodes = false
      continue
    }
    if (/^ {6}security:\s*$/.test(raw)) {
      inSecurity = true
      curOp.hasSecurity = true
      inResponses = false
      inErrorCodes = false
      continue
    }
    if (inSecurity) {
      // security 块的列表项：8 空格 `- bearerAuth: []`
      if (/^ {6,8}-\s/.test(raw)) {
        if (!/bearerAuth/.test(raw) && !/^\s*-\s*$/.test(raw)) curOp.badSchemes.push(raw.trim())
        continue
      }
      inSecurity = false
    }
    if (/^ {6}x-public:\s*true\s*$/.test(raw)) {
      curOp.public = true
      continue
    }
    if (/^ {6}x-internal:\s*true\s*$/.test(raw)) {
      curOp.internal = true
      continue
    }
    if (/^ {6}responses:\s*$/.test(raw)) {
      inResponses = true
      inErrorCodes = false
      curOp.responsesLine = line
      continue
    }
    // 行内写法 `responses: { '200': { description: ok } }`：解析出码即可（--fix 不处理行内块）
    const inlineRs = /^ {6}responses:\s*\{(.*)\}\s*$/.exec(raw)
    if (inlineRs) {
      for (const t of inlineRs[1].matchAll(/'?"?([0-5]\d{2})'?"?\s*:/g)) curOp.responses.push(t[1])
      inResponses = false
      continue
    }
    if (inResponses) {
      // 响应码行只认「8 空格 + 响应码」，且必须是 1xx-5xx 或 default；
      // 否则 `content:` / `schema:` 这类响应体子键会被误当成响应码。
      const rc = /^ {8}'?"?([0-5]\d{2}|[0-5]XX|[0-5]xx|default)'?"?:/.exec(raw)
      if (rc) {
        curOp.responses.push(rc[1])
        continue
      }
      if (/^ {6}\S/.test(raw)) {
        inResponses = false
        // 不 continue：本行可能是同名缩进的其他方法级键（x-public / x-error-codes …）
      }
    }
    // 错误码：`x-error-codes: ['401001', '500001']` 或 `x-error-codes:` + 列表项
    const inlineEc = /^ {6}x-error-codes:\s*\[(.*)\]\s*$/.exec(raw)
    if (inlineEc) {
      for (const t of inlineEc[1].split(',')) {
        const c = /'?"?(\d{6})'?"?/.exec(t.trim())
        if (c) curOp.errorCodes.push({ code: c[1], line })
      }
      inErrorCodes = false
      continue
    }
    if (/^ {6}x-error-codes:\s*$/.test(raw)) {
      inErrorCodes = true
      continue
    }
    if (inErrorCodes) {
      if (/^ {6,8}-\s/.test(raw)) {
        const c = /(\d{6})/.exec(raw)
        if (c) curOp.errorCodes.push({ code: c[1], line })
        continue
      }
      inErrorCodes = false
    }
    const op = /^ {6}operationId:\s*(\S+)\s*$/.exec(raw)
    if (op) {
      curOp.operationId = op[1]
      curOp.opLine = line
    }
    if (/^ {6}x-hidden:\s*true\s*$/.test(raw)) curOp.hidden = true
  }
  flush()
  return out
}

function lintFile(file, mod, seen, registry) {
  const text = readFileSync(file, 'utf8')
  const c = parseContract(text)
  if (!c.xModule) bad(file, 'L6', 'x-module', '业务契约根级缺少 x-module')
  else if (mod && c.xModule !== mod) bad(file, 'L6', 'x-module', `x-module=${c.xModule} 与文件名 ${mod} 不一致`)

  for (const li of c.longInts) bad(file, 'L5', `line ${li.line}`, `Long 精度：int64 必须写成 type: string（${li.text}）`)

  if (c.paths.length === 0) bad(file, 'L1', 'paths', '未解析出任何端点（paths 为空或缩进非 2 空格）')

  for (const p of c.paths) {
    for (const s of p.badSchemes) bad(file, 'L3', p.path, `security 方案不是 bearerAuth：${s}`)
    const isDerive = ROUTE_DERIVE.test(p.path)
    const res = ROUTE_RES.exec(p.path)
    const isInternal = ROUTE_INTERNAL.test(p.path)
    if (!isDerive && !res && !isInternal) {
      bad(file, 'L1', p.path, '路径不符合端点形状：应为 /{scope}/{module}/resource|operation/v{n}/<action>、/derive/{module}/<action> 或 /open/{module}/internal/v{n}/<action>')
    }

    // L3 鉴权：x-public（免登录）与 security 互斥；免登录只允许查询类
    if (p.public) {
      if (p.hasSecurity) bad(file, 'L3', p.path, 'x-public: true 与 security 互斥（免登录端点不得再声明 bearerAuth）')
      if (!['get', 'post'].includes(p.method)) bad(file, 'L3', p.path, `x-public: true 只允许 GET/POST 查询类端点，不接受 ${p.method.toUpperCase()}`)
      if (isDerive) bad(file, 'L3', p.path, 'x-public: true 只用于对外免登录业务端点；域内衍生端点用 x-hidden: true')
      // 免登录只允许查询类：GET 天然是查询；POST 只有 Resource 才可能是查询（Operation 是写操作）
      if (res && res[3] === 'operation') bad(file, 'L3', p.path, 'x-public: true 不允许用于写操作端点（operation）')
    }
    // L2/L3：服务间内部端点（scope 固定 open，GET/POST，鉴权由框架/业务校验）
    if (isInternal) {
      if (!['get', 'post'].includes(p.method)) bad(file, 'L2', p.path, `服务间内部端点只接受 GET/POST，不接受 ${p.method.toUpperCase()}`)
      if (p.hasSecurity) bad(file, 'L3', p.path, '服务间内部端点鉴权由业务/框架校验（如服务令牌），不得声明 bearerAuth')
      if (p.public) bad(file, 'L3', p.path, '内部端点与 x-public 互斥：服务间通道不对公网免登录，需要标记时用 x-internal: true')
    }
    if (p.internal) {
      if (!isInternal) bad(file, 'L3', p.path, 'x-internal: true 只用于 /open/{module}/internal/v{n}/<action>')
      if (p.public) bad(file, 'L3', p.path, 'x-internal 与 x-public 互斥')
    }
    if (res) {
      if (!SCOPES.includes(res[1])) bad(file, 'L1', p.path, `scope "${res[1]}" 不在 ${SCOPES.join('|')} 内`)
      const kind = res[3]
      if (kind === 'resource' && !['get', 'post'].includes(p.method)) bad(file, 'L2', p.path, `Resource 只读，不接受 ${p.method.toUpperCase()}`)
      if (kind === 'operation' && !['post', 'put', 'patch', 'delete'].includes(p.method)) bad(file, 'L2', p.path, `Operation 是写操作，不接受 ${p.method.toUpperCase()}`)
      if (!p.hasSecurity && !p.public) bad(file, 'L3', p.path, 'Resource/Operation 必须声明 security: [{bearerAuth: []}]（免登录端点改用 x-public: true）')
    }

    // L7 错误响应：至少一个 4xx/5xx（`default` 不算，避免用一个兜底遮盖错误分支）
    if (!p.responses.some((r) => /^[45]/.test(r))) {
      bad(file, 'L7', p.path, `未声明错误响应：responses 需至少含 1 个 4xx/5xx（当前 ${p.responses.length ? p.responses.join(', ') : '无'}）`)
    }

    // L8 错误码登记：引用的码必须在 framework/errors.yaml 登记
    for (const ec of p.errorCodes) {
      if (!registry.found) {
        bad(file, 'L8', p.path, `引用了错误码 ${ec.code}，但 ${ERROR_CODES_FILE} 不存在（未登记）`)
      } else if (!registry.codes.has(ec.code)) {
        bad(file, 'L8', p.path, `错误码 ${ec.code} 未在 ${ERROR_CODES_FILE} 登记`)
      }
    }

    if (isDerive !== p.hidden) {
      bad(file, 'L3', p.path, `Derive 与 x-hidden 必须同真同假（路径 ${isDerive ? '是' : '不是'} Derive，x-hidden=${p.hidden}）`)
    }
    if (isDerive && (p.hasSecurity || p.noSecurity)) bad(file, 'L3', p.path, 'Derive 是域内衍生端点，不加鉴权（不加 security）')

    if (!p.operationId) bad(file, 'L4', p.path, '缺 operationId')
    else {
      const tail = p.path.split('/').pop()
      if (p.operationId !== tail) bad(file, 'L4', p.path, `operationId "${p.operationId}" 应与路径末段 "${tail}" 同名`)
      if (seen.has(p.operationId)) bad(file, 'L4', p.path, `operationId "${p.operationId}" 与 ${seen.get(p.operationId)} 重复`)
      else seen.set(p.operationId, `${relative(process.cwd(), file)}:${p.opLine}`)
    }
  }
}

/**
 * `--fix`：为缺 L7 声明的端点机械补一行 `'401': { description: 未登录 }`。
 * 只补声明、不改 schema，也不替用户判断业务错误码（409/404 等仍须人工）；默认 401
 * 因鉴权已由 L3 强制（Resource/Operation 必带 bearerAuth），最不容易写错。
 * 返回 { fixed: [{ path, line }] }；insertions 按行号从大到小插入，避免前面行号偏移，原文件顺序不变。
 */
function fixL7(file) {
  const text = readFileSync(file, 'utf8')
  const c = parseContract(text)
  const missing = c.paths.filter((p) => p.responsesLine && !p.responses.some((r) => /^[45]/.test(r)))
  if (!missing.length) return { fixed: [] }
  const lines = text.split(/\r?\n/)
  const inserts = []
  for (const p of missing) {
    // 从 responses: 行往后找块结束：首行内容缩进小于响应码（8 空格）即为块外或文件尾；
    // 插入点取块内最后一个非空行之后（不把声明插进块尾空行与下一键之间）。
    let end = lines.length;
    for (let i = p.responsesLine; i < lines.length; i += 1) {
      const raw = lines[i]
      if (!raw.trim()) continue
      const indent = /^ */.exec(raw)[0].length
      if (indent < 8) {
        end = i;
        break
      }
    }
    let at = end;
    while (at > p.responsesLine && !lines[at - 1].trim()) at -= 1
    inserts.push({ at, path: p.path })
  }
  inserts.sort((x, y) => y.at - x.at)
  for (const ins of inserts) lines.splice(ins.at, 0, "        '401': { description: 未登录 }")
  writeFileSync(file, lines.join('\n'))
  return { fixed: inserts.map((x) => ({ path: x.path, line: x.at + 1 })) }
}

function main() {
  const a = args()
  const files = []
  for (const t of a.targets) {
    const abs = resolve(t)
    if (!existsSync(abs)) {
      console.error(`[contract-lint] 目标不存在：${abs}`)
      process.exit(2)
    }
    walkYaml(abs, files)
  }
  if (a.fix) {
    let n = 0
    for (const f of files) {
      const mod = basename(f).replace(/\.ya?ml$/, '')
      if (a.module && mod !== a.module) continue
      const { fixed } = fixL7(f)
      for (const x of fixed) console.log(`[contract-lint] --fix：${relative(process.cwd(), f)} @ ${x.path} 补 '401'（line ${x.line}）`)
      n += fixed.length
    }
    console.log(`[contract-lint] --fix 完成：补齐 ${n} 个端点的 4xx 声明（仅机械补声明，业务错误码仍需人工确认）。`)
  }
  // 错误码登记表本身也要干净（重复码 = 无法判定文案归属），即使业务契约尚未进入阶段
  const registry = loadErrorRegistry()
  for (const d of registry.dup) {
    bad(registry.file, 'L8', `line ${d.lines.join('/')}`, `错误码 ${d.code} 在登记表中重复`)
  }
  if (!files.length) {
    if (problems.length) {
      for (const p of problems) console.error(`ERROR [lint] ${relative(process.cwd(), p.file)} @ ${p.path} [${p.rule}] — ${p.msg}`)
      console.log(`[contract-lint] 未发现业务契约 YAML，但登记表有 ${problems.length} 处违规。`)
      process.exit(1)
    }
    console.log('[contract-lint] 未发现业务契约 YAML（未进入契约阶段）：跳过。')
    process.exit(0)
  }
  const seen = new Map()
  for (const f of files) {
    const mod = basename(f).replace(/\.ya?ml$/, '')
    if (a.module && mod !== a.module) continue
    lintFile(f, mod, seen, registry)
  }
  const rel = (f) => (f ? relative(process.cwd(), f) : '<inline>')
  for (const p of problems) console.error(`ERROR [lint] ${rel(p.file)} @ ${p.path} [${p.rule}] — ${p.msg}`)
  console.log(`[contract-lint] 校验 ${files.length} 个契约，违规 ${problems.length} 处。`)
  process.exit(problems.length === 0 ? 0 : 1)
}

// 作为 CLI 直接执行才跑 main；被 import（单测/复用）时不执行
if (isDirectRun(import.meta.url)) main()
