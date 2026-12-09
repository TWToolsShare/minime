#!/usr/bin/env node
// 设计文档内容闸（02 阶段）。零依赖、跨平台。
// 目的：把「文件存在」升级为「按模板产出」——空文档 / 缺章节 / 缺机读产物一律失败。
//
//   node scripts/check-design-doc.mjs <artifact-dir> --kind <kind> [--sections a,b] [--files x.json]
//
// kind → 主文档：prototype-design.md / high-fidelity.md / spec-document.md
// 判据：
//   R1 主文档存在，去空白后 ≥ 400 字符；
//   R2 每个 --sections 关键词都命中一个 `## ` 二级标题；
//   R3 每个 --files 均存在；.json 必须可解析，design-tokens.json 另需 color/font/space/radius/shadow。
// 退出码：0=通过；1=违规；2=用法/环境错误。
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const MAIN_FILE = {
  'prototype-design': 'prototype-design.md',
  'high-fidelity': 'high-fidelity.md',
  'spec-document-refinement': 'spec-document.md',
  // 03 系统设计三件套（agents 仓 dev-design 产物；kind 用契约产物 id）
  'system-design-model': 'model-design.md',
  'system-design-ddd': 'ddd-design.md',
  'system-design-api': 'api-contract.md',
  // 06 交付清单（release-deploy 产物）
  'delivery-checklist': 'delivery-checklist.md',
}
const TOKEN_GROUPS = ['color', 'font', 'space', 'radius', 'shadow']
const MIN_CHARS = 400

const problems = []
const fail = (msg) => problems.push(msg)

function arg(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const dir = process.argv[2]
if (!dir || dir.startsWith('--')) {
  console.error('用法：check-design-doc.mjs <artifact-dir> --kind <kind> [--sections a,b] [--files x.json]')
  process.exit(2)
}
const kind = arg('--kind')
if (!MAIN_FILE[kind]) {
  console.error(`[design-doc] 未知 kind：${kind || '(空)'}（可选：${Object.keys(MAIN_FILE).join(', ')}）`)
  process.exit(2)
}
if (!existsSync(dir) || !statSync(dir).isDirectory()) {
  console.error(`[design-doc] 目录不存在：${dir}`)
  process.exit(2)
}

// R1 主文档体量
const mainPath = join(dir, MAIN_FILE[kind])
if (!existsSync(mainPath)) {
  fail(`缺少主文档 ${MAIN_FILE[kind]}`)
} else {
  const text = readFileSync(mainPath, 'utf8')
  const meaningful = text.replace(/\s+/g, '')
  if (meaningful.length < MIN_CHARS) {
    fail(`${MAIN_FILE[kind]} 内容过少（去空白 ${meaningful.length} 字符，要求 ≥ ${MIN_CHARS}）`)
  }

  // R2 必需章节
  const headings = [...text.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1])
  const sections = (arg('--sections') || '').split(',').map((s) => s.trim()).filter(Boolean)
  for (const section of sections) {
    if (!headings.some((h) => h.includes(section))) {
      fail(`缺少章节「${section}」（现有二级标题：${headings.join(' / ') || '无'}）`)
    }
  }
}

// R3 必需文件
const files = (arg('--files') || '').split(',').map((s) => s.trim()).filter(Boolean)
for (const name of files) {
  const file = join(dir, name)
  if (!existsSync(file)) {
    fail(`缺少必需文件 ${name}`)
    continue
  }
  if (!name.endsWith('.json')) continue
  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    fail(`${name} 不是合法 JSON：${e.message}`)
    continue
  }
  if (name === 'design-tokens.json') {
    const missing = TOKEN_GROUPS.filter((group) => parsed?.[group] == null)
    if (missing.length) fail(`design-tokens.json 缺令牌分组：${missing.join(', ')}`)
  }
}

for (const p of problems) console.error(`[design-doc] ✗ ${p}`)
console.log(`[design-doc] 检查完成（${kind}）：违规 ${problems.length} 处。`)
process.exit(problems.length === 0 ? 0 : 1)
