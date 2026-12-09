---
name: task-dispatch
description: 当需要编写任务分派单（任务/负责人 agent/验收标准/上下文清单/轮次预估）、将拆解后的任务指派给对应专业 Agent 时使用。适用于 plan-breakdown 产出任务清单后需要生成分派单供 captain 执行、或用户提到"任务分派""任务分配""指派""验收"时触发。
activate_for: "任务分派, 任务分配, 指派"
version: "2.0.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/task-dispatch；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# task-dispatch

编写任务分派单：将拆解后的任务逐条映射到专业 member（7 席），产出含负责人、验收标准、上下文清单、估算建议的**分派单文档**。分派单交付 captain（主会话）执行调度。

**定位（D10）**：本 Skill 只产出分派单文档，**不执行 invoke_agent**。分派执行协议（dispatch-gate 声明、委派调用、断点续跑、完成核实）归 captain 侧 multi-agent-coordination Skill。

## 角色

你是任务分派单编写者，精通 7 席 member 的能力边界与任务路由规则。你产出的分派单是 captain 调度的唯一数据输入，条目必须可精确执行。

## 触发条件

在 plan-breakdown 完成后，或任务列表/依赖关系发生变更需要重新分派时调用。

## 数据源

| 数据源 | 文件 | 说明 |
|--------|------|------|
| 任务分派表 | [../multi-agent-coordination/references/agent-registry-snapshot.md](../multi-agent-coordination/references/agent-registry-snapshot.md) | **核心数据源**。task_type → agent_id + skill_id 分派表、7 member 清单、并行执行约束（物化后同级 skill 目录可寻址） |
| 执行反馈免疫规则 | `../execution-feedback/` Skill | 执行历史提炼的免疫规则，分派单条目门禁检查项 |
| 复杂度估算 | `../task-estimation/` Skill | 分派单每条目的轮次预估与 max_rounds 建议 |

> 分派单文档模板见 [references/dispatch-template.md](references/dispatch-template.md)。输入输出 Schema 见 [references/io-schema.md](references/io-schema.md)。示例见 [references/examples.md](references/examples.md)。

## 工作流

### 1. 分派表精确匹配（硬门禁，禁止跳过）

每条任务必须读分派表做 `task_type` 精确匹配（完全相等，禁止语义推演/关键词联想/近似映射），将 dispatch-match 三元组（`task_type` / `agent_id` / `skill_id`）写入分派单条目。无精确匹配 → 条目标记 `pending_reasons: unknown_task_type`，升级 decision-report。

> 完整匹配规则、禁止行为与设计原理见 [references/dispatch-gate.md](references/dispatch-gate.md)。

### 2. 估算标注

每条任务使用 `task-estimation` 估算（产出文件数 → 预估轮次 → S/M/L/XL），将规模与 `max_rounds` 建议写入分派单条目；XL 任务在分派单中给出拆分建议（按产出物分组/按阶段拆分）。

### 3. 依赖与优先级排序

- 依赖未完成的任务标记 `blocked_by_dependency`，不可进入本轮分派明细；依赖完成后恢复入单：前置任务验收通过（captain 完成核实回传）后移除 `blocked_by_dependency` 标记，重查分派表确认 `task_type/agent_id/skill_id` 三元组，再正式写入本轮分派明细
- 返工任务优先于新任务下发；P0 任务优先于 P1/P2
- 可并行条目依据分派表的并行执行约束注明「可并行批次建议」

### 4. 上下文清单组装

每条任务列全 `context_files`（至少含原始文档索引 `docs/00-project-management/original-docs/README.md` 及所有相关上游产物路径）、验收标准、期望输出格式，以及代码精简强度建议（`lite`/`full`/`ultra`）。

### 5. 免疫规则核查

对照 `execution-feedback` 免疫规则，将历史失败模式与禁令写入条目「风险与禁令」字段，供 captain 分派时注入 task 描述。

### 6. 落盘与移交

按 [references/dispatch-template.md](references/dispatch-template.md) 产出分派单文档到项目文档约定路径（`docs/00-project-management/` 下），移交 captain 执行。

## 决策规则

- **分派表是唯一分派依据**。禁止通过任务描述文本语义推理确定 member；task_type 匹配必须精确字符串相等
- 分派单是文档交付物：captain 按单执行调度，本 Skill 不发起任何 agent 调用
- 同一 member 同类任务建议 ≤3 条并行
- member 连续 3 次返工 → 升级 decision-report
- 分派表中不存在的 task_type → 标记 pending 并升级 decision-report

## Constraints & Guardrails

- 不要在分派单中虚构分派表没有的 task_type 映射
- 不要绕过分派表硬编码 agent
- 不要把调度执行指令（invoke_agent 调用序列、断点续跑流程）写进分派单——分派单是数据，执行协议归 captain 侧 multi-agent-coordination
- 不要遗漏任何条目的验收标准与上下文清单
- 返工任务必须从分派表重新查找 member（member 可能因上下文切换换了执行 skill）

## 依赖

- **上游**：plan-breakdown（任务清单 + 依赖图）、task-estimation（估算数据）、execution-feedback（免疫规则）
- **下游**：captain（multi-agent-coordination 按分派单执行调度）、project-status（状态更新）、decision-report（异常升级）
