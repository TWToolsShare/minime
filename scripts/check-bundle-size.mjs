#!/usr/bin/env node
/**
 * `check-bundle-size` —— 产物体积与「未使用组件/重依赖不进包」门禁（方案 §3.9）。
 *
 * 判据：
 *   1. 各形态产物（JS / CSS）gzip 体积不超过 `.scaffold/budgets.json` 的基线；
 *      基线首次运行由实测自动写入，之后**只允许下降**（ratchet）。
 *   2. 未启用的 L1/L2 组件不得出现在产物里（读 `.scaffold/used-components.generated.json`）。
 *   3. 重依赖（如 `@vue-office/*`）不得出现在未使用它的产物里；
 *      形态自身的 `package.json` 显式声明即视为「使用」，否则登记在 `budgets.json#heavyDepsAllow`
 *      （人工审阅后才可加）。
 *
 * 规则码：
 *   bs.no-dist          未找到产物目录（先构建）
 *   bs.bad-config       `.scaffold/budgets.json` / `used-components.generated.json` 不可解析
 *   bs.budget-exceeded  超出 gzip 基线
 *   bs.unused-component 未启用组件进包
 *   bs.heavy-dep        重依赖进包
 *
 * 用法（在形态目录内执行，如 frontend/ site/ site-react/ screen/）：
 *   node ../scripts/check-bundle-size.mjs [--dist dist|dist/client] [--json]
 *   node ../scripts/check-bundle-size.mjs --init     # 强制用当前体积重写基线（人工降级用）
 * 退出码：0 通过；1 超限/违规。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const DEFAULT_HEAVY_DEPS = ['@vue-office', 'exceljs', 'pdfjs-dist', 'monaco-editor']
const BUDGET_KEYS = ['jsGzipKb', 'cssGzipKb', 'largestJsGzipKb']

/** 向上找到含 `.scaffold/manifest.json` 的工程根。 */
function findProjectRoot(start) {
  let dir = start
  for (;;) {
    if (existsSync(join(dir, '.scaffold', 'manifest.json'))) return dir
    const parent = dirname(dir)
    if (parent === dir) return start
    dir = parent
  }
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.isFile()) out.push(full)
  }
  return out
}

/**
 * @param {string} formDir 形态目录（其 basename 即形态名，如 `frontend` / `site`）
 * @param {{dist?: string, init?: boolean}} [opts]
 * @returns {{form: string, root: string, distDir: string|null, measured: object|null, baseline: object|null, wroteBaseline: boolean, findings: {code: string, detail: string}[]}}
 */
