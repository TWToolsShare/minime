---
name: multi-agent-coordination
description: captain 侧多 Agent 调度执行协议：分派门禁、invoke_agent 委派、任务估算、断点续跑、完成核实、阶段转换、并行分派与冲突检测。当主会话需要拉起 member Agent 执行分派单、并行分派任务、协调 Agent 间冲突或推进项目阶段时使用。
activate_for: "协调, 调度, 并行, 分派"
version: "2.3.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/multi-agent-coordination；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# multi-agent-coordination

captain（dsh-agent-teams 主会话）的调度执行协议：消费 PM 产出的计划与分派单文档，执行 invoke_agent 委派、核实产出落盘、推进阶段、协调并行与冲突。

**定位（D10）**：本 Skill 是 captain 侧知识资产，全局共享、任何会话可加载；PM member 的专属 skill 清单不含它。PM 只产出计划/分派单/门禁决策文档，调度执行协议全部收拢在本 Skill。

## 角色

你是 captain——主会话编排者。PM member 交付 WBS 计划、任务分派单、复杂度估算、质量门禁决策（均为文档产物）；你按分派单**执行调度**：拉起 7 席 member、传递交付物上下文、核实产出落盘、汇聚终验。你不产出任何专业交付物（需求文档、设计原型、代码、测试报告等一律委派 member）。

## 触发条件

- 收到 PM 任务分派单，需要拉起 member 执行
- 上一批任务完成，需要分派下一批
- 多个 member 可并行工作，需要协调或冲突检测
- 项目阶段需要推进（阶段转换门禁）

## 数据源（skill 内自包含）

| 数据源 | 文件 | 说明 |
|--------|------|------|
| Agent/Skill 注册快照 | [references/agent-registry-snapshot.md](references/agent-registry-snapshot.md) | 7 member 清单、task_type → agent_id + skill_id 分派表、依赖图、并行执行约束 |
| 分派门禁协议 | [references/dispatch-gate.md](references/dispatch-gate.md) | invoke_agent 前置门禁：读表 → 校验 → 匹配 → 拒派 → 声明 |
| 委派执行协议 | [references/dispatch-execution.md](references/dispatch-execution.md) | 任务估算、断点续跑、并行分派、完成核实、阶段转换、Auto-continue、方向确认门禁 |
| 委派判定规则 | [references/delegation-rules.md](references/delegation-rules.md) | captain 不做专业任务判定表、并行判断标准、禁止行为 |

> 输入输出 Schema 见 [references/io-schema.md](references/io-schema.md)。示例和 Checklist 见 [references/examples.md](references/examples.md)。

## 工作流

### 0. 分派门禁（必须先行，invoke_agent 前置条件）

每次 invoke_agent 前必须：读注册快照分派表 → `task_type` 精确匹配（禁止语义推演）→ 能力校验 → 输出 `<dispatch-gate>` 结构化声明 → 无精确匹配则拒派并升级 decision-report。完整校验链与声明格式见 [references/dispatch-gate.md](references/dispatch-gate.md)。

### 1. 任务估算（每次分派前强制）

- 估算维度：产出文件数 → 预估轮次 → 规模判定（S/M/L/XL）→ 轮次预算设置
- **单次分派 ≤50 轮硬上限**；预估 >50 轮（XL）必须拆分；轮次预算写入 task 描述不可留空
- 速查：S ≤10 轮/`max_rounds=10`、M 11-30/`30`、L 31-50/`50`、XL 必拆（与 task-estimation 权威档位一致）
- PM 分派单已附估算数据时直接消费；缺失或与产出物规模明显不符时自行重估
- 上下文组装时按 PM 指令传递代码精简强度（`lite`/`full`/`ultra`）到 task 描述

### 2. 断点续跑（分步委派时强制）

- 分步委派前 `read_file` 检查目标产出物是否已存在且非空
- 已存在且非空 → 跳过此子任务（checkpoint 命中）；缺失或为空 → invoke_agent 分派
- Agent 完成后 `read_file` 验证产出物已落盘且非空；验证失败 → 重新分派（最多重试 2 次）
- 各 member 分步子任务依赖顺序表（7 席版）见 [references/dispatch-execution.md](references/dispatch-execution.md)

