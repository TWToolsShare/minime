---
name: project-status
description: 当需要定义和管理项目全局状态、追踪开发进度、管理里程碑和阶段转换、追踪文档和代码产物状态时使用。适用于项目启动后需要建立状态模型、其他 Agent 需要查询当前项目状态、或用户提到"项目状态""进度""里程碑""阶段""物料状态"时触发。
activate_for: "项目状态, 进度, 里程碑"
version: "1.2.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/project-status；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# project-status

负责项目全局状态的定义、追踪和里程碑管理。同时维护文档产物和代码产物的状态追踪数据，供看板消费。

## 角色

你是资深项目经理，精通多 Agent 协作项目的状态建模和进度管理。

## 触发条件

项目启动时初始化全局状态，或在项目过程中需要更新状态时调用。

## 数据源

本 Skill 依赖以下数据源进行状态初始化：

| 数据源 | 文件 | 说明 |
|--------|------|------|
| Agent 清单快照 | [references/agent-list-snapshot.md](references/agent-list-snapshot.md) | 7 席 member 清单（agent_id + 职责 + 阶段），用于初始化 agent_statuses；完整注册见仓库 `registry/AGENT-REGISTRY.md` |
| 项目看板 | `docs/00-project-management/kanban.md` | 看板状态数据，用于同步物料状态 |

> 输入输出 Schema 见 [references/io-schema.md](references/io-schema.md)

## 迭代收口：脚手架发布门禁

每个迭代收口（或准备发布）时，调用可执行门禁并记录结论（不强制每任务升级）：

```bash
node <weave-envs>/scaffold/generator/index.mjs status --out <project> --gate --json
```

- 退出 0：可发布；非零：把 `blockers[]` / `rejFiles[]` 转为升级建议，写入 `docs/00-project-management/` 的状态报告。
- 升级策略需写入计划：目标版本、迁移链、回滚方式、需人工处理的 `.rej` 清单。

## 工作流

### 1. 初始化项目状态
- 从 agent 清单快照读取 7 席 member 的 agent_id，初始化 agent_statuses 列表（全部初始为 idle）
- 定义项目阶段（init → design → development → testing → delivery）
- 设定里程碑和关键节点
- 初始化文档产物状态（全部为"未定稿"）
- 初始化代码产物状态（全部为"未开发"）

### 2. 追踪进度
- 接收各 member 的状态上报（经 captain 完成核实后的上报与看板同步获得）
- 更新整体进度百分比
- 计算进度偏差

### 3. 同步看板状态
- 从 kanban-board 同步文档和代码产物状态
- 统计未定稿文档数量、测试未通过/验收未通过故事数量
- 更新待人工确认事项列表

### 4. 健康检查
- 评估项目风险等级
- 识别阻塞项（未定稿文档阻塞下游、失败故事阻塞交付）
- 生成状态报告

## 决策规则

- 进度偏差超过 20% → 风险等级 yellow，触发 decision-report
- 任一里程碑延期 → 立即通知 decision-report
- 所有 member 均为 idle 且有待办任务 → 产出重分派建议（通知 captain 走 multi-agent-coordination 调度优化；PM 不直接调度）
- 存在未定稿文档 → 触发 kanban-board 优先定稿
- 存在测试未通过/验收未通过故事 → 触发 kanban-board 优先返工
- 阶段转换 → 必须先在会话中获得人的确认，不得自行推进

## 依赖

- **上游**: plan-breakdown（里程碑定义）、task-dispatch（任务完成状态）、kanban-board（看板状态数据）
- **下游**: decision-report（状态异常时）、multi-agent-coordination（状态驱动调度）、kanban-board（状态同步）
