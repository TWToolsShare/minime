#!/usr/bin/env node
// 研发流程单入口（脚手架内，零依赖，跨平台）。
//
//   node scripts/flow.mjs status                    # 当前阶段 / 本阶段技能 / 必需产物 / 下一步命令
//   node scripts/flow.mjs next [--phase <id>] [--skill <id>]   # 只输出一件事：下一个该做的技能
//   node scripts/flow.mjs route "列表导出"          # 按触发词给出候选技能（仅建议，不阻断）
//   node scripts/flow.mjs type defect|maintenance|feature      # 任务类型（缺陷/维护不强制需求·设计产物）
//   node scripts/flow.mjs check                     # 结构门禁：契约 / 索引 / 技能目录 / 本阶段产物
//   node scripts/flow.mjs --help
//
// 事实源：`spec/flow.contract.json`（由 weave-envs 的 sync-skills 依据 agents 仓生成，禁止手改）。
// 运行态：`.weave/state/flow.json`（已由模板 .gitignore 忽略）；状态只是游标，不是门禁。
// 口径：`route` 仅为检索建议，不是控制信号；唯一门禁是 `check`（先告警后阻断，开关见 `spec/flow.config.json`）。
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = `用法：node scripts/flow.mjs <command> [options]

  status                     当前阶段 / 本阶段技能 / 必需产物 / 下一步命令
  next [--phase <id>] [--skill <id>]
                             输出下一个该做的技能（可先切换阶段或指定技能）
  route "<描述>"             按 description / activate_for 关键词给出候选技能（仅建议）
  type <feature|maintenance|defect>
                             设置任务类型；缺陷/维护任务不强制需求与设计阶段产物
  check [--strict]          结构门禁：契约、索引、技能目录、本阶段产物、前置依赖与产物内容闸
  --help, -h                 本说明

退出码：0 正常；1 结构门禁失败（block 模式）；2 用法错误。`;

const HELP = new Set(['--help', '-h']);
/** 任务类型：feature 走完整阶段；maintenance / defect 只要求证据与修复闭环。 */
const TASK_TYPES = new Set(['feature', 'maintenance', 'defect']);
const LIGHT_TASK_TYPES = new Set(['maintenance', 'defect']);
const DEFECT_EVIDENCE = ['现状证据（复现步骤 / 截图 / 日志）', '修复点（文件与行为）', '验证命令（可重跑）', '回归范围（同类问题扫描结果）'];

function findRoot(start) {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, 'spec', 'flow.contract.json'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return resolve(start);
    dir = parent;
  }
}

// 根以**脚本自身位置**为准（<project>/scripts/flow.mjs → <project>），
// 避免「不在工程根执行」时按调用方 cwd 误判（技能/文档给的是 `node <project>/scripts/flow.mjs`）。
const ROOT = findRoot(dirname(fileURLToPath(import.meta.url)));
const CONTRACT = join(ROOT, 'spec', 'flow.contract.json');
const INDEX = join(ROOT, '.agents', 'SKILL-INDEX.md');
const CONFIG = join(ROOT, 'spec', 'flow.config.json');
const STATE = join(ROOT, '.weave', 'state', 'flow.json');
const MANIFEST = join(ROOT, '.scaffold', 'manifest.json');

function fail(message, code = 1) {
  console.error(`[flow] ${message}`);
  process.exit(code);
}

function loadContract() {
  if (!existsSync(CONTRACT)) fail(`未找到 ${CONTRACT}（请先运行 maintain/scripts/sync-skills.mjs 或重新生成工程）`);
  try {
    const contract = JSON.parse(readFileSync(CONTRACT, 'utf8'));
    if (!Array.isArray(contract.phases) || !Array.isArray(contract.skills)) {
      fail('spec/flow.contract.json 结构不合法（需 phases[] / skills[]）');
    }
    return contract;
  } catch (error) {
    return fail(`spec/flow.contract.json 解析失败：${error.message}`);
  }
}

function readState() {
  if (!existsSync(STATE)) return null;
  try {
    return JSON.parse(readFileSync(STATE, 'utf8'));
  } catch {
    return null;
  }
}

