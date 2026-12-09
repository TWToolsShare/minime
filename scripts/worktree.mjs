#!/usr/bin/env node
// Weave Spark 并行开发工作树工具（git worktree 薄封装）。
//
// 设计约束：
// - 零依赖、仅 Node 标准库；跨平台（路径一律 path.join/resolve，git 调用不经 shell）。
// - 唯一实现：随脚手架模板分发到生成工程的 scripts/worktree.mjs；本工作区只放薄封装。
// - 工作树根固定在工作区内 .weave/worktrees/（运行时沙箱只放行工作区路径）。
// - 清理默认要求「干净 + 已合入」；--discard 必须同时 --yes（人工显式确认）。
//
// 用法：
//   node scripts/worktree.mjs create  --name <name> [--repo <dir>] [--base <ref>] [--no-setup] [--json]
//   node scripts/worktree.mjs list    [--repo <dir>] [--json]
//   node scripts/worktree.mjs inspect --name <name> [--repo <dir>] [--allow <prefix> ...] [--json]
//   node scripts/worktree.mjs remove  --name <name> [--repo <dir>] [--discard --yes] [--json]
//   node scripts/worktree.mjs doctor  [--json]
//   node scripts/worktree.mjs mcp
import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const DEFAULT_WORKTREE = {
  // TODO 进入 executing 时的建树策略：auto = 自动绑定；prompt = 先问；off = 只提示。
  onTodoStart: 'auto',
  nameFrom: 'unit-id',
  // 绑定工作树后，主工作区仍允许写的治理文件（计划 / TODO / 工作树状态）。
  allowMainWrite: ['runtime/plans/', '.weave/state/'],
}

const DEFAULT_FINISH = {
  // 脚本无法替人做决定：propose / approve / auto 在这里都只出报告，合并需显式 --merge --yes。
  mergePolicy: 'propose',
  targetBranch: null,
  strategy: 'ff-only',
  // 主干白名单：合并目标解析与 prune 合入基线都以此为准（按顺序探测）。
  trunkBranches: ['main', 'master', 'develop'],
  verify: [],
  scopeAllow: [],
  // auto = 有发布配置等发布后清理，否则合并提交后立即清理。
  cleanup: 'auto',
  // 跨机器归属：owner 非空时分支名为 <branchPrefix>/<owner>/<name>（默认关闭）。
  owner: null,
  // 远端名；null 表示自动（取 remoteBranchRefs 全部远端 / push 提示取第一个 remote）。
  remote: null,
  // finish 同步方式：merge 保持现状；rebase 仅限未推送分支（线性历史）。
  sync: 'merge',
  autoResolve: {
    // 生成物 / 锁文件：命中后取目标分支版本并重跑命令（不猜语义）。
    generated: [],
    // 受保护文件：永远不自动选边。
    protected: ['AGENTS.md', '.weave/worktrees.json', 'contracts/', 'migrations/'],
  },
}

const DEFAULT_RELEASE = {
  command: null,
  detect: ['scripts.release', 'scripts.publish', 'gradle:publish'],
}

const DEFAULT_CONFIG = {
  root: '.weave/worktrees',
  repos: [],
  branchPrefix: 'wt',
  setup: [],
  copy: [],
  // 会话运行期产物：create 时幂等写入 <repo>/.git/info/exclude（git common dir，覆盖该仓所有工作树），
  // 否则团队状态 / 工作区状态会让工作树恒判脏，remove 的「干净」前置永远失败。
  runtimeIgnores: ['.agent-teams/', '.weave/state/', '.weave/worktrees/', '.mnemosyne/', 'runtime/tmp/'],
  worktree: DEFAULT_WORKTREE,
  finish: DEFAULT_FINISH,
  release: DEFAULT_RELEASE,
  targets: {},
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/
const OWNER_RE = /^[a-z0-9][a-z0-9-]{0,19}$/
const REMOTE_RE = /^[A-Za-z0-9._-]+$/
const STATE_FILE = '.weave/state/worktrees.json'
const CONFIG_FILE = '.weave/worktrees.json'
const SERVER_NAME = 'weave-worktree'
const SERVER_VERSION = '0.1.0'

export class WorktreeError extends Error {
  constructor(code, message, next) {
    super(message)
    this.name = 'WorktreeError'
    this.code = code
    this.next = next
  }
}

function fail(code, message, next) {
  throw new WorktreeError(code, message, next)
}

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function git(args, cwd, options = {}) {
  const result = spawnSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: options.env ? { ...process.env, ...options.env } : process.env,
  })
  return {
    status: typeof result.status === 'number' ? result.status : 1,
    stdout: (result.stdout || '').trim(),
    stderr: (result.stderr || '').trim(),
  }
}

function gitOk(args, cwd, code, next) {
  const result = git(args, cwd)
  if (result.status !== 0) {
    fail(code, `git ${args.join(' ')} 失败：${result.stderr || '未知错误'}`, next)
  }
  return result.stdout
}

function canonicalDir(dir) {
  const full = resolve(dir)
  try {
    return realpathSync(full)
  } catch {
    return full
  }
}