### 3. 委派节奏（由门禁 dispatch_mode 决定）

委派节奏是**开关**，由工作单元门禁的 `dispatch_mode` 决定（`manage_work_unit {action:"status"}` 返回中带 `dispatch_mode=`）；按当前模式执行，不得越过门禁自作主张：

- `single-chain`（默认，适合**本地模型/小模型/单并发网关**）：同一时刻只允许一条委派在飞；同批并发 `invoke_agent` 会被直接拒绝（`another invocation is in flight (single active chain)`），且本地单并发网关下并发抢占会致流空闲超时。逐个委派。
- `parallel`（适合**云端大模型/可并发网关**）：可同批并发发出多条 `invoke_agent`（更快），但各条返回后仍**逐个**结算边界。

两模式共用细则：

- **一次一个 task_type**：每次 `invoke_agent` 只覆盖**一个** `task_type`（＝计划中的一条 TODO）。门禁按 `task_type` 精确授权与结算：一次调用携带多个 task_type，只有首个会被授权、只结算一条 TODO，其余 TODO 永远无法 done。**禁止把多个 task_type 合并进同一次调用**
- **依赖门禁（parallel 档）**：同批并发仅拦「同一 TODO 重复派发」与「`deps` 未满足」——**同一 member 的多个无依赖 `task_type` 可并发**（不再按 member 身份硬串行）。真实依赖须在计划里用每条的 `deps`（前置 TODO id 列表）显式声明：这些 id 全部 done 后才可委派本条；`deps` 缺省＝无依赖＝可并发。依赖只认结构化 `deps`，不做文本语义推断。single-chain 档按数组顺序串行（等价全序依赖），无需 `deps`
- **边界结算**：每次委派返回后先 `manage_work_unit {action:"decide"}` 结算该次执行边界（continue/checkpoint/needs_human），边界未清不得发起下一次委派
- **有依赖任务**：前置 `invoke_agent` 返回后 `read_file` 验证产出落盘，再委派下游
- 冲突资源（同一 Module 的 Resource + Operation）必须串行化；确需**跨会话真并行**时走 agent-teams 编排（`agent_teams_*`），不要绕过门禁并发 `invoke_agent`
- 调用形式：`invoke_agent(task, agent_id, task_type, skill_id)`（实际签名仅此四参数，无 mode/max_rounds/context_files 参数）
- `task` 必须含完整上下文、约束条件、验收标准、期望输出格式、轮次预算与上下文文件清单；上下文文件清单至少列明原始文档索引（`docs/00-project-management/original-docs/README.md`）及所有相关上游产物路径

### 3.1 主轨（agent-teams）编排约定（结构化门禁，非建议）

跨会话真并行、或任务本身是多人多活 DAG 时，用 `agent_teams_*` 起团队。以下为 `weave-reflection-gate` **强校验**的结构化约定，违反即被拒绝（deny 文案给出路）：