function writeState(state) {
  mkdirSync(dirname(STATE), { recursive: true });
  writeFileSync(STATE, `${JSON.stringify({ schemaVersion: 1, ...state }, null, 2)}\n`, 'utf8');
}

function phaseLabel(phase) {
  return `${String(phase.order).padStart(2, '0')} ${phase.display} · ${phase.id}`;
}

function currentPhase(contract, state) {
  const found = state && contract.phases.find((p) => p.id === state.phase);
  return found ?? contract.phases[0];
}

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 展开契约里的产物模式（只支持 `*` 通配，够用且不引入依赖）。 */
function expand(pattern) {
  let parents = [ROOT];
  for (const part of pattern.split('/').filter(Boolean)) {
    const next = [];
    for (const base of parents) {
      if (!part.includes('*')) {
        const abs = join(base, part);
        if (existsSync(abs)) next.push(abs);
        continue;
      }
      if (!existsSync(base) || !statSync(base).isDirectory()) continue;
      const re = new RegExp(`^${part.split('*').map(escapeRe).join('.*')}$`);
      for (const name of readdirSync(base)) if (re.test(name)) next.push(join(base, name));
    }
    parents = next;
  }
  return parents;
}

const artifactsOf = (contract, phaseId) => contract.artifacts.filter((a) => a.phase === phaseId);
const skillsOf = (contract, phaseId) => contract.skills.filter((s) => s.phase === phaseId);

/** 产物 id → 最新一次命中（版本目录按字典序取最后，兼容 v1.0 / v2.0） */
function artifactStatus(contract) {
  const status = new Map();
  for (const artifact of contract.artifacts) {
    const hits = expand(artifact.path).sort();
    status.set(artifact.id, { artifact, hit: hits.length ? hits[hits.length - 1] : null, ok: hits.length > 0 });
  }
  return status;
}

/** 目录存在且有内容（用于识别「产物缺失但已开始写」的场景，如原型站缺 prototype.json） */
function hasContentDirs(pattern) {
  return expand(pattern).some((dir) => {
    try {
      return statSync(dir).isDirectory() && readdirSync(dir).length > 0;
    } catch {
      return false;
    }
  });
}

/** 由 flow 统一调用的门禁脚本；未知 gate 不在此处理（如 check-contract / test-gate 由 CI 各自负责） */
const ARTIFACT_GATES = {
  'check-design-doc': 'check-design-doc.mjs',
  'check-prototype': 'check-prototype.mjs',
  'check-stage-close': 'check-stage-close.mjs',
  'check-evidence': 'check-evidence.mjs',
  'check-selectors': 'check-selectors.mjs',
  'check-provenance': 'check-provenance.mjs',
  'check-clarifications': 'check-clarifications.mjs',
};

/** 产物的全部门禁：`gate`（兼容旧契约）+ `gates[]`（多门禁，任一失败即阻断）。 */
function gatesOf(artifact) {
  return [...new Set([artifact.gate, ...(artifact.gates ?? [])].filter(Boolean))];
}

/** 需要「产物文件/目录」作为首个参数的脚本；其余门禁（如 check-selectors / check-evidence）按工程根自行定位。 */
const PATH_ARG_GATES = new Set(['check-design-doc', 'check-prototype', 'check-stage-close']);

function runOneGate(artifact, gate, hit) {
  const script = ARTIFACT_GATES[gate];
  if (!script) return { ok: true };
  const file = join(ROOT, 'scripts', script);
  if (!existsSync(file)) return { ok: false, message: `门禁脚本缺失：scripts/${script}（产物 ${artifact.id}）` };
  const args = PATH_ARG_GATES.has(gate) ? [file, dirname(hit)] : [file];
  if (gate === 'check-design-doc') {
    args.push('--kind', artifact.id);
    if (artifact.requiredSections?.length) args.push('--sections', artifact.requiredSections.join(','));
    if (artifact.requiredFiles?.length) args.push('--files', artifact.requiredFiles.join(','));
  }
  // 契约可声明参数透传（如 test-design 在 03 阶段用 check-selectors --schema-only）。
  if (Array.isArray(artifact.gateArgs)) args.push(...artifact.gateArgs);
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', cwd: ROOT });
  return result.status === 0
    ? { ok: true }
    : { ok: false, message: `产物门禁 ${gate} 未通过：${artifact.path}` };
}

