---
name: kanban-board
description: 当需要维护项目看板、追踪文档和代码产物状态、进行阶段确认时使用。适用于项目经理需要向团队透明化项目进度、任何 Agent 完成任务后需要人工确认、或用户提到"看板""状态更新""阶段确认""验收"时触发。
activate_for: "看板, 状态更新, 阶段确认"
version: "1.3.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/kanban-board；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# kanban-board

负责维护项目全局看板，追踪所有文档产出物和代码产出物的状态，确保每一个状态的变更都由人来确认。

## 核心原则

**所有完成和状态变更必须由人来定义和确认，AI 不得自行判定任务/阶段/物料的完成。**

| 原则 | 说明 |
|------|------|
| 人工确认 | 任何物料的完成状态变更，必须在 AI 产出后询问人是否确认，由人决定 |
| 状态不可自动流转 | AI 不得在无人确认的情况下自行将状态从"进行中"推进到"已完成" |
| 变更回退 | 任何已定稿/已评审的物料出现变更时，状态自动回退到未定稿 |
| 未定稿优先 | 当存在未定稿物料时，优先协调资源推动定稿 |
| 看板只展示状态 | 看板反映各物料的当前状态，不做具体工作。需求澄清由 requirements member 的 requirement-clarification 独立管理 |

## 触发条件

- 项目经理初始化项目时，建立看板
- 任何 Agent 完成任务产出后，询问人确认并更新看板
- 阶段结束时，汇总看板状态供人决策
- 变更发生时，更新看板物料状态

## 数据源

| 数据源 | 文件 | 说明 |
|--------|------|------|
| Agent/Skill 注册快照 | [../multi-agent-coordination/references/agent-registry-snapshot.md](../multi-agent-coordination/references/agent-registry-snapshot.md) | 7 席 Agent/Skill 清单（同级 skill 引用，物化后可寻址；仓库 registry/ 为权威真相源），用于初始化看板物料清单 |
| 项目计划 | 来自 plan-breakdown | Sprint 和任务清单，用于初始化代码产物条目 |
| 阶段状态文件 | `.weave/state/.phase-state.yaml` | 阶段状态机真相源（current_phase / phase_status / phase_approved），由 captain 在人工确认后直接更新维护（DSH 无独立 manage_phase 工具，weave-reflection-gate 只读门禁），向后兼容（不存在时默认 `01-requirements`） |

> **阶段门禁联动**：`invoke_agent` 工具（调度侧）集成阶段门禁（weave-reflection-gate 包）——captain 跨阶段调用下游 member 会被拦截（除非当前阶段 `phase_approved=true`）。`.phase-state.yaml` 由 captain 在人工确认后直接更新维护（阶段转换协议见 [../multi-agent-coordination/references/dispatch-execution.md](../multi-agent-coordination/references/dispatch-execution.md)）；PM 不维护阶段状态文件，看板更新阶段状态时只读取 `.phase-state.yaml` 同步展示。看板识别到**阶段回退**（上游物料变更/返工重做）时，在待人工决策事项中提示「需 captain 将 `.phase-state.yaml` 的 `current_phase` 回退至上游阶段，并重置该阶段及所有下游阶段的 `phase_status`/`phase_approved`」，否则门控状态与看板不一致，下游 `phase_approved` 仍为 true 会使门禁失真。

> 输入输出 Schema 见 [references/io-schema.md](references/io-schema.md)

## 工作流

### 1. 看板初始化
- 从注册快照读取所有 Agent/Skill（[../multi-agent-coordination/references/agent-registry-snapshot.md](../multi-agent-coordination/references/agent-registry-snapshot.md)），识别文档产出物类型
- 从 plan-breakdown 获取故事列表，初始化代码产物条目
- 所有物料初始状态为最低状态（文档→未定稿，代码→未开发）
- 建立看板文件（`docs/00-project-management/kanban.md`）

### 2. 文档产物状态管理

文档产物生命周期：未定稿 → 已定稿 → 已评审，变更时回退到未定稿。

> 状态流转图、状态说明表和变更规则见 [references/status-management.md](references/status-management.md#文档产物状态管理)

### 3. 需求澄清状态引用

**需求澄清跟踪表由 requirements member 的 [requirement-clarification](../requirement-clarification/) 独立管理（skills/ 平铺后同级引用）。看板只同步其 summary 状态，不做澄清过程管理。**

看板中展示需求澄清的整体状态汇总：

```
需求澄清: 待澄清 x 条 | 已调研 y 条 | 已确认 z 条
```

- 当存在待澄清条目时 → 识别为阻塞项，提醒 PM 关注
- 当所有待澄清变为已确认后 → 下游设计任务方可解锁
- 看板不记录澄清条目的详细内容，详见 `docs/01-requirements/clarification/{version}/requirement-clarification.md`

### 4. 代码产物状态管理

代码产物以**一个完整故事**为最小追踪力度，生命周期：未开发 → 开发中 → 待测试 → 待验收 → 已验收。

> 状态流转图、状态说明表和关键约束见 [references/status-management.md](references/status-management.md#代码产物状态管理)

### 5. 关键节点人工确认

每个关键节点结束时，必须由人来决策是否进入下一个节点（需求澄清、开发完成、测试完成、验收完成、文档定稿/评审、阶段转换、里程碑达成、变更影响）。

> 确认节点表和操作流程见 [references/status-management.md](references/status-management.md#关键节点人工确认)

### 6. 看板更新和汇报

- 每次状态变更后立即更新看板文件
- 定期向人汇报看板整体状态
- 识别阻塞项（长期处于未定稿的文档、未解决的澄清条目、测试未通过/验收未通过的故事）
- 当存在未定稿物料时，优先提醒人推动定稿
- 当存在待澄清/已调研条目时，优先提醒人确认

## 决策规则

- AI 绝不能自行将任何物料状态从"进行中"类状态推进到"完成"类状态 —— 状态推进须 PM 经 `weave_inquiry(kind="confirm", audience="human")` 取得人确认 → 人确认后以 `changed_by:"human"` 写入看板更新
- 变更发生 → 相关物料立即回退到最低状态（文档→未定稿）
- 存在未定稿文档 → 优先推动定稿，暂停下游依赖该文档的任务
- 存在待澄清条目（来自 requirement-clarification summary）→ 提醒 PM 关注，阻塞下游设计
- 测试未通过的故事 → 优先返工，高于新故事开发
- 验收未通过的故事 → 立即通知人获取反馈，优先处理
- 所有状态变更记录必须标注 `changed_by: "human"`

## 约束条件

- 不要自行判定任何物料的完成状态 —— 状态推进须 PM 经 `weave_inquiry(kind="confirm", audience="human")` 取得人确认 → 人确认后以 `changed_by:"human"` 写入看板更新
- 不要在人确认前推进状态
- 不要在变更发生时忘记回退相关物料状态
- 不要忽略待人工决策的积压事项
- 看板文件必须保持最新，不得延迟更新
- 看板只做状态展示，不做需求澄清过程管理（由 requirement-clarification 负责）

## 依赖

- **上游**: plan-breakdown（故事列表）、task-dispatch（任务完成上报）、project-status（阶段信息）、decision-report（变更信息）、requirement-clarification（澄清状态汇总）
- **下游**: 人（所有确认）、project-status（看板状态同步）、decision-report（阻塞升级）、task-dispatch（返工分派）
