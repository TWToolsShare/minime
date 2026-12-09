# 项目级自主进化系统

> 进化是副产物，不是任务。Agent 在干活的过程中自动积累经验，不需要手动触发。

## 架构

全自动链路，核心实现已随 weave-ai-cli 归档（`archive/weave-ai-cli/src/state/evolution.ts`，只读参考）：

```
Agent 工作 → REFLECT (goal_met=true)
                  ↓
          自动写入 sensor 到 .weave/evolution/sensor/
                  ↓
          sensor ≥ 10 条 → 自动调 AI 提炼策略
                  ↓
          新策略写入 strategies.json → 下次对话自动注入
```

## 数据层（按项目隔离）

```
.weave/evolution/
├── sensor/                    # 感知记录（自动写入）
├── strategies.json            # 已验证策略（跨 session 沉淀）
├── summary.json               # 轮转结构化摘要
└── immunity.json              # 项目级危险模式
```

## 详细设计

参见已归档技术决策记录：工作区 `archive/weave-ai-cli/decisions/archived/001-project-level-self-evolution.md`（归档只读，位于新仓外，故不作仓内相对链接）

## CLI 命令

| 命令 | 功能 |
|------|------|
| `/evolve status` | 查看进化状态 |
| `/evolve report` | 生成进化报告 |
| `/evolve export` | 导出进化数据 |
| `/evolve import` | 导入进化数据 |

## 跨项目经验交换

1. 项目 A 中 `/evolve export` 导出 JSON
2. 项目 B 中 `/evolve import <json>` 导入
3. 导入的策略保持原始置信度

## 配置

无需配置。进化系统默认启用，数据写入 `.weave/evolution/`。

## 历史

- v2.0.0 (2026-07): 从集中式三阶八柱重构为 CLI 内建的项目级自主进化
- v1.x (2026-06): 集中式进化引擎（已废弃）