function isInside(root, target) {
  const rel = relative(canonicalDir(root), canonicalDir(target))
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function isEnterableDirectory(path) {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// 配置与仓库解析
// ---------------------------------------------------------------------------

/** 从起始目录向上找含 .weave/worktrees.json 的工作区根；找不到则回退到 Git 根或起始目录。 */
export function findWorkspace(start = process.cwd()) {
  let dir = resolve(start)
  for (;;) {
    if (existsSync(join(dir, CONFIG_FILE))) return canonicalDir(dir)
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  const root = git(['rev-parse', '--show-toplevel'], start)
  if (root.status === 0 && root.stdout) return canonicalDir(root.stdout)
  return canonicalDir(start)
}

/** 配置归一化：新字段全部可选，缺省等价于旧行为。 */
export function normalizeConfig(parsed, file) {
  const raw = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  const rawFinish = raw.finish && typeof raw.finish === 'object' ? raw.finish : {}
  const rawAutoResolve = rawFinish.autoResolve && typeof rawFinish.autoResolve === 'object' ? rawFinish.autoResolve : {}
  const config = {
    ...DEFAULT_CONFIG,
    ...raw,
    worktree: { ...DEFAULT_WORKTREE, ...(raw.worktree && typeof raw.worktree === 'object' ? raw.worktree : {}) },
    finish: {
      ...DEFAULT_FINISH,
      ...rawFinish,
      autoResolve: { ...DEFAULT_FINISH.autoResolve, ...rawAutoResolve },
    },
    release: { ...DEFAULT_RELEASE, ...(raw.release && typeof raw.release === 'object' ? raw.release : {}) },
    targets: raw.targets && typeof raw.targets === 'object' && !Array.isArray(raw.targets) ? raw.targets : {},
  }
  const at = file ? `检查 ${file}` : '检查 .weave/worktrees.json'
  if (typeof config.root !== 'string' || config.root.length === 0) {
    fail('invalid_config', '配置 root 必须是非空字符串', `${at} 的 root 字段`)
  }
  if (!isStringArray(config.repos)) fail('invalid_config', '配置 repos 必须是字符串数组', `${at} 的 repos 字段`)
  if (typeof config.branchPrefix !== 'string' || !NAME_RE.test(config.branchPrefix)) {
    fail('invalid_config', '配置 branchPrefix 必须是合法分支前缀（小写字母/数字/连字符）', `${at} 的 branchPrefix 字段`)
  }
  if (!isStringArray(config.setup)) fail('invalid_config', '配置 setup 必须是字符串数组', `${at} 的 setup 字段`)
  if (!Array.isArray(config.copy)) fail('invalid_config', '配置 copy 必须是数组', `${at} 的 copy 字段`)
  if (!isStringArray(config.runtimeIgnores)) fail('invalid_config', '配置 runtimeIgnores 必须是字符串数组', `${at} 的 runtimeIgnores 字段`)
  if (!['auto', 'prompt', 'off'].includes(config.worktree.onTodoStart)) {
    fail('invalid_config', 'worktree.onTodoStart 只能是 auto / prompt / off', `${at} 的 worktree.onTodoStart`)
  }
  if (!isStringArray(config.worktree.allowMainWrite)) {
    fail('invalid_config', 'worktree.allowMainWrite 必须是字符串数组', `${at} 的 worktree.allowMainWrite`)
  }
  if (!['propose', 'approve', 'auto', 'off'].includes(config.finish.mergePolicy)) {
    fail('invalid_config', 'finish.mergePolicy 只能是 propose / approve / auto / off', `${at} 的 finish.mergePolicy`)
  }
  if (!['ff-only', 'no-ff'].includes(config.finish.strategy)) {
    fail('invalid_config', 'finish.strategy 只能是 ff-only / no-ff', `${at} 的 finish.strategy 字段`)
  }
  if (!isStringArray(config.finish.trunkBranches) || config.finish.trunkBranches.length === 0) {
    fail('invalid_config', 'finish.trunkBranches 必须是非空字符串数组', `${at} 的 finish.trunkBranches 字段`)
  }
  if (!isStringArray(config.finish.verify)) fail('invalid_config', 'finish.verify 必须是字符串数组', `${at} 的 finish.verify`)
  if (!isStringArray(config.finish.scopeAllow)) fail('invalid_config', 'finish.scopeAllow 必须是字符串数组', `${at} 的 finish.scopeAllow`)
  if (!['auto', 'on-release', 'on-commit', 'manual'].includes(config.finish.cleanup)) {
    fail('invalid_config', 'finish.cleanup 只能是 auto / on-release / on-commit / manual', `${at} 的 finish.cleanup`)
  }
  if (!Array.isArray(config.finish.autoResolve.generated)) {
    fail('invalid_config', 'finish.autoResolve.generated 必须是数组', `${at} 的 finish.autoResolve.generated`)
  }
  for (const rule of config.finish.autoResolve.generated) {
    if (!rule || !isStringArray(rule.paths) || !isStringArray(rule.command)) {
      fail('invalid_config', 'finish.autoResolve.generated 每项必须是 { paths: string[], command: string[] }', `${at} 的 finish.autoResolve.generated`)
    }
  }
  if (!isStringArray(config.finish.autoResolve.protected)) {
    fail('invalid_config', 'finish.autoResolve.protected 必须是字符串数组', `${at} 的 finish.autoResolve.protected`)
  }
  if (config.release.command !== null && !isStringArray(config.release.command)) {
    fail('invalid_config', 'release.command 必须是字符串数组或 null', `${at} 的 release.command`)
  }
  if (!isStringArray(config.release.detect)) fail('invalid_config', 'release.detect 必须是字符串数组', `${at} 的 release.detect`)
  validateFinishSettings(config.finish, at)
  return { ...config, file }
}

/** finish 配置校验：normalizeConfig 与 targets.<repo> 覆盖路径共用，避免覆盖绕过。 */
function validateFinishSettings(finish, at) {
  if (finish.owner !== null && finish.owner !== undefined) {
    if (typeof finish.owner !== 'string' || !OWNER_RE.test(finish.owner)) {
      fail('invalid_config', 'finish.owner 只能是小写字母/数字/连字符，且以字母或数字开头（≤20 字符）', `${at} 的 finish.owner`)
    }
  }
  if (finish.remote !== null && finish.remote !== undefined) {
    if (typeof finish.remote !== 'string' || !REMOTE_RE.test(finish.remote)) {
      fail('invalid_config', 'finish.remote 只能是远端名（字母/数字/点/下划线/连字符）', `${at} 的 finish.remote`)
    }
  }
  if (!['merge', 'rebase'].includes(finish.sync)) {
    fail('invalid_config', 'finish.sync 只能是 merge / rebase', `${at} 的 finish.sync`)
  }
  if (finish.sync === 'rebase' && finish.strategy === 'no-ff') {
    fail('invalid_config', 'finish.sync=rebase 不能与 finish.strategy=no-ff 组合（rebase 的线性保证不成立）', `${at} 的 finish.sync`)
  }
}

/** 分支名统一入口：owner 为空 → <prefix>/<name>；否则 <prefix>/<owner>/<name>。 */
function branchName(branchPrefix, owner, name) {
  return owner ? `${branchPrefix}/${owner}/${name}` : `${branchPrefix}/${name}`
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.length > 0)
}

export function loadConfig(workspace) {
  const file = join(workspace, CONFIG_FILE)
  let parsed = {}
  if (existsSync(file)) {
    try {
      parsed = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
      fail('invalid_config', `${file} 不是合法 JSON：${error.message}`, '修正该文件后重试')
    }
  }
  return normalizeConfig(parsed, file)
}

function repoRootOf(dir) {
  const result = git(['rev-parse', '--show-toplevel'], dir)
  if (result.status !== 0 || !result.stdout) {
    fail('not_git', `${dir} 不是 Git 仓库`, '先用 git init 初始化，或改用 --repo 指定已存在的仓库')
  }
  try {
    return realpathSync(result.stdout)
  } catch {
    return result.stdout
  }
}

function hasCommit(repoRoot) {
  return git(['rev-parse', '--verify', 'HEAD'], repoRoot).status === 0
}

/**
 * 幂等追加运行期产物到 `<repo>/.git/info/exclude`（git common dir，共享该仓所有工作树；不入库）。
 * 返回本次新增条目。
 */
function ensureRuntimeIgnores(repoRoot, entries) {
  if (!Array.isArray(entries) || entries.length === 0) return []
  const common = git(['rev-parse', '--git-common-dir'], repoRoot)
  if (common.status !== 0 || !common.stdout) return []
  const value = common.stdout.trim()
  const gitDir = isAbsolute(value) ? value : resolve(repoRoot, value)
  const file = join(gitDir, 'info', 'exclude')
  mkdirSync(dirname(file), { recursive: true })
  const current = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const existing = new Set(current.split('\n').map((line) => line.trim()))
  const missing = entries.filter((entry) => !existing.has(entry))
  if (missing.length === 0) return []
  const header = '# weave-worktree: 会话运行期产物（不入库；git common dir 共享到该仓所有工作树）'
  const prefix = current.length === 0 || current.endsWith('\n') ? '' : '\n'
  appendFileSync(file, `${prefix}${existing.has(header) ? '' : `${header}\n`}${missing.map((entry) => `${entry}\n`).join('')}`)
  return missing
}

function candidateRepos(workspace, config) {
  if (config.repos.length > 0) {
    return config.repos
      .map((name) => resolve(workspace, name))
      .filter((dir) => isEnterableDirectory(dir) && git(['rev-parse', '--show-toplevel'], dir).status === 0)
  }
  if (git(['rev-parse', '--show-toplevel'], workspace).status === 0) return [workspace]
  const out = []
  for (const entry of readdirSync(workspace, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === '.git') continue
    const dir = join(workspace, entry.name)
    if (existsSync(join(dir, '.git')) && git(['rev-parse', '--show-toplevel'], dir).status === 0) out.push(dir)
  }
  return out
}

function resolveRepo(workspace, config, repoArg) {
  if (repoArg !== undefined && repoArg !== true && String(repoArg).length > 0) {
    const dir = canonicalDir(isAbsolute(String(repoArg)) ? String(repoArg) : join(workspace, String(repoArg)))
    if (!isEnterableDirectory(dir)) fail('repo_missing', `仓库目录不存在：${dir}`, '检查 --repo 参数')
    const root = repoRootOf(dir)
    if (root !== canonicalDir(dir)) {
      fail('not_git', `${dir} 不是独立 Git 仓根（最近的仓根是 ${root}）`, '传入仓库根目录，例如 --repo weave-packages')
    }
    if (!isInside(workspace, root)) {
      fail('repo_outside_workspace', `仓库不在工作区内：${root}`, `工作树只能建在工作区内的 ${CONFIG_FILE}`)
    }
    return { name: basename(root), root }
  }
  const candidates = candidateRepos(workspace, config)
  if (candidates.length === 0) {
    fail('no_repo', '工作区内没有可用的 Git 仓库', '确认仓库已初始化，或在配置 repos 中列出目标仓')
  }
  if (candidates.length > 1) {
    const names = candidates.map((dir) => basename(dir)).join(', ')
    fail('repo_ambiguous', `检测到多个 Git 仓库：${names}`, '使用 --repo <目录> 指定目标仓')
  }
  const root = repoRootOf(candidates[0])
  return { name: basename(root), root }
}

function worktreePath(workspace, config, repoName, name) {
  return join(resolve(workspace, config.root), repoName, name)
}

// ---------------------------------------------------------------------------
// 远端跟踪分支（只读；不 fetch / 不 push）
// ---------------------------------------------------------------------------

function listRemotes(repoRoot) {
  const out = git(['remote'], repoRoot)
  return out.status === 0 ? out.stdout.split(/\r?\n/).filter(Boolean) : []
}

function listRemoteRefs(repoRoot) {
  const out = git(['for-each-ref', '--format=%(refname:short)', 'refs/remotes'], repoRoot)
  return out.status === 0
    ? out.stdout.split(/\r?\n/).filter((ref) => ref.length > 0 && !ref.endsWith('/HEAD'))
    : []
}

/**
 * 找出与该分支同名的远端跟踪 ref（`<remote>/<branch>`）。
 * remoteCfg 非空时只取该远端，并校验其确实存在于 git remote 中。
 */
function remoteBranchRefs(repoRoot, branch, remoteCfg) {
  const refs = listRemoteRefs(repoRoot).filter((ref) => ref.endsWith(`/${branch}`))
  if (!remoteCfg) return refs
  const remotes = listRemotes(repoRoot)
  if (!remotes.includes(remoteCfg)) {
    fail('invalid_config', `finish.remote 指向的远端不存在：${remoteCfg}`, `现有远端：${remotes.join(', ') || '无'}`)
  }
  return refs.filter((ref) => ref.startsWith(`${remoteCfg}/`))
}

// ---------------------------------------------------------------------------
// 状态文件（仅记录 base/创建时间，权威源仍是 git worktree list）
// ---------------------------------------------------------------------------

function stateFilePath(workspace) {
  return join(workspace, STATE_FILE)
}

function stateLockPath(workspace) {
  return `${stateFilePath(workspace)}.lock`
}

/** 严格读：文件不存在 → 空 state；JSON 损坏 → state_corrupt（绝不静默清空）。 */
function readState(workspace) {
  const file = stateFilePath(workspace)
  if (!existsSync(file)) return { sessions: {}, entries: {} }
  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    fail('state_corrupt', `状态文件损坏：${file}（${error.message}）`, '备份并修复或移走 .weave/state/worktrees.json 后重试')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail('state_corrupt', `状态文件格式非法：${file}`, '备份并修复或移走 .weave/state/worktrees.json 后重试')
  }
  return {
    sessions: parsed.sessions && typeof parsed.sessions === 'object' && !Array.isArray(parsed.sessions) ? parsed.sessions : {},
    entries: parsed.entries && typeof parsed.entries === 'object' && !Array.isArray(parsed.entries) ? parsed.entries : {},
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/** 排他锁：openSync('wx')；EEXIST 时 mtime 超 10s 视为 stale 接管，否则 20ms 重试，累计 2s 报 state_locked。 */
function acquireStateLock(workspace) {
  const lock = stateLockPath(workspace)
  mkdirSync(dirname(lock), { recursive: true })
  const token = JSON.stringify({ pid: process.pid, at: Date.now() })
  const deadline = Date.now() + 2000
  for (;;) {
    try {
      const fd = openSync(lock, 'wx')
      try {
        writeFileSync(fd, token)
      } finally {
        closeSync(fd)
      }
      return { lock, token }
    } catch (error) {
      if (error.code !== 'EEXIST') {
        fail('state_write_failed', `无法创建状态锁：${lock}（${error.code || error.message}）`, '检查目录权限后重试')
      }
      let stale = true
      try {
        stale = Date.now() - statSync(lock).mtimeMs > 10000
      } catch {
        stale = true
      }
      if (stale) {
        try {
          unlinkSync(lock)
        } catch {
          // 锁已被其他进程释放
        }
      }
      if (Date.now() >= deadline) {
        fail('state_locked', `状态文件被锁定超过 2 秒：${lock}`, '确认是否有其他进程异常退出；必要时删除该 .lock 文件后重试')
      }
      sleepSync(20)
    }
  }
}

/** 同目录 tmp + renameSync 原子替换；EPERM/EBUSY/EEXIST 重试 ≤5 次。 */
function writeStateAtomic(workspace, state) {
  const file = stateFilePath(workspace)
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(tmp, file)
      return
    } catch (error) {
      const retryable = ['EPERM', 'EBUSY', 'EEXIST'].includes(error.code)
      if (!retryable || attempt >= 5) {
        try {
          unlinkSync(tmp)
        } catch {
          // tmp 可能已被移动
        }
        fail('state_write_failed', `写入状态文件失败：${file}（${error.code || error.message}）`, '检查文件占用与目录权限后重试')
      }
      sleepSync(20)
    }
  }
}

/** 释放锁：仅当内容仍是本次写入的 token 时才删除，避免误删他人接管的锁。 */
function releaseStateLock({ lock, token }) {
  try {
    if (readFileSync(lock, 'utf8') === token) unlinkSync(lock)
  } catch {
    // 锁已被接管或删除
  }
}

/** 锁内完成「一次读 + 一次写」；mutate 只基于传入 state。 */
function mutateState(workspace, mutate) {
  const held = acquireStateLock(workspace)
  try {
    const state = readState(workspace)
    const next = mutate(state) || state
    writeStateAtomic(workspace, next)
    return next
  } finally {
    releaseStateLock(held)
  }
}

// ---------------------------------------------------------------------------
// git worktree list 解析
// ---------------------------------------------------------------------------

function parsePorcelain(text) {
  const blocks = text.split(/\r?\n\r?\n/).filter((block) => block.trim().length > 0)
  return blocks.map((block) => {
    const record = {}
    for (const line of block.split(/\r?\n/)) {
      const index = line.indexOf(' ')
      const key = index < 0 ? line : line.slice(0, index)
      const value = index < 0 ? true : line.slice(index + 1)
      record[key] = value
    }
    return record
  })
}

function listRepo(workspace, config, repo, state) {
  const text = gitOk(
    ['worktree', 'list', '--porcelain'],
    repo.root,
    'git_failed',
    '确认该目录是 Git 仓库且 git 可用',
  )
  const rows = []
  for (const record of parsePorcelain(text)) {
    const path = resolve(String(record.worktree || ''))
    if (!path || path === repo.root) continue
    const branch = typeof record.branch === 'string' ? record.branch.replace(/^refs\/heads\//, '') : null
    const entry = state.entries[path] || {}
    const base = typeof entry.base === 'string' ? entry.base : null
    let dirty = 0
    let ahead = null
    let behind = null
    let merged = false
    if (branch) merged = git(['merge-base', '--is-ancestor', branch, 'HEAD'], repo.root).status === 0
    if (existsSync(path)) {
      const status = git(['status', '--porcelain'], path)
      dirty = status.status === 0 ? status.stdout.split(/\r?\n/).filter(Boolean).length : -1
      if (base) {
        const counts = git(['rev-list', '--left-right', '--count', `${base}...HEAD`], path)
        if (counts.status === 0) {
          const [left, right] = counts.stdout.split(/\s+/).map((value) => Number(value))
          behind = Number.isFinite(left) ? left : null
          ahead = Number.isFinite(right) ? right : null
        }
      }
    }
    rows.push({
      repo: repo.name,
      repoRoot: repo.root,
      path,
      name: basename(path),
      branch,
      base,
      head: typeof record.HEAD === 'string' ? record.HEAD : null,
      dirty,
      ahead,
      behind,
      merged,
      locked: Boolean(record.locked),
      prunable: Boolean(record.prunable),
      createdAt: typeof entry.createdAt === 'string' ? entry.createdAt : null,
    })
  }
  return rows
}

function resolveAllRepos(workspace, config, repoArg) {
  if (repoArg !== undefined && repoArg !== true) return [resolveRepo(workspace, config, repoArg)]
  const candidates = candidateRepos(workspace, config)
  if (candidates.length === 0) fail('no_repo', '工作区内没有可用的 Git 仓库', '确认仓库已初始化')
  return candidates.map((dir) => {
    const root = repoRootOf(dir)
    return { name: basename(root), root }
  })
}

function findWorktree(workspace, config, repoArg, name) {
  if (typeof name !== 'string' || name.length === 0) {
    fail('missing_name', '缺少 --name 参数', '用法：--name <任务名>（小写字母/数字/连字符）')
  }
  const repo = resolveRepo(workspace, config, repoArg)
  const state = readState(workspace)
  const rows = listRepo(workspace, config, repo, state)
  const branch = branchName(config.branchPrefix, finishSettings(config, repo.name).owner, name)
  const row = rows.find((item) => item.name === name || item.branch === branch)
  if (!row) {
    const available = rows.map((item) => item.name).join(', ') || '无'
    fail('worktree_missing', `未找到工作树「${name}」（仓库 ${repo.name}）`, `现有工作树：${available}；可先运行 list`)
  }
  return { repo, row, state }
}

// ---------------------------------------------------------------------------
// 核心操作
// ---------------------------------------------------------------------------

export function createWorktree({ workspace = process.cwd(), repo, name, base = 'HEAD', setup = true } = {}) {
  const root = canonicalDir(workspace)
  const config = loadConfig(root)
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    fail('invalid_name', `非法工作树名：${String(name)}`, '仅允许小写字母/数字/连字符，且以字母或数字开头（≤40 字符）')
  }
  const target = resolveRepo(root, config, repo)
  if (!hasCommit(target.root)) {
    fail('no_commit', `仓库 ${target.name} 还没有任何提交`, '先在该仓库创建一次提交，再建工作树')
  }
  const settings = finishSettings(config, target.name)
  const branch = branchName(config.branchPrefix, settings.owner, name)
  const path = worktreePath(root, config, target.name, name)
  if (existsSync(path)) {
    fail('path_exists', `工作树目录已存在：${path}`, '换一个 --name，或先运行 list 确认')
  }
  if (git(['rev-parse', '--verify', `refs/heads/${branch}`], target.root).status === 0) {
    fail('branch_exists', `分支已存在：${branch}`, '换一个 --name，或先清理旧分支')
  }
  const remoteRefs = remoteBranchRefs(target.root, branch, settings.remote)
  if (remoteRefs.length > 0) {
    fail('branch_exists', `远端已存在：${remoteRefs.join(', ')}`, '先 git fetch --prune 核对，或换名；确认远端已删可清理 stale ref')
  }
  const baseSha = gitOk(['rev-parse', '--verify', base], target.root, 'bad_base', '确认 --base 指向有效提交或分支')
  gitOk(
    ['worktree', 'add', '-b', branch, path, baseSha],
    target.root,
    'git_failed',
    '检查磁盘权限与分支/路径冲突后重试',
  )

  const copied = []
  const warnings = []
  const ignored = ensureRuntimeIgnores(target.root, config.runtimeIgnores)
  for (const item of config.copy) {
    if (!item || typeof item.from !== 'string' || typeof item.to !== 'string') {
      warnings.push('copy 配置项格式不合法，已跳过')
      continue
    }
    const from = resolve(target.root, item.from)
    const to = resolve(path, item.to)
    if (!isInside(path, to)) {
      warnings.push(`copy 目标越出工作树，已跳过：${item.to}`)
      continue
    }
    if (!existsSync(from)) {
      warnings.push(`copy 源不存在，已跳过：${item.from}`)
      continue
    }
    if (existsSync(to)) continue
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
    copied.push(item.to)
  }

  if (setup && config.setup.length > 0) {
    for (const command of config.setup) {
      const result = spawnSync(command, {
        cwd: path,
        shell: true,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      if (result.status !== 0) {
        fail(
          'setup_failed',
          `初始化命令失败：${command}\n${(result.stderr || result.stdout || '').trim()}`,
          `工作树已保留在 ${path}；修复后在工作树内手动执行该命令，或删除后重跑 create`,
        )
      }
    }
  }

  mutateState(root, (state) => {
    state.entries[path] = {
      repo: target.name,
      branch,
      base: baseSha,
      createdAt: new Date().toISOString(),
    }
  })

  return {
    repo: target.name,
    repoRoot: target.root,
    branch,
    path,
    base: baseSha,
    copied,
    ignored,
    warnings,
  }
}

export function listWorktrees({ workspace = process.cwd(), repo } = {}) {
  const root = canonicalDir(workspace)
  const config = loadConfig(root)
  const state = readState(root)
  let repos
  try {
    repos = resolveAllRepos(root, config, repo)
  } catch (error) {
    if (error instanceof WorktreeError && error.code === 'no_repo') {
      return { workspace: root, root: resolve(root, config.root), count: 0, worktrees: [], warning: error.message }
    }
    throw error
  }
  const rows = repos.flatMap((item) => listRepo(root, config, item, state))
  return { workspace: root, root: resolve(root, config.root), count: rows.length, worktrees: rows }
}

export function inspectWorktree({ workspace = process.cwd(), repo, name, allow = [], checkMerge = false } = {}) {
  const root = canonicalDir(workspace)
  const config = loadConfig(root)
  const { repo: target, row } = findWorktree(root, config, repo, name)
  if (!existsSync(row.path)) {
    fail('worktree_missing', `工作树目录不存在：${row.path}`, '运行 doctor 清理失效记录')
  }
  const base = row.base || gitOk(['rev-parse', 'HEAD'], target.root, 'bad_base', '确认主工作区有有效提交')
  const allowList = (Array.isArray(allow) ? allow : [allow]).filter((item) => typeof item === 'string' && item.length > 0)

  const changed = []
  const diff = git(['diff', '--name-status', `${base}...HEAD`], row.path)
  if (diff.status === 0) {
    for (const line of diff.stdout.split(/\r?\n/).filter(Boolean)) {
      const parts = line.split(/\t+/)
      const status = parts[0]
      const file = parts[parts.length - 1]
      if (file) changed.push({ status, path: file })
    }
  }

  const dirtyFiles = []
  const status = git(['status', '--porcelain'], row.path)
  if (status.status === 0) {
    for (const line of status.stdout.split(/\r?\n/).filter(Boolean)) {
      const code = line.slice(0, 2).trim()
      let file = line.slice(3)
      if (file.includes(' -> ')) file = file.split(' -> ').pop()
      if (file) dirtyFiles.push({ status: code, path: file })
    }
  }

  const outOfScope = [...new Set([...changed, ...dirtyFiles].map((item) => item.path))]
    .filter((file) => !isAllowed(file, allowList))
    .sort()

  const commitsText = git(['log', '--oneline', `${base}..HEAD`], row.path)
  const commits = commitsText.status === 0 ? commitsText.stdout.split(/\r?\n/).filter(Boolean) : []
  const statText = git(['diff', '--stat', `${base}...HEAD`], row.path)
  const diffStat = statText.status === 0 ? statText.stdout.split(/\r?\n/).filter(Boolean).pop() || '' : ''

  // 合并预演：--name-only 首行是结果树 OID，随后是冲突文件清单（到空行为止）。
  const conflicts = []
  if (checkMerge === true && row.branch) {
    const preview = git(['merge-tree', '--write-tree', '--name-only', 'HEAD', row.branch], target.root)
    if (preview.status !== 0 && preview.status !== 1) {
      fail('git_failed', `merge-tree 预演失败：${row.branch}`, '确认主工作区与分支均为有效提交后重试')
    }
    const outLines = preview.stdout.split('\n')
    for (let index = 1; index < outLines.length; index += 1) {
      const line = outLines[index].replace(/\r$/, '')
      if (line === '') break
      conflicts.push(line)
    }
  }

  return {
    repo: target.name,
    name,
    path: row.path,
    branch: row.branch,
    base,
    dirtyFiles,
    changed,
    outOfScope,
    commits,
    diffStat,
    conflicts,
    ok: dirtyFiles.length === 0 && outOfScope.length === 0,
  }
}

function isAllowed(file, allowList) {
  if (allowList.length === 0) return true
  const normalized = file.replace(/^\.\//, '')
  return allowList.some((prefix) => {
    const clean = prefix.replace(/^\.\//, '').replace(/\/+$/, '')
    return normalized === clean || normalized.startsWith(`${clean}/`)
  })
}

export function removeWorktree({ workspace = process.cwd(), repo, name, branchOnly = false, discard = false, yes = false } = {}) {
  const root = canonicalDir(workspace)
  const config = loadConfig(root)

  // 分支级清理：无工作树挂载的已合并遗留分支。
  if (branchOnly === true) {
    if (typeof name !== 'string' || !NAME_RE.test(name)) {
      fail('invalid_name', `非法工作树名：${String(name)}`, '仅允许小写字母/数字/连字符，且以字母或数字开头（≤40 字符）')
    }
    if (!yes) fail('confirm_required', '删除遗留分支需显式确认', '确认后重跑：remove --name <name> --branch-only --yes')
    const target = resolveRepo(root, config, repo)
    const branch = branchName(config.branchPrefix, finishSettings(config, target.name).owner, name)
    if (git(['rev-parse', '--verify', `refs/heads/${branch}`], target.root).status !== 0) {
      fail('branch_missing', `分支不存在：${branch}`, '先运行 list / doctor 查看现有分支')
    }
    const merged = git(['merge-base', '--is-ancestor', branch, 'HEAD'], target.root).status === 0
    if (!merged && !discard) {
      fail('unmerged', `分支 ${branch} 尚未合入 ${target.name} 的当前分支`, '先合并，或确认放弃后 --discard --yes')
    }
    const deleted = git(['branch', discard ? '-D' : '-d', branch], target.root)
    if (deleted.status !== 0) {
      fail('remove_failed', `删除分支失败：${deleted.stderr || '未知错误'}`, '检查分支是否被其他工作树占用后重试')
    }
    return { repo: target.name, branch, branchOnly: true, branchDeleted: true, warnings: [] }
  }

  const { repo: target, row } = findWorktree(root, config, repo, name)
  if (discard && !yes) {
    fail('confirm_required', '--discard 会丢弃未提交改动与未合入分支', '确认后重跑：remove --name <name> --discard --yes')
  }
  const dirty = row.dirty > 0
  if (dirty && !discard) {
    fail('dirty', `工作树有 ${row.dirty} 个未提交变更：${row.path}`, '先提交或还原改动，或确认后 --discard --yes')
  }
  const merged = row.branch ? git(['merge-base', '--is-ancestor', row.branch, 'HEAD'], target.root).status === 0 : false
  if (!merged && !discard) {
    fail('unmerged', `分支 ${row.branch} 尚未合入 ${target.name} 的当前分支`, '先合并，或确认放弃后 --discard --yes')
  }

  const warnings = []
  const args = ['worktree', 'remove']
  if (discard) args.push('--force')
  args.push(row.path)
  const removed = git(args, target.root)
  if (removed.status !== 0) {
    fail('remove_failed', `git worktree remove 失败：${removed.stderr || '未知错误'}`, '确认没有进程占用该目录后重试')
  }
  let branchDeleted = false
  if (row.branch) {
    const deleted = discard
      ? git(['branch', '-D', row.branch], target.root)
      : git(['branch', '-d', row.branch], target.root)
    branchDeleted = deleted.status === 0
    if (!branchDeleted) warnings.push(`分支未删除：${row.branch}（${deleted.stderr || '可能未完全合入'}）`)
  }
  mutateState(root, (state) => {
    delete state.entries[row.path]
    for (const session of Object.values(state.sessions)) {
      if (session && Array.isArray(session.worktrees)) {
        session.worktrees = session.worktrees.filter((item) => resolve(item.path) !== resolve(row.path))
      }
    }
  })
  return { removed: row.path, branch: row.branch, branchDeleted, branchOnly: false, warnings }
}

// ---------------------------------------------------------------------------
// TODO 执行绑定 / 收尾合并 / 发布后清理
// ---------------------------------------------------------------------------

/** 合并目标仓的 finish 配置（targets.<repo> 覆盖全局）。 */
function finishSettings(config, repoName) {
  const override = config.targets && config.targets[repoName] && typeof config.targets[repoName] === 'object'
    ? config.targets[repoName]
    : {}
  const merged = {
    ...config.finish,
    ...override,
    autoResolve: { ...config.finish.autoResolve, ...(override.autoResolve || {}) },
    release: { ...config.release, ...(override.release || {}) },
  }
  // targets.<repo> 覆盖不得绕过校验。
  validateFinishSettings(merged, `目标仓 ${repoName} 的 finish 配置`)
  return merged
}

function normalizeSlash(file) {
  return String(file).replace(/\\/g, '/').replace(/^\.\//, '')
}

function matchesPrefix(file, prefixes) {
  const target = normalizeSlash(file)
  return (Array.isArray(prefixes) ? prefixes : []).some((prefix) => {
    const clean = normalizeSlash(prefix).replace(/\/+$/, '')
    return clean.length > 0 && (target === clean || target.startsWith(`${clean}/`))
  })
}

function conflictFiles(worktree) {
  const out = git(['diff', '--name-only', '--diff-filter=U'], worktree)
  return out.status === 0 ? out.stdout.split(/\r?\n/).filter(Boolean) : []
}

/** 工作树是否处于 rebase 中（返回 rebase-merge / rebase-apply 目录名，否则 null）。 */
function rebaseInProgress(worktree) {
  for (const name of ['rebase-merge', 'rebase-apply']) {
    const out = git(['rev-parse', '--git-path', name], worktree)
    if (out.status !== 0 || !out.stdout) continue
    const path = isAbsolute(out.stdout) ? out.stdout : resolve(worktree, out.stdout)
    if (existsSync(path)) return name
  }
  return null
}

function isBinaryConflict(worktree, file) {
  const out = git(['diff', '--numstat', '--diff-filter=U', '--', file], worktree)
  return out.stdout.split(/\r?\n/).some((line) => /^-\t-\t/.test(line))
}

function generatedRuleFor(file, settings) {
  return settings.autoResolve.generated.find((rule) => matchesPrefix(file, rule.paths))
}

/** 把冲突归纳成「一次选择」所需的组；不逐文件询问。 */
function buildConflictGroups(files, worktree, settings, repoName) {
  const buckets = { semantic: [], protected: [], generated: [], binary: [] }
  for (const file of files) {
    if (matchesPrefix(file, settings.autoResolve.protected)) buckets.protected.push(file)
    else if (generatedRuleFor(file, settings)) buckets.generated.push(file)
    else if (isBinaryConflict(worktree, file)) buckets.binary.push(file)
    else buckets.semantic.push(file)
  }
  const groups = []
  if (buckets.semantic.length > 0) {
    groups.push({
      kind: 'semantic',
      files: buckets.semantic,
      why: `${buckets.semantic.length} 个文件在任务分支和主分支都被修改，自动合并无法判断该保留哪边的业务逻辑。`,
      suggestion: '建议先看这几处 diff，按任务目标保留或融合；处理完后继续。',
      options: ['保留任务分支版本', '保留主分支版本', '我来逐个处理', '终止合并'],
    })
  }
  if (buckets.protected.length > 0) {
    groups.push({
      kind: 'protected',
      files: buckets.protected,
      why: '这些是公共 / 契约文件，约定只由主工作区维护，自动合并不应替你做决定。',
      suggestion: '建议回主工作区确认后手动修改，或明确选择保留哪一边。',
      options: ['保留任务分支版本', '保留主分支版本', '回主工作区处理', '终止合并'],
    })
  }
  if (buckets.generated.length > 0) {
    groups.push({
      kind: 'generated',
      files: buckets.generated,
      why: '这些是生成物或锁文件，可以由命令重新生成，不需要逐行合并。',
      suggestion: `按主分支版本重新生成并提交（${repoName} 的配置命令）；命令失败再人工处理。`,
      options: ['自动重生成', '保留任务分支版本', '终止合并'],
    })
  }
  if (buckets.binary.length > 0) {
    groups.push({
      kind: 'binary',
      files: buckets.binary,
      why: '二进制文件无法按文本合并。',
      suggestion: '建议确认哪一边是最终产物，再选择保留。',
      options: ['保留任务分支版本', '保留主分支版本', '终止合并'],
    })
  }
  return groups
}

/** rebase 冲突：禁用自动选边（ours/theirs 语义反转），只返回手动处理选项。 */
function rebaseConflictResult({ repoName, name, targetBranch, worktree, settings, conflicts, remoteSyncHint }) {
  const groups = buildConflictGroups(conflicts, worktree, settings, repoName).map((group) => ({
    ...group,
    options: ['手动处理后重试', '中止 rebase', '保留任务分支版本（人工 diff）'],
    suggestion: `${group.suggestion}处理后在任务工作树内执行 git add -A && git rebase --continue，或再次调用 finish 继续 rebase。`,
  }))
  const review = buildReview({ target: targetBranch, worktree, repoName, verify: [], conflictGroups: groups, remoteSyncHint })
  return {
    ok: false,
    stage: 'conflict',
    repo: repoName,
    name,
    target: targetBranch,
    review,
    conflicts: { total: conflicts.length, groups },
    resolutions: [],
  }
}

function checkoutSide(file, side, worktree) {
  const out = git(['checkout', `--${side}`, '--', file], worktree)
  if (out.status !== 0) return { file, ok: false, message: out.stderr || out.stdout }
  git(['add', '--', file], worktree)
  return { file, ok: true }
}

/** 生成物 / 锁文件：取目标分支版本并重跑配置命令；失败只记录，不猜语义。 */
function autoResolveGenerated(files, worktree, settings) {
  const resolutions = []
  const touched = new Set()
  for (const rule of settings.autoResolve.generated) {
    const matched = files.filter((file) => matchesPrefix(file, rule.paths))
    if (matched.length === 0) continue
    for (const file of matched) {
      const result = checkoutSide(file, 'theirs', worktree)
      touched.add(file)
      resolutions.push({ file, strategy: 'generated', status: result.ok ? 'resolved' : 'failed', message: result.message })
    }
    const run = spawnSync(rule.command[0], rule.command.slice(1), {
      cwd: worktree,
      shell: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (run.status !== 0) {
      resolutions.push({
        file: rule.paths.join(', '),
        strategy: 'generated-command',
        status: 'failed',
        message: (run.stderr || run.stdout || '').trim().slice(-2000),
      })
    }
  }
  return { resolutions, touched: [...touched] }
}

function resolveBySide(files, worktree, side, settings) {
  const resolutions = []
  for (const file of files) {
    if (matchesPrefix(file, settings.autoResolve.protected)) {
      resolutions.push({ file, strategy: side, status: 'blocked', message: '受保护文件不允许自动选边' })
      continue
    }
    const result = checkoutSide(file, side, worktree)
    resolutions.push({ file, strategy: side, status: result.ok ? 'resolved' : 'failed', message: result.message })
  }
  return resolutions
}

function runVerify(commands, worktree) {
  return (Array.isArray(commands) ? commands : []).map((command) => {
    const run = spawnSync(command, {
      cwd: worktree,
      shell: true,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const output = `${run.stdout || ''}${run.stderr || ''}`.trim()
    return { command, status: typeof run.status === 'number' ? run.status : 1, tail: output.slice(-2000) }
  })
}

function diffSummary(target, worktree, repoName) {
  const files = git(['diff', '--name-only', `${target}...HEAD`], worktree)
  const stat = git(['diff', '--shortstat', `${target}...HEAD`], worktree)
  const text = stat.status === 0 ? stat.stdout : ''
  const insertions = Number((text.match(/(\d+) insertions?\(\+\)/) || [])[1] || 0)
  const deletions = Number((text.match(/(\d+) deletions?\(-\)/) || [])[1] || 0)
  const changed = files.status === 0 ? files.stdout.split(/\r?\n/).filter(Boolean) : []
  return { files: changed, insertions, deletions, repo: repoName }
}

function buildReview({ target, worktree, repoName, verify, conflictGroups, remoteSyncHint }) {
  const diff = diffSummary(target, worktree, repoName)
  const conflictCount = (conflictGroups || []).reduce((sum, group) => sum + group.files.length, 0)
  const verifyText = verify.length === 0
    ? '未配置验证命令'
    : verify.every((item) => item.status === 0)
      ? `验证 ${verify.map((item) => `\`${item.command}\``).join('、')} 通过`
      : '验证未通过'
  const sample = diff.files.slice(0, 5).join('、')
  const fileText = diff.files.length > 0 ? `（${sample}${diff.files.length > 5 ? ' 等' : ''}）` : ''
  const summary = `本次任务在 ${repoName} 改了 ${diff.files.length} 个文件${fileText}（+${diff.insertions}/-${diff.deletions}）；${verifyText}；与 ${target} ${conflictCount > 0 ? `存在 ${conflictCount} 个冲突` : '无冲突'}。${conflictCount > 0 ? '请先处理冲突。' : '建议合入。'}`
  const review = {
    summary,
    changes: {
      files: diff.files.length,
      insertions: diff.insertions,
      deletions: diff.deletions,
      repos: [repoName],
      paths: diff.files.slice(0, 20),
    },
    verify,
    conflicts: { total: conflictCount, groups: conflictGroups || [] },
    suggestedAction: conflictCount > 0 ? 'resolve-conflicts' : 'merge',
  }
  if (remoteSyncHint) review.remoteSyncHint = remoteSyncHint
  return review
}

/** 存在远端时给出 push 前同步提示；工具只提示，不 spawn git push / fetch。 */
function buildRemoteSyncHint(repoRoot, settings, targetBranch) {
  const remotes = listRemotes(repoRoot)
  if (settings.remote && !remotes.includes(settings.remote)) {
    fail('invalid_config', `finish.remote 指向的远端不存在：${settings.remote}`, `现有远端：${remotes.join(', ') || '无'}`)
  }
  if (remotes.length === 0) return null
  const remote = settings.remote || remotes[0]
  return `推送前先 git fetch --prune && git merge --ff-only ${remote}/${targetBranch}；main 是否可直推由远端分支保护决定。`
}

function resolveTargetBranch(repoRoot, explicit, configured, trunks = DEFAULT_FINISH.trunkBranches) {
  if (typeof explicit === 'string' && explicit.length > 0) return explicit
  if (typeof configured === 'string' && configured.length > 0) return configured
  const current = git(['symbolic-ref', '--short', 'HEAD'], repoRoot)
  const cur = current.status === 0 ? current.stdout : ''
  if (cur && trunks.includes(cur)) return cur
  for (const branch of trunks) {
    if (git(['rev-parse', '--verify', `refs/heads/${branch}`], repoRoot).status === 0) return branch
  }
  fail('no_trunk', `无法确定合并目标：${repoRoot} 没有 ${trunks.join(' / ')} 中的主干分支`, `在 finish.targetBranch 显式指定主干，或在 ${CONFIG_FILE} 的 finish.trunkBranches 中补齐`)
}

function preflightFinish({ repoRoot, worktreePath, targetBranch, dirty }) {
  if (dirty > 0) {
    fail('dirty', `工作树有 ${dirty} 个未提交变更：${worktreePath}`, '先提交改动，或确认放弃后 remove --discard --yes')
  }
  const status = git(['status', '--porcelain'], repoRoot)
  if (status.status !== 0) fail('git_failed', `无法读取主工作区状态：${repoRoot}`, '确认目录是 Git 仓库')
  if (status.stdout.length > 0) {
    fail('main_dirty', `主工作区有未提交变更：${repoRoot}`, '先提交或还原主工作区改动，再执行 finish')
  }
  const current = git(['symbolic-ref', '--short', 'HEAD'], repoRoot)
  if (current.status !== 0 || current.stdout.length === 0) {
    fail('detached_main', `主工作区处于 detached HEAD：${repoRoot}`, '切换到目标分支后重试')
  }
  if (current.stdout !== targetBranch) {
    fail('target_mismatch', `主工作区当前在 ${current.stdout}，目标分支是 ${targetBranch}`, `先切换到 ${targetBranch} 再执行 finish`)
  }
  for (const marker of ['MERGE_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD']) {
    if (git(['rev-parse', '--verify', '-q', marker], repoRoot).status === 0) {
      fail('main_busy', `主工作区有未完成的 ${marker}`, '先完成或中止现有操作')
    }
  }
  const rebaseDir = git(['rev-parse', '--git-path', 'rebase-merge'], repoRoot)
  if (rebaseDir.status === 0) {
    const path = isAbsolute(rebaseDir.stdout) ? rebaseDir.stdout : resolve(repoRoot, rebaseDir.stdout)
    if (existsSync(path)) fail('main_busy', '主工作区有未完成的 rebase', '先完成或中止 rebase')
  }
}

/** TODO 进入 executing 时绑定工作树（幂等）。 */
export function beginWorktree({ workspace = process.cwd(), repo, name, sessionId = 'local' } = {}) {
  const root = canonicalDir(workspace)
  const config = loadConfig(root)
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    fail('invalid_name', `非法工作树名：${String(name)}`, '仅允许小写字母/数字/连字符，且以字母或数字开头（≤40 字符）')
  }
  const target = resolveRepo(root, config, repo)
  const snapshot = readState(root)
  const snapshotSession = snapshot.sessions[sessionId] && typeof snapshot.sessions[sessionId] === 'object' ? snapshot.sessions[sessionId] : {}
  const snapshotBindings = Array.isArray(snapshotSession.worktrees) ? snapshotSession.worktrees : []
  const existing = snapshotBindings.find((item) => item.repo === target.name && item.name === name)
  if (existing) {
    if (!existsSync(existing.path)) {
      fail('worktree_missing', `绑定记录存在但目录已不存在：${existing.path}`, '运行 doctor 清理后重试')
    }
    return { ...existing, reused: true }
  }
  const created = createWorktree({ workspace: root, repo: target.root, name })
  // createWorktree 已写入 entry；这里在锁内重读后追加 session，避免旧快照覆盖 entry。
  mutateState(root, (state) => {
    const session = state.sessions[sessionId] && typeof state.sessions[sessionId] === 'object' ? state.sessions[sessionId] : {}
    const bindings = Array.isArray(session.worktrees) ? session.worktrees : []
    if (!bindings.some((item) => item.repo === created.repo && item.name === name)) {
      bindings.push({ repo: created.repo, name, path: created.path, branch: created.branch })
    }
    state.sessions[sessionId] = { ...session, worktrees: bindings }
  })
  return { ...created, reused: false, sessionId }
}

/** 解除会话与工作树的绑定（不删除工作树）。 */
export function endWorktree({ workspace = process.cwd(), repo, name, sessionId = 'local' } = {}) {
  const root = canonicalDir(workspace)
  const config = loadConfig(root)
  let released = false
  let remaining = []
  mutateState(root, (state) => {
    const session = state.sessions[sessionId] && typeof state.sessions[sessionId] === 'object' ? state.sessions[sessionId] : {}
    const bindings = Array.isArray(session.worktrees) ? session.worktrees : []
    remaining = bindings.filter((item) => !(item.name === name && (repo === undefined || item.repo === basename(String(repo)))))
    released = remaining.length !== bindings.length
    state.sessions[sessionId] = { ...session, worktrees: remaining }
  })
  return { released, remaining }
}

function hasRelease(repoRoot, settings) {
  const release = settings.release || {}
  if (Array.isArray(release.command) && release.command.length > 0) return true
  const detect = Array.isArray(release.detect) ? release.detect : []
  const pkgFile = join(repoRoot, 'package.json')
  if (existsSync(pkgFile)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
      const scripts = pkg && typeof pkg.scripts === 'object' && pkg.scripts ? pkg.scripts : {}
      for (const key of detect) {
        if (key.startsWith('scripts.') && typeof scripts[key.slice('scripts.'.length)] === 'string') return true
      }
    } catch {
      // package.json 损坏不阻断 finish；按无发布处理
    }
  }
  if (detect.includes('gradle:publish') && existsSync(join(repoRoot, 'gradlew'))) return true
  return false
}

function cleanupDecision(repoRoot, settings, override) {
  const setting = typeof override === 'string' && override.length > 0 ? override : (settings.cleanup || 'auto')
  if (setting === 'manual') return 'manual'
  if (setting === 'on-commit') return 'on-commit'
  if (setting === 'on-release') return 'on-release'
  return hasRelease(repoRoot, settings) ? 'on-release' : 'on-commit'
}

/**
 * 任务收尾：同步目标分支 → 冲突归纳 → 验证 → 越界检查 → 出摘要 →
 * 用户明确批准后才 FF 合并 → 按发布配置清理（on-commit 立即清理 / on-release 等发布）。
 */
export function finishWorktree({
  workspace = process.cwd(),
  repo,
  name,
  target,
  mode = 'propose',
  mergeApproved = false,
  resolveMode,
  cleanupOverride,
} = {}) {
  const root = canonicalDir(workspace)
  const config = loadConfig(root)
  const { repo: targetRepo, row } = findWorktree(root, config, repo, name)

  if (resolveMode === 'abort') {
    if (rebaseInProgress(row.path)) {
      const aborted = git(['rebase', '--abort'], row.path)
      if (aborted.status !== 0) fail('nothing_to_abort', `没有可中止的 rebase：${row.path}`, '确认工作树是否处于 rebase 状态')
      return { ok: true, stage: 'aborted', repo: targetRepo.name, name }
    }
    const aborted = git(['merge', '--abort'], row.path)
    if (aborted.status !== 0) fail('nothing_to_abort', `没有可中止的合并：${row.path}`, '确认工作树是否处于 merge 状态')
    return { ok: true, stage: 'aborted', repo: targetRepo.name, name }
  }

  const settings = finishSettings(config, targetRepo.name)
  const targetBranch = resolveTargetBranch(targetRepo.root, target, settings.targetBranch, settings.trunkBranches)
  const remoteSyncHint = buildRemoteSyncHint(targetRepo.root, settings, targetBranch)
  const rebaseMode = settings.sync === 'rebase'
  const settingsBranch = branchName(config.branchPrefix, settings.owner, name)

  if (rebaseMode && (resolveMode === 'ours' || resolveMode === 'theirs')) {
    fail('rebase_manual_required', `rebase 模式下不能自动选边（${resolveMode}）`, '请手动解决冲突后再次 finish 继续 rebase，或中止 rebase')
  }

  // 冲突未解完时工作树处于 merge / rebase 状态，不按「脏树」拒绝。
  const inMerge = git(['rev-parse', '--verify', '-q', 'MERGE_HEAD'], row.path).status === 0
  const inRebase = rebaseInProgress(row.path) !== null
  preflightFinish({ repoRoot: targetRepo.root, worktreePath: row.path, targetBranch, dirty: inMerge || inRebase ? 0 : row.dirty })

  let resolutions = []
  let conflicts = []
  let rebaseNote = null

  if (rebaseMode) {
    let syncFailure = null
    if (inRebase) {
      // 用户手动解决后再次调用：确认无未解决冲突后 --continue。
      const unresolved = conflictFiles(row.path)
      if (unresolved.length > 0) {
        return rebaseConflictResult({ repoName: targetRepo.name, name, targetBranch, worktree: row.path, settings, conflicts: unresolved, remoteSyncHint })
      }
      git(['add', '-A'], row.path)
      const continued = git(['rebase', '--continue'], row.path, { env: { GIT_EDITOR: 'true' } })
      if (continued.status !== 0) {
        const still = conflictFiles(row.path)
        if (still.length > 0) {
          return rebaseConflictResult({ repoName: targetRepo.name, name, targetBranch, worktree: row.path, settings, conflicts: still, remoteSyncHint })
        }
        syncFailure = continued
      }
    } else {
      if (!row.branch) fail('git_failed', `工作树没有关联分支：${row.path}`, '确认工作树由 create / begin 创建')
      const published = remoteBranchRefs(targetRepo.root, row.branch, settings.remote)
      if (published.length > 0) {
        fail('branch_published', `分支已推送：${published.join(', ')}`, '已推送分支禁止 rebase；改用 sync=merge，或人工 rebase 后 --force-with-lease 推送')
      }
      const rebased = git(['rebase', targetBranch], row.path)
      if (rebased.status !== 0) {
        const still = conflictFiles(row.path)
        if (still.length > 0) {
          return rebaseConflictResult({ repoName: targetRepo.name, name, targetBranch, worktree: row.path, settings, conflicts: still, remoteSyncHint })
        }
        syncFailure = rebased
      }
    }
    if (syncFailure) {
      fail('sync_failed', `同步 ${targetBranch} 失败：${syncFailure.stderr || syncFailure.stdout}`, '检查工作树状态后重试')
    }
    const leftover = conflictFiles(row.path)
    if (leftover.length > 0) {
      return rebaseConflictResult({ repoName: targetRepo.name, name, targetBranch, worktree: row.path, settings, conflicts: leftover, remoteSyncHint })
    }
    // rebase 已完成：分支提交哈希已重写，不再执行 merge --no-edit。
    rebaseNote = `已 rebase 到 ${targetBranch}，分支提交哈希已重写（未推送）`
  } else {
    const sync = inMerge ? { status: 0, stdout: '', stderr: '' } : git(['merge', '--no-edit', targetBranch], row.path)
    conflicts = conflictFiles(row.path)
    if (sync.status !== 0 && conflicts.length === 0) {
      fail('sync_failed', `同步 ${targetBranch} 失败：${sync.stderr || sync.stdout}`, '检查工作树状态后重试')
    }
    if (inMerge && conflicts.length === 0) {
      const committed = git(['commit', '--no-edit'], row.path)
      if (committed.status !== 0) {
        fail('merge_commit_failed', `合并提交失败：${committed.stderr || committed.stdout}`, '在工作树内手动提交后重试')
      }
    }

    if (conflicts.length > 0) {
      const generated = autoResolveGenerated(conflicts, row.path, settings)
      resolutions = resolutions.concat(generated.resolutions)
      conflicts = conflictFiles(row.path)

      if (conflicts.length > 0 && (resolveMode === 'ours' || resolveMode === 'theirs')) {
        resolutions = resolutions.concat(resolveBySide(conflicts, row.path, resolveMode, settings))
        conflicts = conflictFiles(row.path)
      }

      if (conflicts.length > 0) {
        const groups = buildConflictGroups(conflicts, row.path, settings, targetRepo.name)
        return {
          ok: false,
          stage: 'conflict',
          repo: targetRepo.name,
          name,
          target: targetBranch,
          review: buildReview({ target: targetBranch, worktree: row.path, repoName: targetRepo.name, verify: [], conflictGroups: groups, remoteSyncHint }),
          conflicts: { total: conflicts.length, groups },
          resolutions,
        }
      }
      const committed = git(['commit', '--no-edit'], row.path)
      if (committed.status !== 0) {
        fail('merge_commit_failed', `合并冲突已解决但提交失败：${committed.stderr || committed.stdout}`, '在工作树内手动提交后重试')
      }
    }
  }

  const verify = runVerify(settings.verify, row.path)
  if (verify.some((item) => item.status !== 0)) {
    const review = buildReview({ target: targetBranch, worktree: row.path, repoName: targetRepo.name, verify, conflictGroups: [], remoteSyncHint })
    if (rebaseNote) review.rebaseNote = rebaseNote
    return {
      ok: false,
      stage: 'verify',
      repo: targetRepo.name,
      name,
      target: targetBranch,
      verify,
      resolutions,
      review,
    }
  }

  const scopeAllow = settings.scopeAllow
  let outOfScope = []
  if (scopeAllow.length > 0) {
    const changed = git(['diff', '--name-only', `${targetBranch}...HEAD`], row.path)
    const files = changed.status === 0 ? changed.stdout.split(/\r?\n/).filter(Boolean) : []
    outOfScope = files.filter((file) => !isAllowed(file, scopeAllow)).sort()
  }
  if (outOfScope.length > 0) {
    const review = buildReview({ target: targetBranch, worktree: row.path, repoName: targetRepo.name, verify, conflictGroups: [], remoteSyncHint })
    if (rebaseNote) review.rebaseNote = rebaseNote
    return {
      ok: false,
      stage: 'scope',
      repo: targetRepo.name,
      name,
      target: targetBranch,
      outOfScope,
      resolutions,
      review,
    }
  }

  const review = buildReview({ target: targetBranch, worktree: row.path, repoName: targetRepo.name, verify, conflictGroups: [], remoteSyncHint })
  if (rebaseNote) review.rebaseNote = rebaseNote
  if (mode !== 'merge') {
    return { ok: true, stage: 'review', repo: targetRepo.name, name, target: targetBranch, review, conflicts: { total: 0, groups: [] }, resolutions }
  }
  if (!mergeApproved) {
    fail('confirm_required', '合并主分支需要用户明确批准', '展示 review 摘要并询问用户；获批后传 mergeApproved=true（CLI: --merge --yes）')
  }

  const current = git(['symbolic-ref', '--short', 'HEAD'], targetRepo.root)
  if (current.status !== 0 || current.stdout !== targetBranch) {
    fail('target_mismatch', `主工作区当前不在 ${targetBranch}`, `切换到 ${targetBranch} 后重试`)
  }
  const mergeBranch = rebaseMode ? (row.branch || settingsBranch) : row.branch
  const mergeArgs = settings.strategy === 'no-ff'
    ? ['merge', '--no-ff', '-m', `merge: ${mergeBranch} → ${targetBranch}`, mergeBranch]
    : ['merge', '--ff-only', mergeBranch]
  const merged = git(mergeArgs, targetRepo.root)
  if (merged.status !== 0) {
    return {
      ok: false,
      stage: 'merge',
      repo: targetRepo.name,
      name,
      target: targetBranch,
      message: merged.stderr || merged.stdout,
      review,
      resolutions,
    }
  }
  const commit = git(['rev-parse', 'HEAD'], targetRepo.root).stdout.trim()
  const decision = cleanupDecision(targetRepo.root, settings, cleanupOverride)
  let cleanup
  if (decision === 'on-commit') {
    const removed = removeWorktree({ workspace: root, repo: targetRepo.root, name })
    cleanup = { trigger: 'on-commit', removed: true, detail: removed }
  } else {
    mutateState(root, (state) => {
      const entry = state.entries[row.path] || {}
      state.entries[row.path] = {
        ...entry,
        mergedAt: new Date().toISOString(),
        mergedInto: targetBranch,
        cleanup: decision === 'on-release' ? 'pending-release' : 'manual',
      }
    })
    cleanup = { trigger: decision, removed: false, pending: decision === 'on-release' }
  }
  return {
    ok: true,
    stage: 'merged',
    repo: targetRepo.name,
    name,
    target: targetBranch,
    review,
    merge: { commit, target: targetBranch, branch: mergeBranch },
    cleanup,
    resolutions,
  }
}

/** 制品发布成功后清理：要求分支已完全合入且工作树干净。 */
export function releaseDone({ workspace = process.cwd(), repo, name } = {}) {
  const root = canonicalDir(workspace)
  const config = loadConfig(root)
  const state = readState(root)
  const target = resolveRepo(root, config, repo)
  const rows = listRepo(root, config, target, state)
  const branch = branchName(config.branchPrefix, finishSettings(config, target.name).owner, name)
  const row = rows.find((item) => item.name === name || item.branch === branch)
  if (!row) {
    if (git(['rev-parse', '--verify', `refs/heads/${branch}`], target.root).status !== 0) {
      return { repo: target.name, name, removed: false, alreadyDone: true }
    }
    fail('worktree_missing', `未找到工作树：${name}（仓库 ${target.name}）`, '运行 list / doctor 查看现有工作树')
  }
  if (row.dirty > 0) {
    fail('dirty', `工作树有 ${row.dirty} 个未提交变更：${row.path}`, '先提交或还原改动，再执行 release-done')
  }
  if (row.branch && git(['merge-base', '--is-ancestor', row.branch, 'HEAD'], target.root).status !== 0) {
    fail('unmerged', `分支 ${row.branch} 尚未完全合入 ${target.name}`, '发布前又有提交：先重新 finish 合入，再执行 release-done')
  }
  const removed = removeWorktree({ workspace: root, repo: target.root, name })
  return { repo: target.name, name, removed: true, detail: removed }
}

export function doctorWorktrees({ workspace = process.cwd() } = {}) {
  const root = canonicalDir(workspace)
  const config = loadConfig(root)
  const state = readState(root)
  let repos
  try {
    repos = resolveAllRepos(root, config, undefined)
  } catch (error) {
    if (error instanceof WorktreeError && error.code === 'no_repo') {
      return { workspace: root, root: resolve(root, config.root), count: 0, prunable: [], orphanDirs: [], staleWorktrees: [], staleBranches: [], unmerged: [], warning: error.message }
    }
    throw error
  }
  const prunable = []
  const orphanDirs = []
  const staleWorktrees = []
  const staleBranches = []
  const unmerged = []
  const prefix = `${config.branchPrefix}/`
  const rows = []

  for (const item of repos) {
    const dryRun = git(['worktree', 'prune', '--dry-run', '-v'], item.root)
    if (dryRun.status === 0 && dryRun.stdout) {
      for (const line of dryRun.stdout.split(/\r?\n/).filter(Boolean)) prunable.push({ repo: item.name, detail: line })
    }
    const repoRows = listRepo(root, config, item, state)
    rows.push(...repoRows)
    const registered = new Set(repoRows.map((row) => row.path))
    const repoDir = join(resolve(root, config.root), item.name)
    if (isEnterableDirectory(repoDir)) {
      for (const entry of readdirSync(repoDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const dir = join(repoDir, entry.name)
        if (!registered.has(resolve(dir))) orphanDirs.push({ repo: item.name, path: dir })
      }
    }
    const mounted = new Set()
    const displayName = (branch) => branch.slice(prefix.length).split('/').filter(Boolean).pop() || branch
    for (const row of repoRows) {
      if (!row.branch || !row.branch.startsWith(prefix)) continue
      mounted.add(row.branch)
      const merged = git(['merge-base', '--is-ancestor', row.branch, 'HEAD'], item.root).status === 0
      if (merged) staleWorktrees.push({ repo: item.name, name: displayName(row.branch), branch: row.branch, path: row.path })
      else unmerged.push({ repo: item.name, name: displayName(row.branch), branch: row.branch })
    }
    const refs = git(['for-each-ref', '--format=%(refname:short)', `refs/heads/${config.branchPrefix}`], item.root)
    if (refs.status === 0) {
      for (const branch of refs.stdout.split(/\r?\n/).filter(Boolean)) {
        if (mounted.has(branch)) continue
        const merged = git(['merge-base', '--is-ancestor', branch, 'HEAD'], item.root).status === 0
        if (merged) staleBranches.push({ repo: item.name, branch })
        else unmerged.push({ repo: item.name, name: displayName(branch), branch })
      }
    }
  }

  const cleanupPending = Object.entries(state.entries)
    .filter(([path, entry]) => entry && entry.cleanup === 'pending-release' && existsSync(path))
    .map(([path, entry]) => ({ path, repo: entry.repo, branch: entry.branch, mergedInto: entry.mergedInto }))

  return {
    workspace: root,
    root: resolve(root, config.root),
    count: rows.length,
    prunable,
    orphanDirs,
    staleWorktrees,
    staleBranches,
    unmerged,
    cleanupPending,
  }
}

/**
 * 批量清理已合入主干且无工作树挂载的本地遗留分支。
 * 安全边界：只处理 branchPrefix 前缀的 refs/heads；合入基线是该仓主干（不是当前 HEAD）；
 * refs/remotes 一律不处理；无 yes 只列候选。
 */
export function pruneBranches({ workspace = process.cwd(), repo, yes = false } = {}) {
  const root = canonicalDir(workspace)
  const config = loadConfig(root)
  const prefix = `${config.branchPrefix}/`
  const targets = resolveAllRepos(root, config, repo)
  const candidates = []
  const deleted = []
  const skipped = []
  const warnings = []
  for (const target of targets) {
    const settings = finishSettings(config, target.name)
    const trunks = settings.trunkBranches
    let trunk = ''
    for (const branch of trunks) {
      if (git(['rev-parse', '--verify', `refs/heads/${branch}`], target.root).status === 0) {
        trunk = branch
        break
      }
    }
    if (trunk === '') {
      warnings.push(`${target.name}：未找到主干分支（${trunks.join(' / ')}），整仓跳过`)
      continue
    }
    const mounted = new Set()
    const porcelain = git(['worktree', 'list', '--porcelain'], target.root)
    if (porcelain.status === 0) {
      for (const line of porcelain.stdout.split(/\r?\n/)) {
        if (line.startsWith('branch refs/heads/')) mounted.add(line.slice('branch refs/heads/'.length))
      }
    }
    const refs = git(['for-each-ref', '--format=%(refname:short)', `refs/heads/${config.branchPrefix}`], target.root)
    const branches = refs.status === 0 ? refs.stdout.split(/\r?\n/).filter(Boolean) : []
    for (const branch of branches) {
      if (!branch.startsWith(prefix)) continue
      const merged = git(['merge-base', '--is-ancestor', branch, trunk], target.root).status === 0
      if (!merged) {
        skipped.push({ repo: target.name, branch, reason: 'unmerged' })
        continue
      }
      if (mounted.has(branch)) {
        skipped.push({ repo: target.name, branch, reason: 'mounted' })
        continue
      }
      candidates.push({ repo: target.name, branch, trunk })
      if (!yes) continue
      const del = git(['branch', '-d', branch], target.root)
      if (del.status === 0) deleted.push({ repo: target.name, branch })
      else skipped.push({ repo: target.name, branch, reason: `delete_failed: ${del.stderr || '未知错误'}` })
    }
  }
  return { workspace: root, candidates, deleted, skipped, warnings }
}

// ---------------------------------------------------------------------------
// MCP（stdio，零依赖）
// ---------------------------------------------------------------------------

const MCP_TOOLS = [
  {
    name: 'worktree_create',
    description: '为指定仓库创建独立 git 工作树与 wt/<name>（配置 finish.owner 后为 wt/<owner>/<name>）分支，返回绝对路径；默认不装依赖。',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: '工作树名（小写字母/数字/连字符）' },
        repo: { type: 'string', description: '目标仓库目录（多仓工作区必填）' },
        base: { type: 'string', description: '基线提交或分支，默认 HEAD' },
        setup: { type: 'boolean', description: '是否执行配置中的初始化命令，默认 true' },
        workspace: { type: 'string', description: '工作区根（默认当前目录）' },
      },
    },
  },
  {
    name: 'worktree_list',
    description: '列出工作树及其 dirty/ahead/behind/merged（是否已合入当前基线）状态。',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: '目标仓库目录，省略则列出全部配置仓库' },
        workspace: { type: 'string', description: '工作区根（默认当前目录）' },
      },
    },
  },
  {
    name: 'worktree_inspect',
    description: '检查工作树：未提交文件、相对基线的变更、越界文件、提交列表；checkMerge 时预演合并冲突。',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: '工作树名' },
        repo: { type: 'string', description: '目标仓库目录' },
        allow: { type: 'array', items: { type: 'string' }, description: '允许改动的路径前缀' },
        checkMerge: { type: 'boolean', description: '预演合并（git merge-tree，只读），返回 conflicts 文件清单' },
        workspace: { type: 'string', description: '工作区根（默认当前目录）' },
      },
    },
  },
  {
    name: 'worktree_remove',
    description: '清理工作树；默认要求干净且已合入，--discard 场景需同时传 yes；branchOnly 只删已合并遗留分支。',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: '工作树名 / 分支名（branchOnly 时按 <prefix>/<name> 匹配）' },
        repo: { type: 'string', description: '目标仓库目录' },
        branchOnly: { type: 'boolean', description: '只删已合并的遗留分支（无工作树），须同时 yes' },
        discard: { type: 'boolean', description: '丢弃未提交改动与未合入分支' },
        yes: { type: 'boolean', description: '确认执行删除' },
        workspace: { type: 'string', description: '工作区根（默认当前目录）' },
      },
    },
  },
  {
    name: 'worktree_doctor',
    description: '只读体检：可清理记录、孤儿目录、已合并未清理的工作树/分支、未合入分支。',
    inputSchema: {
      type: 'object',
      properties: {
        workspace: { type: 'string', description: '工作区根（默认当前目录）' },
      },
    },
  },
  {
    name: 'worktree_prune',
    description: '批量清理已合入主干且无工作树挂载的本地遗留分支；无 yes 只列候选，远端分支不处理。',
    inputSchema: {
      type: 'object',
      properties: {
        repo: { type: 'string', description: '目标仓库目录（多仓工作区必填）' },
        yes: { type: 'boolean', description: '确认执行删除；不传只列候选' },
        workspace: { type: 'string', description: '工作区根（默认当前目录）' },
      },
    },
  },
  {
    name: 'worktree_begin',
    description: 'TODO 进入 executing 时绑定工作树（幂等）；已绑定则直接返回，不重复建树。',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: '工作树名（小写字母/数字/连字符）' },
        repo: { type: 'string', description: '目标仓库目录（多仓工作区必填）' },
        sessionId: { type: 'string', description: '会话标识；省略为 local' },
        workspace: { type: 'string', description: '工作区根（默认当前目录）' },
      },
    },
  },
  {
    name: 'worktree_finish',
    description: '任务收尾：同步目标分支 → 冲突归纳 → 验证 → 越界检查 → 输出白话摘要；默认只出报告，合并需要明确批准（mode=merge + yes）。',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: '工作树名' },
        repo: { type: 'string', description: '目标仓库目录' },
        target: { type: 'string', description: '目标分支；省略按配置或 main/master' },
        mode: { type: 'string', enum: ['propose', 'merge'], description: 'propose=只出报告；merge=获批后合并' },
        yes: { type: 'boolean', description: '用户已明确批准合并（mode=merge 时必填）' },
        resolve: { type: 'string', enum: ['ours', 'theirs', 'generated', 'abort'], description: '冲突处理选择：保留任务分支 / 保留主分支 / 重新生成物 / 中止' },
        cleanup: { type: 'string', enum: ['auto', 'on-release', 'on-commit', 'manual'], description: '覆盖清理时机' },
        workspace: { type: 'string', description: '工作区根（默认当前目录）' },
      },
    },
  },
  {
    name: 'worktree_release_done',
    description: '制品发布成功后清理：要求分支已完全合入且工作树干净；未合入会拒绝。',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: '工作树名' },
        repo: { type: 'string', description: '目标仓库目录' },
        workspace: { type: 'string', description: '工作区根（默认当前目录）' },
      },
    },
  },
  {
    name: 'worktree_end',
    description: '解除会话与工作树的绑定（不删除工作树）。',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: '工作树名' },
        repo: { type: 'string', description: '目标仓库目录' },
        sessionId: { type: 'string', description: '会话标识；省略为 local' },
        workspace: { type: 'string', description: '工作区根（默认当前目录）' },
      },
    },
  },
]

function callTool(name, args) {
  const input = args && typeof args === 'object' ? args : {}
  const workspace = typeof input.workspace === 'string' && input.workspace.length > 0
    ? resolve(input.workspace)
    : findWorkspace(process.cwd())
  switch (name) {
    case 'worktree_create':
      return createWorktree({
        workspace,
        repo: input.repo,
        name: input.name,
        base: typeof input.base === 'string' ? input.base : 'HEAD',
        setup: input.setup !== false,
      })
    case 'worktree_list':
      return listWorktrees({ workspace, repo: input.repo })
    case 'worktree_inspect':
      return inspectWorktree({
        workspace,
        repo: input.repo,
        name: input.name,
        allow: input.allow,
        checkMerge: input.checkMerge === true,
      })
    case 'worktree_remove':
      return removeWorktree({
        workspace,
        repo: input.repo,
        name: input.name,
        branchOnly: input.branchOnly === true,
        discard: input.discard === true,
        yes: input.yes === true,
      })
    case 'worktree_doctor':
      return doctorWorktrees({ workspace })
    case 'worktree_prune':
      return pruneBranches({ workspace, repo: input.repo, yes: input.yes === true })
    case 'worktree_begin':
      return beginWorktree({
        workspace,
        repo: input.repo,
        name: input.name,
        sessionId: typeof input.sessionId === 'string' ? input.sessionId : 'local',
      })
    case 'worktree_finish':
      return finishWorktree({
        workspace,
        repo: input.repo,
        name: input.name,
        target: input.target,
        mode: input.mode === 'merge' ? 'merge' : 'propose',
        mergeApproved: input.yes === true,
        resolveMode: input.resolve,
        cleanupOverride: input.cleanup,
      })
    case 'worktree_release_done':
      return releaseDone({ workspace, repo: input.repo, name: input.name })
    case 'worktree_end':
      return endWorktree({
        workspace,
        repo: input.repo,
        name: input.name,
        sessionId: typeof input.sessionId === 'string' ? input.sessionId : 'local',
      })
    default:
      fail('unknown_tool', `未知工具：${name}`, '调用 tools/list 查看可用工具')
  }
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function errorPayload(error) {
  const message = error instanceof WorktreeError
    ? `[${error.code}] ${error.message}${error.next ? `；下一步：${error.next}` : ''}`
    : String(error && error.message ? error.message : error)
  return { content: [{ type: 'text', text: message }], isError: true }
}

function startMcpServer() {
  const rl = createInterface({ input: process.stdin, terminal: false })
  rl.on('line', (line) => {
    const text = line.trim()
    if (!text) return
    let request
    try {
      request = JSON.parse(text)
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }
    const id = request.id
    const method = request.method
    const params = request.params || {}
    if (id === undefined) return
    try {
      if (method === 'initialize') {
        send({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          },
        })
        return
      }
      if (method === 'ping') {
        send({ jsonrpc: '2.0', id, result: {} })
        return
      }
      if (method === 'tools/list') {
        send({ jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } })
        return
      }
      if (method === 'tools/call') {
        const name = params.name
        const args = params.arguments
        const result = callTool(name, args)
        send({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] },
        })
        return
      }
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } })
    } catch (error) {
      if (method === 'tools/call') {
        send({ jsonrpc: '2.0', id, result: errorPayload(error) })
      } else {
        send({ jsonrpc: '2.0', id, error: { code: -32603, message: String(error && error.message ? error.message : error) } })
      }
    }
  })
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

const HELP = `Weave Spark 工作树工具
用法：
  node scripts/worktree.mjs create  --name <name> [--repo <dir>] [--base <ref>] [--no-setup] [--json]
  node scripts/worktree.mjs begin   --name <name> [--repo <dir>] [--session <id>] [--json]
  node scripts/worktree.mjs list    [--repo <dir>] [--json]
  node scripts/worktree.mjs inspect --name <name> [--repo <dir>] [--allow <prefix> ...] [--check-merge] [--json]
  node scripts/worktree.mjs finish  --name <name> [--repo <dir>] [--target <branch>]
                                    [--merge --yes] [--resolve <ours|theirs|generated|abort>]
                                    [--cleanup <auto|on-release|on-commit|manual>] [--json]
  node scripts/worktree.mjs finish  --name <name> --abort [--repo <dir>] [--json]
  node scripts/worktree.mjs release-done --name <name> [--repo <dir>] [--json]
  node scripts/worktree.mjs end     --name <name> [--repo <dir>] [--session <id>] [--json]
  node scripts/worktree.mjs remove  --name <name> [--repo <dir>] [--branch-only --yes] [--discard --yes] [--json]
  node scripts/worktree.mjs prune   [--repo <dir>] [--yes] [--json]
  node scripts/worktree.mjs doctor  [--json]
  node scripts/worktree.mjs mcp
说明：
  - 工作树根由 .weave/worktrees.json 的 root 决定（默认 .weave/worktrees）。
  - 分支默认 <branchPrefix>/<name>（wt/<name>）；配置 finish.owner 后为 <branchPrefix>/<owner>/<name>（如 wt/alice/unit）。
  - finish.sync=rebase 仅限未推送分支；finish.remote 指定用于撞名检查与提示的远端（缺省检查全部 remote）。
  - begin 在 TODO 执行时绑定工作树；幂等，不重复建树。
  - finish 默认只输出白话摘要，不改主分支；合并必须 --merge --yes（用户明确批准）。
  - 冲突按 groups 归纳，不逐文件询问；--resolve 对应一次选择。
  - 合入后：有发布配置等 release-done 清理；无发布则合并提交完成即清理。
  - 清理默认要求工作树干净且分支已合入；--discard 必须同时 --yes。
  - prune 只清理已合入主干（finish.trunkBranches）且无工作树挂载的本地 <branchPrefix>/* 分支；
    无 --yes 只列候选；远端分支一律不经工具删除（人工 git push --delete）。
  - --branch-only 只删已合入、且没有工作树挂载的遗留分支（必须同时 --yes）。
  - --check-merge 用 git merge-tree 只读预演合并，返回冲突文件。`

function parseArgv(argv) {
  const options = { _: [], allow: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) {
      options._.push(token)
      continue
    }
    const key = token.slice(2)
    if (key === 'allow') {
      const value = argv[index + 1]
      if (value === undefined || value.startsWith('--')) fail('missing_value', '--allow 需要一个路径前缀', '例如：--allow src')
      options.allow.push(value)
      index += 1
      continue
    }
    if (key === 'json' || key === 'yes' || key === 'discard' || key === 'branch-only' || key === 'check-merge' || key === 'merge' || key === 'abort' || key === 'help') {
      options[key] = true
      continue
    }
    if (key === 'no-setup') {
      options.setup = false
      continue
    }
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
      fail('missing_value', `--${key} 需要一个值`, `例如：--${key} <value>`)
    }
    options[key] = value
    index += 1
  }
  return options
}

function resolveWorkspaceOption(options) {
  if (typeof options.workspace === 'string') return canonicalDir(options.workspace)
  return findWorkspace(process.cwd())
}

function printResult(result, json) {
  if (json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
    return
  }
  process.stdout.write(`${formatHuman(result)}\n`)
}

function formatHuman(result) {
  if (Array.isArray(result.worktrees)) {
    if (result.worktrees.length === 0) {
      const lines = [`工作树：0（根目录 ${result.root}）`]
      if (result.warning) lines.push(`提示：${result.warning}`)
      return lines.join('\n')
    }
    const lines = [`工作树：${result.worktrees.length}（根目录 ${result.root}）`]
    for (const item of result.worktrees) {
      const flags = []
      if (item.dirty > 0) flags.push(`dirty=${item.dirty}`)
      if (item.ahead !== null) flags.push(`ahead=${item.ahead}`)
      if (item.behind !== null) flags.push(`behind=${item.behind}`)
      if (item.merged) flags.push('merged')
      if (item.locked) flags.push('locked')
      lines.push(`- ${item.repo}/${item.name}  [${item.branch || 'detached'}]${flags.length ? ` ${flags.join(' ')}` : ''}`)
      lines.push(`  ${item.path}`)
    }
    return lines.join('\n')
  }
  if (result.reused !== undefined || (result.path && result.branch && result.base)) {
    const lines = [
      result.reused ? `工作树已绑定：${result.path}` : `已创建工作树：${result.path}`,
      `  仓库：${result.repo}`,
      `  分支：${result.branch}`,
      `  基线：${result.base}`,
    ]
    if (result.copied && result.copied.length) lines.push(`  已复制：${result.copied.join(', ')}`)
    if (result.warnings && result.warnings.length) lines.push(`  警告：${result.warnings.join('；')}`)
    return lines.join('\n')
  }
  if (result.stage === 'aborted') {
    return `已中止合并：${result.repo}/${result.name}`
  }
  if (result.review && result.stage) {
    const lines = [
      `工作树收尾：${result.repo}/${result.name} → ${result.stage}`,
      `  ${result.review.summary}`,
    ]
    if (result.review.remoteSyncHint) lines.push(`  推送提示：${result.review.remoteSyncHint}`)
    if (result.review.rebaseNote) lines.push(`  说明：${result.review.rebaseNote}`)
    if (result.conflicts && result.conflicts.groups && result.conflicts.groups.length) {
      for (const group of result.conflicts.groups) {
        lines.push(`  [${group.kind}] ${group.files.join(', ')}`)
        lines.push(`    冲突：${group.why}`)
        lines.push(`    建议：${group.suggestion}`)
        lines.push(`    选项：${group.options.join(' / ')}`)
      }
    }
    if (result.resolutions && result.resolutions.length) {
      lines.push(`  已处理：${result.resolutions.map((item) => `${item.file}(${item.status})`).join(', ')}`)
    }
    if (result.merge && result.merge.commit) lines.push(`  合入：${result.merge.target} @ ${result.merge.commit}`)
    if (result.cleanup) {
      lines.push(`  清理：${result.cleanup.trigger}${result.cleanup.removed ? '（已删除）' : result.cleanup.pending ? '（等待发布）' : '（保留）'}`)
    }
    return lines.join('\n')
  }
  if (result.removed === true && result.detail) {
    return `已发布并清理工作树：${result.repo}/${result.name}`
  }
  if (Array.isArray(result.commits)) {
    const lines = [
      `工作树检查：${result.repo}/${result.name} [${result.branch || 'detached'}] ${result.ok ? '通过' : '需处理'}`,
      `  路径：${result.path}`,
      `  未提交：${result.dirtyFiles.length} 个；越界：${result.outOfScope.length} 个`,
    ]
    if (result.outOfScope.length) lines.push(`  越界文件：${result.outOfScope.join(', ')}`)
    if (result.commits.length) lines.push(`  提交：${result.commits.length} 个（${result.commits[0]}）`)
    if (result.diffStat) lines.push(`  diff：${result.diffStat}`)
    if (Array.isArray(result.conflicts)) {
      lines.push(`  合并预演冲突：${result.conflicts.length ? result.conflicts.join(', ') : '无'}`)
    }
    return lines.join('\n')
  }
  if (result.removed) {
    const lines = result.branchOnly
      ? [`已清理遗留分支：${result.branch}`, '  分支删除：是']
      : [`已清理工作树：${result.removed}`, `  分支删除：${result.branchDeleted ? '是' : '否'}`]
    if (result.warnings && result.warnings.length) lines.push(`  警告：${result.warnings.join('；')}`)
    return lines.join('\n')
  }
  if (Array.isArray(result.candidates) && Array.isArray(result.deleted)) {
    const lines = [`分支清理：候选 ${result.candidates.length} 条，已删除 ${result.deleted.length} 条`]
    for (const item of result.candidates) lines.push(`  候选：${item.repo}/${item.branch}（已合入 ${item.trunk}）`)
    for (const item of result.deleted) lines.push(`  已删除：${item.repo}/${item.branch}`)
    for (const item of result.skipped) lines.push(`  保留：${item.repo}/${item.branch}（${item.reason}）`)
    for (const warning of result.warnings) lines.push(`  警告：${warning}`)
    return lines.join('\n')
  }
  return JSON.stringify(result, null, 2)
}

function main() {
  const options = parseArgv(process.argv.slice(2))
  const command = options._[0]
  if (!command || options.help) {
    process.stdout.write(`${HELP}\n`)
    return
  }
  if (command === 'mcp') {
    startMcpServer()
    return
  }
  const workspace = resolveWorkspaceOption(options)
  const json = options.json === true
  let result
  switch (command) {
    case 'create':
      result = createWorktree({
        workspace,
        repo: options.repo,
        name: options.name,
        base: typeof options.base === 'string' ? options.base : 'HEAD',
        setup: options.setup !== false,
      })
      break
    case 'begin':
      result = beginWorktree({
        workspace,
        repo: options.repo,
        name: options.name,
        sessionId: typeof options.session === 'string' ? options.session : 'local',
      })
      break
    case 'list':
      result = listWorktrees({ workspace, repo: options.repo })
      break
    case 'inspect':
      result = inspectWorktree({
        workspace,
        repo: options.repo,
        name: options.name,
        allow: options.allow,
        checkMerge: options['check-merge'] === true,
      })
      break
    case 'finish': {
      const mode = options.abort ? 'propose' : (options.merge ? 'merge' : 'propose')
      if (mode === 'merge' && options.yes !== true) {
        fail('confirm_required', '合并主分支需要用户明确批准', '先展示 review 摘要并询问用户；获批后重跑：finish --merge --yes')
      }
      result = finishWorktree({
        workspace,
        repo: options.repo,
        name: options.name,
        target: typeof options.target === 'string' ? options.target : undefined,
        mode,
        mergeApproved: options.yes === true,
        resolveMode: options.abort ? 'abort' : options.resolve,
        cleanupOverride: typeof options.cleanup === 'string' ? options.cleanup : undefined,
      })
      break
    }
    case 'release-done':
      result = releaseDone({ workspace, repo: options.repo, name: options.name })
      break
    case 'end':
      result = endWorktree({
        workspace,
        repo: options.repo,
        name: options.name,
        sessionId: typeof options.session === 'string' ? options.session : 'local',
      })
      break
    case 'remove':
      result = removeWorktree({
        workspace,
        repo: options.repo,
        name: options.name,
        branchOnly: options['branch-only'] === true,
        discard: options.discard === true,
        yes: options.yes === true,
      })
      break
    case 'doctor':
      result = doctorWorktrees({ workspace })
      break
    case 'prune':
      result = pruneBranches({ workspace, repo: options.repo, yes: options.yes === true })
      break
    default:
      fail('unknown_command', `未知命令：${command}`, '运行 --help 查看可用命令')
  }
  printResult(result, json)
}

const isDirect = (() => {
  if (!process.argv[1]) return false
  try {
    return realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
})()
if (isDirect) {
  try {
    main()
  } catch (error) {
    if (error instanceof WorktreeError) {
      process.stderr.write(`[${error.code}] ${error.message}\n`)
      if (error.next) process.stderr.write(`下一步：${error.next}\n`)
    } else {
      process.stderr.write(`${error && error.stack ? error.stack : error}\n`)
    }
    process.exitCode = 1
  }
}
