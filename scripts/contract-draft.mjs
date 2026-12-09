#!/usr/bin/env node
// 契约反向草稿（**不进 CI**、不作合并依据）。零依赖、跨平台。
//
// 用途：从已有后端实现扫出 HTTP 端点，生成 `contracts/<模块>.yaml` 的**草稿**，
// 供接手存量代码时快速起草；草稿必须经 `server-api-contract` 人工审定后才可入库。
//
//   node scripts/contract-draft.mjs <源码根...> [--module <域>] [--out <file>] [--stdout]
// 判定口径（与 contract-lint 的 L1/L3 一致）：
//   - `@RequestMapping("/{scope}/{module}/{resource|operation}/v{n}")` 取类级前缀，
//     `@PostMapping("/action")` 等方法注解拼出路径；operationId = 方法名；
//   - 类或方法带 `@Hidden` → `x-hidden: true` 且归入 `/derive/` 路径（无前缀时按类名推断）；
//   - 有 `@RequiresPermissions` → 输出 `security: [{bearerAuth: []}]` 并在 summary 末尾标注权限码。
// 退出码：0=成功（含 0 端点）；2=用法错误。
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, basename, relative } from 'node:path'

const METHODS = { GetMapping: 'get', PostMapping: 'post', PutMapping: 'put', PatchMapping: 'patch', DeleteMapping: 'delete', RequestMapping: null }
// 与 contract-lint 的 L1 同口径：只收端点里的 HTTP 形状（Resource/Operation、服务间 internal）
const ROUTE_BUSINESS = /^\/[A-Za-z]+\/[A-Za-z0-9_-]+\/(?:resource|operation)\/v\d+\/[A-Za-z0-9_]+$/
const ROUTE_INTERNAL = /^\/open\/[A-Za-z0-9_-]+\/internal\/v\d+\/[A-Za-z0-9_]+$/
const skipped = []

function args() {
  const out = { roots: [], module: null, outFile: null, stdout: false }
  for (let i = 2; i < process.argv.length; i += 1) {
    const a = process.argv[i]
    if (a === '--module') out.module = process.argv[++i]
    else if (a === '--out') out.outFile = process.argv[++i]
    else if (a === '--stdout') out.stdout = true
    else if (a.startsWith('--')) {
      console.error(`[contract-draft] 未知参数：${a}`)
      process.exit(2)
    } else out.roots.push(a)
  }
  if (!out.roots.length) out.roots = ['server']
  return out
}

function walkSources(dir, out = []) {
  if (!existsSync(dir)) return out
  if (statSync(dir).isFile()) {
    if (/\.(java|groovy)$/.test(dir)) out.push(dir)
    return out
  }
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, e.name)
    if (e.isDirectory()) {
      if (!['build', 'target', 'node_modules', '.gradle'].includes(e.name)) walkSources(abs, out)
    } else if (/\.(java|groovy)$/.test(e.name)) out.push(abs)
  }
  return out
}

const strList = (raw) => [...raw.matchAll(/["']([^"']+)["']/g)].map((m) => m[1])

/** 从注解文本里取路径值（`@XxxMapping("/a")` / `value = ["/a"]` / `path = "/a"`）。 */
function mappingPaths(annotText) {
  const body = /\(([\s\S]*)\)/.exec(annotText)
  if (!body) return ['']
  const m = /(?:value|path)\s*=\s*(\[[^\]]*\]|"[^"]*")/.exec(body[1])
  const list = m ? strList(m[1]) : strList(body[1])
  return list.length ? list : ['']
}

