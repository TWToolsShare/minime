#!/usr/bin/env node
// 容器 nginx 配置结构门禁（零依赖、跨平台）。
//
// 目的：管理端 / 站点 / 大屏的容器 nginx 一旦被片段（只含 CSP、gzip）覆盖，容器能构建成功却没有
// `listen`，发布后才暴露为 unhealthy。本脚本在 CI 里做静态校验，把问题挡在合并前。
//
// 用法：node scripts/check-nginx-structure.mjs [projectRoot]
// 退出码：0=通过（或无容器配置）；1=结构不完整；2=用法/IO 错误
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), '..'))

const REQUIRED = [
  ['server 块', /server\s*\{/],
  ['listen 指令', /listen\s+\d+/],
  ['location 块', /location\s+\//],
]

const problems = []
let checked = 0
for (const end of ['frontend', 'site', 'screen']) {
  const file = join(root, 'deploy', 'docker', end, 'nginx.conf')
  if (!existsSync(file)) continue
  checked += 1
  const text = readFileSync(file, 'utf8')
  if (text.includes('{{')) problems.push(`deploy/docker/${end}/nginx.conf 残留未渲染占位符`)
  for (const [label, re] of REQUIRED) {
    if (!re.test(text)) {
      problems.push(`deploy/docker/${end}/nginx.conf 缺 ${label}（必须保留完整配置，不能用片段替换）`)
    }
  }
}

for (const problem of problems) console.error(`[nginx-structure] ✗ ${problem}`)
if (problems.length) {
  console.error(`[nginx-structure] 失败 ${problems.length} 处：管理端 nginx 不完整会导致容器无监听端口，发布 unhealthy`)
  process.exit(1)
}
console.log(`[nginx-structure] OK（检查 ${checked} 份容器配置${checked ? '' : '，本次工程无容器配置'}）`)