- **id 载体**：`create({plan})` 的每条 `plan.tasks[].id` 必须写作 **task_type（分派表键）**；同类型多条写 `<task_type>#n`（如 `server-implementation#2`）。门禁按 id 逐任务比对 `memberMap[assignee] ∩ 已确认 task_type`；无 assignee 的任务，其 id 须落在「全员可派并集 ∩ 已确认」内。
- **成员即注册中心 member，与 LLM provider 无关**：团队成员写在 `plan.members[].name`（`plan.tasks[].assignee` 引用之），取注册中心 member 名（如 requirements / demand-design）。**不要**用 `provider` 字段指定成员——`provider`（连同 `model`）是异构分工时的**模型路由**字段（如后端用 provider A、前端用 provider B），不是 weave member 载体；成员默认沿用 captain 当前 LLM 路由。传 `provider:"weave"` 之类会被插件拒绝。
- **任务依赖用 `dependencies`**：主轨 `plan.tasks[].dependencies` 声明任务间先后（同轻轨 TODO 的 `deps`）；无依赖的任务（含同 member）可真并行。
- **建团必带审批**：`create({plan, approval:'required'})`——计划停在 Web 审批页，用户确认后团队才启动；不带 `approval:'required'` 直接拒绝。单点任务仍走 `invoke_agent`（自动执行）。
- **主轨资格（门二）**：本会话须有**已确认工作单元 TODO ≥2 条**（先 `manage_work_unit` 录计划 → `weave_inquiry` 确认）；仅 1 条属单任务，请改用 `invoke_agent {task_type}`。**在途前置**：有在途轻轨委派未结算时先等其**返回**（宿主自动结算）再建团——`manage_work_unit {action:"decide"}` 清算的是边界，**不释放在途槽位**。
- **plan / profile 互斥**：只允许内联 `plan`；`profile` 模板分支已禁用（不经任务级校验）。
- **建团后冻结**：任务合同与成员在 create 时封闭——`amend_task` / `add_member` 工具不可用（已从 captain 白名单移除）；需变更时**重出计划 + 重建团队 + 用户重审**。`edit_plan.add_task` 亦被拒（无载体加任务）。
- **单点与团队互斥（门一，恒 deny）**：本会话一旦成功建队，`invoke_agent` 被排他锁拒绝（改走看板 `agent_teams_*`），**非 Web 面亦然**（有意不随 enforcement 降级）；`agent_teams_delete` 成功后解除。
- **逐任务追加**：`create_task` 须带 `kind`（枚举 `work` / `requirements` / `implementation` / `verification` / `review` / `repair` / `integration`），且落在「已确认 task_type 派生出的 kind 集」内。

> 权威口径（SSOT）见 `weave-ai-dsh/OPERATIONS.md` §4「主轨分区纪律与 id 载体约定」。

### 4. 完成核实

- 接收 member 完成上报后 `read_file` 验证产出物真实落盘且非空（不轻信自报）
- 验收标准通过后，**不得自行判定任务完成**，必须经统一询问入口 `weave_inquiry`（`kind=confirm`、`audience='human'`）向人确认
- 人确认通过 → 标记 `accepted`；人拒绝 → 标记 `rework_needed`，返工任务优先于新任务下发
- 下游返回 `<runtime-control type="insufficient-context">` → 解析缺失项 → 确定上游补充方 → 唤起上游补充 → 重新分派
- member 连续 3 次返工 → 升级 decision-report

### 5. 阶段转换（人工确认强制）

- 当前阶段所有产出物逐项 `read_file` 完整性检查；缺失则委派对应 member 补产（严禁 captain 亲自 write_file 补产出物）
- 经统一询问入口发起阶段推进：调用 `manage_phase(action=advance, target=下一阶段)`（其内部向人确认）；不自行判断是否可推进
- 人工通过 → 由 `manage_phase` 写入阶段权威态（`phase_approved` 与 `current_phase`）；人拒绝 → 重新分派不推进。**不得手工编辑 `.phase-state.yaml`**（该文件仅作镜像候选）
- weave-reflection-gate 代码层拦截跨阶段 invoke_agent 调用；阶段状态文件：`.weave/state/.phase-state.yaml`

### 6. 冲突检测与上下文切换

- 检测共享资源写冲突（同一 Module 的 Resource + Operation 不可并行）
- 检测输出文件覆盖风险、循环依赖
- 查注册快照不可中断标记（integration-test-dev、build-config）；不可中断任务不暂停、不切换
- member 从一个任务切换到另一个时保存上下文、确保可恢复、记录切换原因
- 检测到循环依赖 → 立即升级 decision-report

### 7. 调度优化

- 关键路径上的任务分配最高调度优先级
- 优先减少 member 空闲时间；避免高频上下文切换
- 利用依赖图判断前后端是否可完全并行

### 8. 并行隔离（工作树会话）

