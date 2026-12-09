# Agent 清单快照（7 席 member）

> 本文件是 project-status 的 skill 内自包含数据源，用于初始化 `agent_statuses`。完整注册中心（含 skill 明细、分派表、依赖图）见仓库 `registry/AGENT-REGISTRY.md`；两者不一致时以 registry 为准。

| agent_id | 席位职责 | 主要阶段 |
|----------|---------|---------|
| `pm` | 项目管理 member：WBS 计划、任务分派单、估算、看板、门禁决策（均为文档产物） | 全程 |
| `requirements` | 需求 member：需求澄清、需求规格 | 01-requirements |
| `demand-design` | 需求设计 member：原型与需求级设计 | 02-demand-design |
| `dev-design` | 开发设计 member：领域模型、API 设计、前端/服务端技术设计 | 03-dev-design |
| `dev-build` | 开发构建 member：服务端/前端实现与组装 | 04-dev-build |
| `testing` | 测试 member：测试设计、执行与报告 | 05-testing |
| `ops` | 运维 member：部署、环境、交付运维 | 06-delivery |

## 使用说明

- 初始化 `agent_statuses` 时逐行读取 `agent_id`，全部初始为 `idle`。
- captain（dsh-agent-teams 主会话）不在本表内：captain 是调度执行方，不是被追踪的 member 席位。
- 各 member 的 skill 清单见 [../../multi-agent-coordination/references/agent-registry-snapshot.md](../../multi-agent-coordination/references/agent-registry-snapshot.md)。