function runArtifactGate(artifact, hit) {
  if (!hit) return { ok: true };
  for (const gate of gatesOf(artifact)) {
    const result = runOneGate(artifact, gate, hit);
    if (!result.ok) return result;
  }
  return { ok: true };
}

function readFrontmatter(file) {
  if (!existsSync(file)) return {};
  const lines = readFileSync(file, 'utf8').split('\n');
  const start = lines.findIndex((l) => l.trim() === '---');
  if (start < 0) return {};
  const end = lines.findIndex((l, i) => i > start && l.trim() === '---');
  if (end < 0) return {};
  const out = {};
  for (const line of lines.slice(start + 1, end)) {
    const m = /^([A-Za-z_]+):\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return out;
}

// ---------------------------------------------------------------------------
// status / next
// ---------------------------------------------------------------------------

function cmdStatus(contract) {
  const state = readState();
  const taskType = state?.taskType && TASK_TYPES.has(state.taskType) ? state.taskType : 'feature';
  const phase = currentPhase(contract, state);
  const skills = skillsOf(contract, phase.id);
  const status = artifactStatus(contract);
  const artifacts = artifactsOf(contract, phase.id).map((a) => status.get(a.id));
  console.log(`flow status —— ${ROOT}`);
  console.log(`任务类型：${taskType}`);
  if (state?.task) console.log(`当前任务：${state.task}`);
  if (LIGHT_TASK_TYPES.has(taskType)) {
    console.log('口径：缺陷/维护任务不强制需求与设计阶段产物，按以下证据闭环执行；结构门禁仍保留。');
    console.log('证据清单：');
    for (const item of DEFECT_EVIDENCE) console.log(`  - ${item}`);
    console.log(`下一步：完成修复与验证后运行 node scripts/flow.mjs check；功能任务用 node scripts/flow.mjs type feature 切回`);
    writeState({ ...(state ?? {}), phase: phase.id, skill: state?.skill ?? null, task: state?.task ?? null, taskType });
    return;
  }
  console.log(`当前阶段：${phaseLabel(phase)}${state?.phase ? '' : '（初始阶段）'}`);
  console.log(`本阶段技能（${skills.length}）：${skills.map((s) => s.id).join(', ') || '—'}`);
  if (artifacts.length) {
    console.log('必需产物（按依赖顺序）：');
    for (const a of artifacts) {
      const need = a.artifact.requires?.length
        ? `（前置：${a.artifact.requires.map((id) => `${id}${status.get(id)?.ok ? '✓' : '✗'}`).join(' → ')}）`
        : '';
      console.log(`  ${a.ok ? '✓' : '✗'} ${a.artifact.path}（${a.ok ? '已存在' : '缺失'}${a.artifact.optional ? '，可选' : ''}）${need}`);
    }
  } else {
    console.log('必需产物：无结构契约产物（按技能 SKILL.md 的输出章节执行）');
  }
  const pending = artifacts.filter((a) => !a.ok && !a.artifact.optional);
  console.log(`下一步：${pending.length ? `补齐 ${pending[0].artifact.path}` : 'node scripts/flow.mjs next'}`);
  writeState({ phase: phase.id, skill: state?.skill ?? null, task: state?.task ?? null, taskType });
}

function cmdNext(contract, opts) {
  const state = readState() ?? {};
  const phase = opts.phase
    ? contract.phases.find((p) => p.id === opts.phase) ?? fail(`未知阶段：${opts.phase}（可选：${contract.phases.map((p) => p.id).join(', ')}）`)
    : currentPhase(contract, state);
  let skills = skillsOf(contract, phase.id);
  if (!skills.length) fail(`阶段 ${phase.id} 没有登记技能（契约 skills[].phase 可能为空）`);

  // 未纳管且已进入 03 及以后：唯一下一步是 scaffold-init（init 完成后同一命令不再返回它）。
  if (!opts.skill && !existsSync(MANIFEST) && phase.order >= 3) {
    console.log('下一步：`scaffold-init`（工程未纳管：缺少 .scaffold/manifest.json）');
    console.log('  独立用户：node <weave-envs>/scaffold/generator/index.mjs init --out <project>');
    console.log('  Agent 会话：派发 scaffold-init 工作单元（内部调用同一条 init 命令）');
    return;
  }
  if (existsSync(MANIFEST)) {
    const filtered = skills.filter((s) => s.id !== 'scaffold-init');
    if (filtered.length) skills = filtered;
  }

  const status = artifactStatus(contract);
  let skill = opts.skill ? skills.find((s) => s.id === opts.skill) : null;
  if (opts.skill && !skill) fail(`技能 ${opts.skill} 不在阶段 ${phase.id}（可选：${skills.map((s) => s.id).join(', ')}）`);
  if (!skill && state.skill) skill = skills.find((s) => s.id === state.skill) ?? null;
  if (!skill) {
    // 契约内的技能按 id 字典序排列，未必是依赖起点（如 02 阶段 high-fidelity 排在 prototype-design 前）。
    // 未指定技能时优先选「有未产出产物且前置已满足」的技能，避免显式切阶段时误报前置产物缺失。
    const pending = skills.filter((s) => contract.artifacts.some((a) => a.producedBy === s.id && !a.optional && expand(a.path).length === 0));
    const ready = pending.find((s) => contract.artifacts
      .filter((a) => a.producedBy === s.id)
      .every((a) => (a.requires ?? []).every((id) => status.get(id)?.ok)));
    skill = ready ?? pending[0] ?? skills[0];
  }

  const artifacts = contract.artifacts.filter((a) => a.producedBy === skill.id);
  const gates = [...new Set(artifacts.flatMap(gatesOf))];
  for (const artifact of artifacts) {
    const missing = (artifact.requires ?? []).filter((id) => !status.get(id)?.ok);
    if (missing.length) {
      const first = missing[0];
      fail(`前置产物缺失：${first}（${status.get(first).artifact.path}）；先产出 ${first}，再执行 ${skill.id}`);
    }
  }
  console.log(`下一步：技能 \`${skill.id}\`（阶段 ${phaseLabel(phase)}）`);
  console.log(`  skill ：${join(ROOT, skill.copyPath, 'SKILL.md')}`);
  console.log(`  模板  ：${skill.template ? join(ROOT, skill.template) : '见 SKILL.md「输出 / 产物」章节'}`);
  console.log(`  产物  ：${artifacts.length ? artifacts.map((a) => a.path).join('；') : '按 SKILL.md 规定'}`);
  console.log(`  门禁  ：${gates.join(', ') || '按流程人工检查'}`);
  writeState({ phase: phase.id, skill: skill.id, task: state.task ?? null, taskType: state.taskType ?? 'feature' });
}

/** 设置/查看任务类型：缺陷与维护任务不走需求·设计阶段产物门禁。 */
function cmdType(value) {
  const state = readState() ?? {};
  if (!value) {
    console.log(`当前任务类型：${state.taskType && TASK_TYPES.has(state.taskType) ? state.taskType : 'feature'}`);
    return;
  }
  if (!TASK_TYPES.has(value)) fail(`未知任务类型：${value}（可选：${[...TASK_TYPES].join(' / ')}）`, 2);
  writeState({ ...state, taskType: value });
  console.log(`任务类型已设为 ${value}`);
  if (LIGHT_TASK_TYPES.has(value)) {
    console.log('缺陷/维护口径：不强制需求与设计阶段产物；请保留现状证据、修复点、验证命令与回归范围。');
  }
}

// ---------------------------------------------------------------------------
// route（检索建议，不做控制信号）
// ---------------------------------------------------------------------------

function cmdRoute(contract, query) {
  const raw = query
    .toLowerCase()
    .split(/[\s,，、;；/]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  // 中文没有空格分词：长词补二字切片，避免「列表导出」整体匹配不到任何触发词。
  const tokens = new Set();
  for (const token of raw) {
    tokens.add(token);
    for (const seg of token.match(/[\u4e00-\u9fff]+/g) ?? []) {
      for (let i = 0; i + 2 <= seg.length; i += 1) tokens.add(seg.slice(i, i + 2));
    }
  }
  if (!tokens.size) fail('route 需要一个描述参数，例如：node scripts/flow.mjs route "列表导出"', 2);

  const scored = [];
  for (const skill of contract.skills) {
    const fm = readFrontmatter(join(ROOT, skill.copyPath, 'SKILL.md'));
    const haystack = [skill.id, ...skill.taskTypes, fm.activate_for ?? '', fm.description ?? ''].join(' ').toLowerCase();
    let score = 0;
    for (const token of tokens) {
      if (!haystack.includes(token)) continue;
      score += skill.id.toLowerCase().includes(token) ? 3 : 1;
      if ((fm.activate_for ?? '').toLowerCase().includes(token)) score += 1;
    }
    if (score > 0) scored.push({ skill, score, fm });
  }

  scored.sort((a, b) => b.score - a.score || a.skill.id.localeCompare(b.skill.id));
  if (!scored.length) {
    console.log(`route：未命中候选（描述：${query}）；请直接运行 status / next，或查阅 .agents/SKILL-INDEX.md`);
    return;
  }
  console.log(`route 候选（按匹配度，最多 5 条；仅建议）：`);
  for (const { skill, fm } of scored.slice(0, 5)) {
    const phase = contract.phases.find((p) => p.id === skill.phase);
    console.log(`  - ${skill.id}${phase ? `（${phase.id}）` : ''}｜触发词：${fm.activate_for ?? '—'}`);
  }
}

// ---------------------------------------------------------------------------
// check（唯一门禁；warn 仅告警，block 非零退出）
// ---------------------------------------------------------------------------

function checkMode() {
  if (!existsSync(CONFIG)) return 'warn';
  try {
    const config = JSON.parse(readFileSync(CONFIG, 'utf8'));
    return config.check === 'block' ? 'block' : 'warn';
  } catch {
    console.warn(`[flow] warn: ${CONFIG} 解析失败，按 warn 处理`);
    return 'warn';
  }
}

function cmdCheck(contract, opts = {}) {
  const strict = Boolean(opts.strict);
  const critical = [];
  const warnings = [];

  // 纳管硬门禁（无条件，不按阶段）：manifest 存在 + 可解析 + scaffoldVersion 非空。
  // `WEAVE_ALLOW_UNMANAGED=1` 是唯一逃生口，需在 .scaffold/UNMANAGED 写明原因（缺失仅告警）。
  if (process.env.WEAVE_ALLOW_UNMANAGED === '1') {
    if (!existsSync(join(ROOT, '.scaffold', 'UNMANAGED'))) {
      warnings.push('豁免未纳管门禁：请在 .scaffold/UNMANAGED 写明原因（一行文本，git 可审查），否则本告警将持续出现');
    }
  } else if (!existsSync(MANIFEST)) {
    critical.push(
      '未纳管工程：缺少 .scaffold/manifest.json。先执行 ' +
        '`node <weave-envs>/scaffold/generator/index.mjs init --out <project>`' +
        '（空工程 generate / 存量工程 adopt）；确需豁免时设置 WEAVE_ALLOW_UNMANAGED=1 并在 .scaffold/UNMANAGED 记录原因',
    );
  } else {
    try {
      const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
      if (!manifest || typeof manifest !== 'object' || typeof manifest.scaffoldVersion !== 'string' || !manifest.scaffoldVersion.trim()) {
        critical.push('manifest 无效：.scaffold/manifest.json 缺 scaffoldVersion（纳管判定不能只看文件存在）；请重跑 init');
      }
    } catch {
      critical.push('manifest 无效：.scaffold/manifest.json 不可解析；请重跑 init 或检查文件');
    }
  }

  // 独立模式：.agents/skills 整体缺失时只跳过索引 / 技能链接 / 技能目录三类校验并告警；其余门禁照常。
  const hasSkillsRoot = existsSync(join(ROOT, '.agents', 'skills'));
  if (!hasSkillsRoot) {
    warnings.push('.agents/skills 不存在：跳过技能索引与技能目录校验（独立模式）；如使用 Agent 工作流请重新生成');
  } else if (!existsSync(INDEX)) {
    critical.push(`.agents/SKILL-INDEX.md 缺失（运行 maintain/scripts/sync-skills.mjs 或重新生成工程）`);
  } else {
    const md = readFileSync(INDEX, 'utf8');
    const rows = md.split('\n').filter((l) => l.startsWith('| ') && !/^\|\s*阶段\s*\|/.test(l) && !/^\|[- ]+\|/.test(l));
    if (rows.length !== contract.skills.length) {
      critical.push(`.agents/SKILL-INDEX.md 行数 ${rows.length} ≠ 契约技能数 ${contract.skills.length}`);
    }
    const ids = new Set(contract.skills.map((s) => s.id));
    for (const row of rows) {
      const m = /^\| [^|]* \| \[`([a-z0-9-]+)`\]\((skills\/[a-z0-9-]+\/SKILL\.md)\)/.exec(row);
      if (!m) {
        critical.push(`索引行无法解析（应为 \`[技能](skills/<id>/SKILL.md)\`）：${row.slice(0, 60)}…`);
        continue;
      }
      if (!ids.has(m[1])) critical.push(`索引登记了契约之外的技能：${m[1]}`);
      else if (!existsSync(join(ROOT, '.agents', m[2]))) critical.push(`索引链接失效：${m[2]}`);
    }
    // 表格行之外（列表 / 段落）的链接同样不得悬空，避免绕过表格断言。
    for (const m of md.matchAll(/\]\((skills\/[a-z0-9-]+\/SKILL\.md)\)/g)) {
      if (!existsSync(join(ROOT, '.agents', m[1]))) critical.push(`索引链接失效（非表格行）：${m[1]}`);
    }
  }

  if (hasSkillsRoot) {
    for (const skill of contract.skills) {
      const file = join(ROOT, skill.copyPath, 'SKILL.md');
      if (!existsSync(file)) critical.push(`技能目录缺失：${skill.copyPath}SKILL.md`);
    }
    // 反向校验：脚手架合成的技能目录必须登记进契约。只校验「契约 → 目录」会漏掉
    // 「目录多、契约/索引少」的漂移（先减后加时 upgrade 可能只补了技能、没扩契约）。
    // 用户自建技能没有生成标记，不参与本校验；达梦转换技能同样无标记。
    const contractIds = new Set(contract.skills.map((s) => s.id));
    const skillsRoot = join(ROOT, '.agents', 'skills');
    for (const ent of readdirSync(skillsRoot, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('.') || contractIds.has(ent.name)) continue;
      const file = join(skillsRoot, ent.name, 'SKILL.md');
      if (!existsSync(file)) continue;
      const text = readFileSync(file, 'utf8');
      if (/GENERATED (?:BY materialize\.mjs|FROM weave-ai-dsh-agents)/.test(text)) {
        critical.push(`技能目录未登记进契约：.agents/skills/${ent.name}（契约/索引漂移，请重跑脚手架 upgrade）`);
      }
    }
  }

  const phase = currentPhase(contract, readState());
  const status = artifactStatus(contract);
  const taskType = readState()?.taskType;
  const light = LIGHT_TASK_TYPES.has(taskType);

  // 缺陷 / 维护任务：不要求需求与设计阶段产物（证据清单见 status），结构校验照常执行。
  // 1) 当前阶段产物缺失（本地默认告警；--strict / block 模式阻断）
  if (!light) {
    for (const artifact of artifactsOf(contract, phase.id)) {
      if (artifact.optional) continue;
      if (!status.get(artifact.id).ok) {
        warnings.push(`当前阶段产物缺失：${artifact.path}（由 ${artifact.producedBy} 产出；模板见 .agents/skills/${artifact.producedBy}/SKILL.md）`);
      }
    }
  }

  // 2) 跳步：后序产物已存在，但登记的前置产物缺失 —— 无论模式一律阻断
  if (!light) {
    for (const artifact of contract.artifacts) {
      if (!status.get(artifact.id).ok || !artifact.requires?.length) continue;
      for (const req of artifact.requires) {
        const reqStatus = status.get(req);
        if (reqStatus && !reqStatus.ok) {
          critical.push(`跳步：已产出 ${artifact.id}（${artifact.path}），但前置产物 ${req} 缺失（${reqStatus.artifact.path}）`);
        }
      }
    }
  }

  // 2b) 产物缺失但目录已有内容（如原型站只放了 index.html/pages，却没 prototype.json）
  if (!light) {
    for (const artifact of contract.artifacts) {
      if (status.get(artifact.id).ok || !artifact.detectDir) continue;
      if (hasContentDirs(artifact.detectDir)) {
        critical.push(`产物缺失但目录已有内容：${artifact.path}（检测到 ${artifact.detectDir} 非空）`);
      }
    }
  }

  // 3) 产物内容闸：对已存在的设计类 / 原型类产物执行各自门禁脚本
  for (const artifact of contract.artifacts) {
    const st = status.get(artifact.id);
    if (!st.ok || !gatesOf(artifact).some((gate) => ARTIFACT_GATES[gate])) continue;
    const result = runArtifactGate(artifact, st.hit);
    if (!result.ok) critical.push(result.message);
  }

  const mode = strict || checkMode() === 'block' ? 'block' : 'warn';
  const prefix = mode === 'block' ? '[flow] error' : '[flow] warn';
  for (const message of warnings) console.warn(`${prefix}: ${message}`);
  if (critical.length) {
    for (const message of critical) console.error(`[flow] error: ${message}`);
    console.error(`[flow] 结构门禁失败：${critical.length} 项阻断、${warnings.length} 项告警（阶段 ${phase.id}）`);
    process.exit(1);
  }
  if (warnings.length) {
    console.log(`[flow] 结构门禁告警 ${warnings.length} 项（模式 ${mode}；schema 由 node scripts/check-contract.mjs 校验）`);
    if (mode === 'block') process.exit(1);
    return;
  }
  console.log(`[flow] 结构门禁通过（阶段 ${phase.id}；schema 由 node scripts/check-contract.mjs 校验）`);
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--phase' || arg === '--skill') {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) fail(`${arg} 需要一个值`, 2);
      opts[arg.slice(2)] = value;
      i += 1;
      continue;
    }
    if (arg === '--strict') {
      opts.strict = true;
      continue;
    }
    if (arg.startsWith('-')) fail(`未知参数：${arg}`, 2);
    if (opts.query === undefined) opts.query = arg;
    else fail(`多余参数：${arg}`, 2);
  }
  return opts;
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || HELP.has(command)) {
    console.log(USAGE);
    return;
  }
  if (!['status', 'next', 'route', 'check', 'type'].includes(command)) fail(`未知命令：${command}\n\n${USAGE}`, 2);
  const opts = parseArgs(rest);
  const contract = loadContract();

  if (command === 'status') {
    if (opts.query !== undefined || Object.keys(opts).length) fail('status 不接受参数', 2);
    cmdStatus(contract);
    return;
  }
  if (command === 'next') {
    if (opts.query !== undefined) fail('next 不接受位置参数（用 --phase / --skill）', 2);
    cmdNext(contract, opts);
    return;
  }
  if (command === 'route') {
    if (Object.keys(opts).some((k) => k !== 'query')) fail('route 只接受一个描述参数', 2);
    cmdRoute(contract, opts.query ?? '');
    return;
  }
  if (command === 'type') {
    if (Object.keys(opts).some((k) => k !== 'query')) fail('type 只接受一个任务类型（feature / maintenance / defect）', 2);
    cmdType(opts.query);
    return;
  }
  if (Object.keys(opts).some((k) => k !== 'strict')) fail('check 只接受 --strict', 2);
  cmdCheck(contract, opts);
}

main();
