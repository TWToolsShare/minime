#!/usr/bin/env node
// 原型闸（02 出口 + CI）。零依赖、跨平台。五条硬性约束逐条判定：
//   1. 静态站零构建即可打开：入口 index.html 存在，全部 pages[].file 可直接打开，
//      无 <script type="module"> 以外不可解析的构建产物引用（不要求打包）。
//   2. 零外部资源：无 http(s):// 资源、无协议相对 //host、无 @import url(http…)。
//   3. 覆盖标注：每页根元素 `data-covers="UC-xxx[,UC-yyy]"`；每个 UC 至少被一页覆盖；
//      --book 指定 01 用例册时，covers 引用的 UC 必须都在册中（覆盖基准）。
//   4. 清单与磁盘一致：prototype.json 的 pages[].file 一一对应，routes[].from/to 均存在，
//      路径不越界（禁绝对路径、`..` 逃逸、符号链接外指）。
//   5. 状态可切换：每页至少声明 default 之外的 2 个状态（loading/empty/error），
//      且有可见可点击控件触发（data-state / data-panel 配对），不只是 CSS class 存在。
//
//   node scripts/check-prototype.mjs <dir>                      # 静态检查
//   node scripts/check-prototype.mjs <dir> --book <use-cases.json>  # 加上用例册覆盖基准
//   node scripts/check-prototype.mjs <dir> --browser            # 行为检查（本地 HTTP + 断外网）
//
// --browser 不做「未执行也判绿」：找不到可用浏览器或无法启动本地服务时退出 2（不可宣称全绿）。
// 退出码：0=全部通过；1=有违规；2=用法/环境不可用。
import { existsSync, readFileSync, realpathSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'

const REQUIRED_STATES = ['loading', 'empty', 'error']
const EXTERNAL_RE = /(?:https?:)?\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' }

const problems = []
const notes = []
const fail = (rule, msg) => problems.push(`[R${rule}] ${msg}`)

function arg(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}
const has = (f) => process.argv.includes(f)

function walk(dir, base = dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, e.name)
    if (e.isDirectory()) walk(abs, base, out)
    else if (e.isFile()) out.push(relative(base, abs).split(sep).join('/'))
  }
  return out
}

/** 路径越界判定：绝对路径、含 `..`、realpath 逃逸站点根。 */
function escapes(siteRoot, rel) {
  if (!rel || rel.startsWith('/') || /^[A-Za-z]:[\\/]/.test(rel)) return true
  const abs = resolve(siteRoot, rel)
  if (!abs.startsWith(siteRoot + sep) && abs !== siteRoot) return true
  if (!existsSync(abs)) return false
  const realRoot = realpathSync(siteRoot)
  return !realpathSync(abs).startsWith(realRoot + sep)
}

// ---------------------------------------------------------------------------
// R1 静态站零构建
// ---------------------------------------------------------------------------
function checkStatic(site) {
  if (!existsSync(join(site, 'index.html'))) fail(1, '缺少入口 index.html（双击即开的要求）')
  for (const rel of walk(site)) {
    if (!rel.endsWith('.html')) continue
    const html = readFileSync(join(site, rel), 'utf8')
    if (/<script[^>]+src=["'][^"']*\.(?:ts|vue|tsx)["']/i.test(html)) {
      fail(1, `${rel}: 引用了需构建的源文件（.ts/.vue），静态站无法直接打开`)
    }
  }
}

