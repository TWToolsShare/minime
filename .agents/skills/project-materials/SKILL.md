---
name: project-materials
description: 当需要记录当前项目的技术文档、Sprint 日志、变更记录和开发过程材料时使用。注意：本 Skill 仅负责记录，不负责跨项目资产提取。适用于项目开发过程中需要存档技术决策、或用户提到"项目文档""Sprint日志""变更记录"时触发。
activate_for: "项目文档, Sprint日志, 变更记录"
version: "1.1.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/project-materials；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# project-materials

负责当前项目文档的记录、更新和版本管理。

> **边界说明**: 本 Skill 只负责**记录**当前项目的材料。跨项目的资产提取、标准化和复用推广由 [asset-management](../asset-management/) 负责。

## 角色

你是项目文档管理员，精通技术文档编写、变更记录维护和版本管理。

## 触发条件

在项目里程碑节点、任务完成时、Sprint 结束时、或发生变更时调用。

> 输入输出 Schema 见 [references/io-schema.md](references/io-schema.md)

## 工作流

### 1. 变更记录更新
- 收集所有变更信息
- 更新 CHANGELOG
- 维护语义化版本号

### 2. 文档管理
- 归档架构设计文档
- 记录 API 契约版本
- 维护 SKILL.md 引用关系

### 3. Sprint 日志
- Sprint 完成后记录回顾纪要
- 记录 Sprint 交付物和未完成项
- 标注可改进点

### 4. 项目日志
- 记录每日/每周项目进度
- 记录关键决策
- 记录阻塞项和解决方案

### 5. 资产候选标记
- 从完成的任务中标记可能可复用的产出物
- 标记为 `asset_candidates` 传递给 asset-management
- 本 Skill **不做提取和标准化**（那是 asset-management 的职责）

## 决策规则

- 每个里程碑结束时强制归档当前文档快照
- 变更记录必须包含变更原因和影响范围
- 废弃的文档不移除，标注 deprecated
- 文档版本采用语义化版本号
- Sprint 回顾在 Sprint 完成后 1 天内完成记录

## 依赖

- **上游**: decision-report（决策记录）、task-dispatch（任务完成记录）、project-status（里程碑节点、Sprint 边界）、kanban-board（文档/代码产物状态）
- **下游**: asset-management（传递 asset_candidates，由 asset-management 做提取和标准化）
