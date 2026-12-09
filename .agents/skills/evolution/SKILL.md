---
name: "evolution"
description: "项目级自主进化系统。Agent 在工作时自动积累经验，跨 session 持续优化项目级行为策略。Invoke when user wants to view evolution status, generate evolution report, or import/export evolution data across projects."
activate_for: "进化状态, 进化报告, 进化导出, 进化导入, evolve status, evolve report, evolution"
version: "2.0.1"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/evolution；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->

# 项目级自主进化系统

> 进化是副产物，不是任务。Agent 在干活的过程中自动积累经验，不需要手动触发。

## 架构概览

```
Agent 工作 → REFLECT (goal_met=true)
                  ↓
          自动写入 sensor 记录（.weave/evolution/sensor/）
                  ↓
          sensor 累积 ≥ 10 条 → 自动调 AI 提炼策略
                  ↓
          新策略写入 strategies.json → 下次对话自动注入
```

全自动链路，无人工介入点。

## 数据层（按项目隔离）

```
.weave/evolution/
├── sensor/                    # 感知记录（REFLECT goal_met=true 时自动写入）
│   ├── 2026-07-14T10-30-00-agent_id.json
│   └── ...
├── strategies.json            # 已验证有效的策略（跨 session 沉淀）
├── summary.json               # 轮转摘要（sensor 超过 500 条时的结构化摘要）
└── immunity.json              # 项目级危险操作模式
```

## CLI 命令（历史，随 weave-ai-cli 归档）

> 以下为已归档 CLI 的 REPL 命令，作为能力参照保留；DSH 运行时侧的对应命令以 dsh 命令体系为准。

| 命令 | 功能 |
|------|------|
| `/evolve status` | 查看进化状态摘要（sensor 数、策略数、Agent 分布） |
| `/evolve report` | 生成详细的进化报告（markdown） |
| `/evolve export` | 导出进化数据（JSON，可用于跨项目迁移） |
| `/evolve import <json>` | 导入进化数据 |

## 行为约束

1. 进化数据完全按项目隔离（每个 `.weave/` 独立）
2. Sensor 写失败不影响主流程
3. 策略提炼在后台异步执行，不打断用户
4. 仅注入 `confidence >= 0.6` 的策略到运行时
5. 策略按 agent_id 隔离注入，Agent 只看自己 domain 的策略
6. 旧 SKILL.md (1.x) 的"三阶八柱"架构已废弃，v2.0 实现位于已归档 CLI（只读参考）

## 跨项目经验交换

evolution Skill 的核心价值在于跨项目经验交换：

1. `/evolve export` 导出项目 A 的进化数据
2. `/evolve import <json>` 导入到项目 B
3. 导入的策略初始置信度不折扣（导入方自行验证）

## 关键文件（历史实现，已随 weave-ai-cli 归档，只读参考）

- `archive/weave-ai-cli/src/state/evolution.ts` — 核心实现（传感器读写、策略提炼、上下文注入、报告生成）
- `archive/weave-ai-cli/src/api/loop/` — REFLECT 阶段 sensor 埋点
- `archive/weave-ai-cli/src/api/context/system-prompt.ts` — 进化上下文注入

> 以上路径位于工作区归档区（新仓外），DSH 运行时侧承接实现时更新本节。