function draftFile(file) {
  const src = readFileSync(file, 'utf8')
  const clsIdx = src.search(/^(?:public\s+)?(?:abstract\s+)?(?:final\s+)?class\s+/m)
  if (clsIdx < 0) return []
  const before = src.slice(0, clsIdx)
  const clsAnno = before.slice(before.lastIndexOf('\n\n') + 1)
  if (!/@RestController|@Controller/.test(clsAnno)) return []
  const hiddenCls = /@Hidden\b/.test(clsAnno)
  const baseM = /@RequestMapping\s*\(([\s\S]*?)\)\s*$/m.exec(clsAnno)
  const bases = baseM ? mappingPaths(`@RequestMapping(${baseM[1]})`) : ['']
  const clsPerm = (/@RequiresPermissions\s*\(([^)]*)\)/.exec(clsAnno) || [])[1]
  const body = src.slice(clsIdx)

  // 方法：注解块 + 签名
  const re = /((?:^[ \t]*@[A-Za-z][\w.]*(?:\([^)]*\))?[ \t]*\r?\n)+)[ \t]*(?:public|protected|private)?[ \t]*[\w<>, ?\[\]]+[ \t]+(\w+)[ \t]*\(/gm
  const out = []
  for (const m of body.matchAll(re)) {
    const annos = m[1]
    const name = m[2]
    const mapLine = /@(Get|Post|Put|Patch|Delete|Request)Mapping\s*\(([^)]*)\)/.exec(annos)
    if (!mapLine) continue
    const annName = `${mapLine[1]}Mapping`
    const method = METHODS[annName] || 'get'
    const subs = mappingPaths(`@${annName}(${mapLine[2]})`)
    const hidden = hiddenCls || /@Hidden\b/.test(annos)
    const perm = (/@RequiresPermissions\s*\(([^)]*)\)/.exec(annos) || [])[1] || clsPerm
    for (const base of bases) {
      for (const sub of subs) {
        const path = `${base}${sub}`.replace(/\/+$/, '') || '/'
        // operationId 取路径末段：框架端点的方法名普遍是 execute（见 server-infrastructure-dev），
        // 直接用方法名会产出大量重复 operationId；路径末段与实现方法名在规范里是同名的。
        const operationId = path.split('/').filter(Boolean).pop() || name
        out.push({ path, method, operationId, hidden, perm: perm ? strList(perm)[0] || '' : '' })
      }
    }
  }
  return out
}

function main() {
  const a = args()
  const files = a.roots.flatMap((r) => walkSources(r))
  const eps = []
  for (const f of files) {
    for (const e of draftFile(f)) {
      // 框架内置管理端点（如 /admin/message/dlq/...）不是业务契约范围（由 hexa 侧 framework 契约承载），草稿跳过
      if (!ROUTE_BUSINESS.test(e.path) && !ROUTE_INTERNAL.test(e.path) && !e.path.startsWith('/derive/')) {
        skipped.push(`${e.method.toUpperCase()} ${e.path}`)
        continue
      }
      eps.push(e)
    }
  }
  // 去重（同路径同方法只留一条，记录来源文件便于人工核对）
  const seen = new Set()
  const uniq = eps.filter((e) => {
    const k = `${e.method} ${e.path}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const mod = a.module || 'draft'
  const lines = [
    '# 契约草稿（contract-draft 生成，**未审定**）',
    '# 来源：现有实现扫描；入库前必须经 server-api-contract 审定（补 DTO schema、权限码、错误码）。',
    `# 端点：${uniq.length}；跳过非业务端点 ${skipped.length} 个；生成时间：${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}`,
    'openapi: 3.0.3',
    `x-module: ${mod}`,
    'info:',
    `  title: ${mod} API（draft）`,
    "  version: '0.1.0'",
    'components:',
    '  securitySchemes:',
    '    bearerAuth:',
    '      type: http',
    '      scheme: bearer',
    '      bearerFormat: JWT',
    'paths:',
  ]
  for (const e of uniq.sort((x, y) => (x.path + x.method < y.path + y.method ? -1 : 1))) {
    lines.push(`  ${e.path}:`)
    lines.push(`    ${e.method}:`)
    if (e.hidden) lines.push('      x-hidden: true')
    lines.push(`      operationId: ${e.operationId}`)
    lines.push(`      summary: ${e.perm ? `权限码 ${e.perm}` : '待补说明'}`)
    if (!e.hidden && e.perm) lines.push('      security:', '        - bearerAuth: []')
    lines.push('      responses:', "        '200': { description: ok }")
  }
  const text = `${lines.join('\n')}\n`
  if (a.stdout || !a.outFile) {
    process.stdout.write(text)
  } else {
    writeFileSync(a.outFile, text)
    console.log(`[contract-draft] 已写出 ${relative(process.cwd(), a.outFile)}（${uniq.length} 端点；草稿不得直接入库）`)
  }
}

main()