// ---------------------------------------------------------------------------
// R2 零外部资源
// ---------------------------------------------------------------------------
function checkExternal(site) {
  for (const rel of walk(site)) {
    if (!/\.(html|css|js|json)$/.test(rel)) continue
    const text = readFileSync(join(site, rel), 'utf8')
    const hits = new Set()
    for (const m of text.matchAll(EXTERNAL_RE)) {
      if (!/^\s*<!--/.test(m[0])) hits.add(m[0])
    }
    for (const h of hits) fail(2, `${rel}: 外部资源 ${h}（须本地化到 assets/）`)
    if (/@import\s+url\(\s*['"]?https?:/i.test(text)) fail(2, `${rel}: CSS @import 远程样式`)
  }
}

// ---------------------------------------------------------------------------
// R3 / R4 清单、覆盖与越界
// ---------------------------------------------------------------------------
function checkManifest(site, book) {
  const mf = join(site, 'prototype.json')
  if (!existsSync(mf)) {
    fail(4, '缺少 prototype.json 清单')
    return
  }
  let m
  try {
    m = JSON.parse(readFileSync(mf, 'utf8'))
  } catch (e) {
    fail(4, `prototype.json 解析失败：${e.message}`)
    return
  }
  const pages = Array.isArray(m.pages) ? m.pages : []
  if (pages.length === 0) fail(4, 'prototype.json 的 pages 为空')
  const ids = new Set()
  const bookUcs = book ? new Set((book.use_cases || []).map((u) => u.id)) : null
  const covered = new Set()
  const declared = new Set()

  for (const p of pages) {
    if (!p || typeof p.id !== 'string' || !p.id) {
      fail(4, `pages[] 缺 id：${JSON.stringify(p)}`)
      continue
    }
    if (ids.has(p.id)) fail(4, `pages id 重复：${p.id}`)
    ids.add(p.id)
    if (typeof p.file !== 'string' || !p.file) {
      fail(4, `页面 ${p.id} 缺 file`)
      continue
    }
    if (escapes(site, p.file)) fail(4, `页面 ${p.id} 的 file 越界或不存在：${p.file}`)
    for (const uc of p.covers || []) {
      covered.add(uc)
      if (bookUcs && !bookUcs.has(uc)) fail(3, `页面 ${p.id} 的 data-covers 引用册外 UC：${uc}`)
    }
    const abs = join(site, p.file)
    if (!existsSync(abs)) continue
    const html = readFileSync(abs, 'utf8')
    const rootAttr = /<body[^>]*data-covers=["']([^"']+)["']/.exec(html)
    if (!rootAttr) fail(3, `${p.file}: 根元素缺少 data-covers 标注`)
    else {
      const list = rootAttr[1].split(',').map((s) => s.trim()).filter(Boolean)
      for (const uc of p.covers || []) if (!list.includes(uc)) fail(3, `${p.file}: data-covers 未包含清单声明的 ${uc}`)
      for (const uc of list) covered.add(uc)
    }
    checkStates(p.file, html, declared)
  }

  for (const uc of bookUcs ? [...bookUcs] : [...covered]) {
    if (!covered.has(uc)) fail(3, `UC ${uc} 未被任何页面覆盖（data-covers）`)
  }

  for (const r of Array.isArray(m.routes) ? m.routes : []) {
    for (const end of ['from', 'to']) {
      if (!ids.has(r?.[end])) fail(4, `routes[] 的 ${end}=${JSON.stringify(r?.[end])} 不存在于 pages`)
    }
  }
  for (const s of REQUIRED_STATES) if (!declared.has(s)) notes.push(`未在任何页面声明状态：${s}`)
}

// R5 状态可切换：默认态之外 ≥2 个声明状态，且每个声明状态有可点击触发控件
function checkStates(file, html, declared) {
  const stateButtons = [...html.matchAll(/data-state=["']([a-z]+)["']/gi)].map((m) => m[1].toLowerCase())
  const panels = new Set([...html.matchAll(/data-panel=["']([a-z]+)["']/gi)].map((m) => m[1].toLowerCase()))
  const states = new Set(stateButtons)
  for (const s of states) declared.add(s)
  const extra = [...states].filter((s) => s !== 'default')
  if (extra.length < 2) {
    fail(5, `${file}: 仅声明 ${extra.length} 个非默认状态（要求 ≥2 个 loading/empty/error）`)
    return
  }
  for (const s of extra) {
    if (!panels.has(s)) fail(5, `${file}: 状态 ${s} 有触发按钮但缺对应 data-panel（不可实际切换）`)
  }
}

// ---------------------------------------------------------------------------
// --browser 行为检查：本地 HTTP + 断外网
// ---------------------------------------------------------------------------
async function browserCheck(site, manifest) {
  // 浏览器不可用 → 退出 2（不得把未执行的浏览器检查记为全绿）
  const probe = await import('node:child_process').then(({ spawnSync }) =>
    spawnSync(process.execPath, ['-e', "try{require.resolve('playwright');console.log('ok')}catch{console.log('no')}"], { encoding: 'utf8' }))
  if (String(probe.stdout || '').trim() !== 'ok') {
    console.error('[prototype] ✗ --browser 需要 playwright（未安装）：浏览器检查未执行，不得宣称全绿（退出 2）。')
    process.exit(2)
  }
  const { chromium } = await import('playwright')

  const port = 5000 + Math.floor(Math.random() * 900)
  const server = await new Promise((res, rej) => {
    const s = createServer((req, resp) => {
      const rel = decodeURIComponent((req.url || '/').split('?')[0])
      const target = rel === '/' ? 'index.html' : rel
      const file = join(site, target)
      if (escapes(site, target) || !existsSync(file) || !statSync(file).isFile()) {
        resp.writeHead(404).end('not found')
        return
      }
      resp.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' })
      resp.end(readFileSync(file))
    })
    s.on('error', rej)
    s.listen(port, '127.0.0.1', () => res(s))
  })
  notes.push(`本地服务：http://127.0.0.1:${port}（行为检查需在断外网环境执行，CI 由 job 层禁网）`)

  const browser = await chromium.launch()
  try {
    const ctx = await browser.newContext()
    // 断外网：拦截一切非本地请求
    await ctx.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith(`http://127.0.0.1:${port}`) || url.startsWith('file://')) return route.continue()
      fail(2, `浏览器阶段尝试访问外部资源：${url}`)
      return route.abort()
    })
    const pg = await ctx.newPage()
    for (const p of manifest.pages || []) {
      const url = `http://127.0.0.1:${port}/${p.file}`
      const resp = await pg.goto(url, { waitUntil: 'domcontentloaded' }).catch(() => null)
      if (!resp || !resp.ok()) {
        fail(1, `浏览器无法打开 ${p.file}（静态站应零构建可开）`)
        continue
      }
      for (const state of REQUIRED_STATES) {
        const btn = pg.locator(`[data-state="${state}"]`).first()
        if ((await btn.count()) === 0) continue
        await btn.click()
        const visible = await pg.locator(`[data-panel="${state}"]:not([hidden])`).count()
        if (visible === 0) fail(5, `${p.file}: 点击状态 ${state} 后对应面板未显示（声明与行为不符）`)
      }
    }
  } finally {
    await browser.close()
    server.close()
  }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
async function main() {
  const site = process.argv[2]
  if (!site || site.startsWith('--')) {
    console.error('用法：check-prototype.mjs <原型站目录> [--book <use-cases.json>] [--browser]')
    process.exit(2)
  }
  const root = resolve(site)
  if (!existsSync(root)) {
    console.error(`[prototype] 目录不存在：${root}`)
    process.exit(2)
  }
  const bookPath = arg('--book')
  const book = bookPath ? JSON.parse(readFileSync(resolve(bookPath), 'utf8')) : null

  checkStatic(root)
  checkExternal(root)
  checkManifest(root, book)

  if (has('--browser')) {
    const mf = join(root, 'prototype.json')
    const manifest = existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')) : { pages: [] }
    await browserCheck(root, manifest)
  }

  for (const n of notes) console.log(`[prototype] · ${n}`)
  for (const p of problems) console.error(`[prototype] ✗ ${p}`)
  console.log(`[prototype] 五条检查完成：违规 ${problems.length} 处。`)
  process.exit(problems.length === 0 ? 0 : 1)
}

main()