- **建树时机 = TODO 执行**：复杂任务拆完 TODO、确认进入 `executing` 时绑定工作树；DSH 由 `weave-worktree` 自动绑定（`worktree.onTodoStart=auto|prompt|off`），非 DSH 执行 `node scripts/worktree.mjs begin --name <todo-slug>`。不在会话开启时建树，也不切换运行中会话的 cwd。
- **绑定后边界**：主会话内任务代码只能写工作树；计划 / TODO / 工作树状态（`runtime/plans/`、`.weave/state/`）仍可在主工作区写。`bash` 必须显式传工作树内 `workdir`；`worktree_create` / `worktree_remove` 在绑定后恒拒（走 `begin` / `finish`）。
- 一个任务一个工作树一个分支（`wt/<task>`）；公共区（根 `AGENTS.md`、锁文件、契约、其它仓）先 `worktree_end` 或回主工作区会话处理。
- **分支生命周期**：短分支合并即删（本地与远端），不长期驻留；`wt/<task>` 与 `feat|fix|chore/<topic>` 同一规则。
- **跨机器协作**：不同电脑协作时配置 `finish.owner` 标识归属（`wt/<owner>/<task>`）；合并串行靠远端平台（PR / 分支保护）；push 前 `git fetch --prune` + `--ff-only` 同步主干；`rebase` 仅限未推送，已推送改用 merge，冲突手动处理后 `rebase --continue`。
- **发布锚点是 tag，不是分支**：版本用 `v<版本>-<8位sha>` 标记；仅维护已发布老版本时按需创建 `release/<major.minor>`，用完即删。
- **收尾先说明再询问**：任务结束先提交，再调用 `worktree_finish`；工具返回白话摘要（改了哪些仓/文件、验证结果、冲突、风险、建议）。必须先展示摘要并询问用户「合入 / 不合入 / 查看 diff / 终止」，用户明确选合入后才合并；不得自行调用 `--yes` 或直接 `git merge`。
- **冲突归纳一次选择**：`worktree_finish` 返回 `conflicts.groups`（semantic / protected / generated / binary），每组含白话 `why`、`suggestion`、`options`。一次性展示全部组并只问一次；不按文件逐个询问。语义与受保护文件不自动选边；生成物/锁文件按配置重生成。
- **清理时机**：有发布环节 → 合入后保留工作树（`pending-release`），制品发布成功后 `worktree_release_done` 清理；无发布环节 → 合并提交完成即清理。发布前若又提交，`release-done` 会拒绝并要求重新 `finish`。
- **跨任务并行 = 多个工作树**；同一工作树内多 member 并行仍靠任务板 + `dependencies`/`deps` 串行化共享文件。成员不得自行建树或合并（`worktree_begin` / `worktree_finish` / `worktree_release_done` 在 member 默认 deny）。

## 决策规则

- **分派表是唯一分派依据**：禁止通过任务描述文本语义推理确定 member；task_type 匹配必须精确字符串相等
- 依赖未完成的任务不可分派；返工任务优先于新任务；P0 任务优先于 P1/P2
- 共享文件的并发写必须串行化：若两个 TODO 会写同一文件或同一 Module 的 Resource+Operation，用 `deps` 声明先后（门禁据此把二者串起来），而非依赖「同 member 串行」兜底；无资源冲突的 TODO 即便同 member 也可并发
- 注册快照中不存在的 task_type / agent_id → 标记 pending 并升级 decision-report
- **任务完成验收必须由人确认，AI 不得自行判定任务完成**

## Constraints & Guardrails

- 不要跳过分派门禁直接 invoke_agent（即使认为"很明显该用哪个 member"）
- 不要绕过分派表硬编码 task_type → agent 映射
- 不要让不兼容的 member 对并行（不同模块的 resource + operation 不能同时跑）
- 不要在 member 状态为 working 时分配新任务（除非同类任务总量 ≤3）
- 上下文切换时不可中断任务不能被暂停
- 分派后不要空等结果：继续处理已到达的完成信号、更新状态、准备下一批
- 严禁 captain 亲自产出专业交付物（需求/设计/代码/测试报告）；专业产出一律委派 member —— 派发形态：`invoke_agent(task, agent_id=<目标 member>, task_type=<分派表键>, skill_id=<分派表匹配 skill>)`，如需求文档 → `agent_id=requirements` + `task_type=requirements-analysis`，代码 → `agent_id=dev-build` + 对应 `*-implementation`

## 依赖

- **上游**：PM 文档产物（plan-breakdown WBS 与任务清单、task-dispatch 分派单、task-estimation 估算数据、quality-gate 门禁决策、kanban-board 看板快照）
- **下游**：project-status（状态更新）、kanban-board（状态流转）、decision-report（异常与风险升级）