export function checkBundleSize(formDir = process.cwd(), { dist, init = false } = {}) {
  const dir = resolve(formDir)
  const form = basename(dir)
  const root = findProjectRoot(dir)
  const results = { form, root, distDir: null, measured: null, baseline: null, wroteBaseline: false, findings: [] }
  const add = (code, detail) => results.findings.push({ code, detail })

  const distCandidates = [dist, 'dist/client', 'dist'].filter(Boolean)
  const distDir = distCandidates.map((d) => join(dir, d)).find(existsSync)
  if (!distDir) {
    add('bs.no-dist', `${dir} 下未找到 dist（先构建）`)
    return results
  }
  results.distDir = distDir

  const files = walk(distDir)
  const gz = (buf) => gzipSync(buf, { level: 9 }).length / 1024
  const jsFiles = files.filter((f) => f.endsWith('.js'))
  const cssFiles = files.filter((f) => f.endsWith('.css'))
  const sum = (list) => list.reduce((acc, f) => acc + gz(readFileSync(f)), 0)

  results.measured = {
    jsGzipKb: Number(sum(jsFiles).toFixed(1)),
    cssGzipKb: Number(sum(cssFiles).toFixed(1)),
    largestJsGzipKb: Number((jsFiles.length ? Math.max(...jsFiles.map((f) => gz(readFileSync(f)))) : 0).toFixed(1)),
    fileCount: files.length,
  }
  const measured = results.measured

  const budgetsPath = join(root, '.scaffold', 'budgets.json')
  let budgets = { version: 1, forms: {} }
  if (existsSync(budgetsPath)) {
    try {
      budgets = JSON.parse(readFileSync(budgetsPath, 'utf8'))
    } catch {
      add('bs.bad-config', `${budgetsPath} 解析失败`)
      return results
    }
  }
  if (!budgets.forms || typeof budgets.forms !== 'object') budgets.forms = {}

  if (init || !budgets.forms[form]) {
    budgets.forms[form] = {
      jsGzipKb: measured.jsGzipKb,
      cssGzipKb: measured.cssGzipKb,
      largestJsGzipKb: measured.largestJsGzipKb,
    }
    mkdirSync(dirname(budgetsPath), { recursive: true })
    writeFileSync(budgetsPath, JSON.stringify(budgets, null, 2) + '\n', 'utf8')
    results.wroteBaseline = true
  } else {
    for (const key of BUDGET_KEYS) {
      const baseline = budgets.forms[form][key]
      if (baseline == null) continue
      // 0.05 kB 容差：规避不同 Node/zlib 版本的压缩率抖动
      if (measured[key] > baseline + 0.05) {
        add('bs.budget-exceeded', `${form}.${key}：${measured[key]} kB > 基线 ${baseline} kB`)
      }
    }
  }
  results.baseline = budgets.forms[form]

  // 未启用组件不得进包
  const manifestPath = join(dir, '.scaffold', 'used-components.generated.json')
  const jsText = jsFiles.map((f) => readFileSync(f, 'utf8')).join('\n')
  if (existsSync(manifestPath)) {
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
      const enabled = new Set(manifest.enabledComponents ?? [])
      const disabled = (manifest.libraryComponents ?? []).filter((name) => name && !enabled.has(name))
      for (const name of disabled) {
        // 标识符边界匹配：避免 `WTable` 误命中 `WTableColumn`
        if (new RegExp(`\\b${name}(?![\\w$])`).test(jsText)) {
          add('bs.unused-component', `${name} 未启用却出现在产物中`)
        }
      }
    } catch {
      add('bs.bad-config', `${manifestPath} 不可解析`)
    }
  }

  // 重依赖不得进包（默认清单可用 .scaffold/budgets.json 的 heavyDeps 覆盖）。
  // 判据是「不得出现在**未使用它**的产物里」：形态自身 package.json 显式声明即视为按需引入
  // （如管理端的 `@vue-office/*` 文件预览），要求逐个登记 heavyDepsAllow 只会变成噪音。
  const declared = new Set()
  const pkgPath = join(dir, 'package.json')
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))
      for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) declared.add(name)
    } catch {
      /* package.json 损坏由其它门禁负责，这里不重复报 */
    }
  }
  const isDeclared = (dep) => [...declared].some((name) => name === dep || name.startsWith(`${dep}/`))
  const heavyAllow = new Set(budgets.heavyDepsAllow ?? [])
  for (const dep of budgets.heavyDeps ?? DEFAULT_HEAVY_DEPS) {
    if (heavyAllow.has(dep) || isDeclared(dep)) continue
    if (jsText.includes(dep)) {
      add('bs.heavy-dep', `重依赖 ${dep} 出现在产物中（未在 package.json 声明；确需使用请登记 budgets.json#heavyDepsAllow）`)
    }
  }

  return results
}

function main() {
  const argv = process.argv.slice(2)
  const has = (f) => argv.includes(f)
  const arg = (f) => {
    const i = argv.indexOf(f)
    return i >= 0 && argv[i + 1] ? argv[i + 1] : undefined
  }
  const results = checkBundleSize(process.cwd(), { dist: arg('--dist'), init: has('--init') })

  if (has('--json')) {
    console.log(JSON.stringify({ ok: results.findings.length === 0, ...results }, null, 2))
  } else if (results.findings.length) {
    console.error(`[check-bundle-size] 失败 ${results.findings.length} 项：`)
    for (const f of results.findings) console.error(`  - ${f.code}: ${f.detail}`)
    console.error('  修复建议：优化产物体积，或人工确认后下调 budgets.json 对应阈值（禁止直接调高绕过）')
  } else if (results.wroteBaseline) {
    console.log(`[check-bundle-size] 已写入基线 ${results.form}：${JSON.stringify(results.baseline)}（之后只允许下降）`)
  } else {
    const m = results.measured
    console.log(`[check-bundle-size] ${results.form} ok：js ${m.jsGzipKb} kB / css ${m.cssGzipKb} kB / 最大 chunk ${m.largestJsGzipKb} kB`)
  }
  process.exit(results.findings.length ? 1 : 0)
}

if (process.argv[1] && process.argv[1].endsWith('check-bundle-size.mjs')) main()
