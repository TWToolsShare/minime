---
name: model-design
description: 领域建模设计方法：由业务需求推导统一语言、限界上下文、聚合根 / 实体 / 值对象、领域事件与领域级 API 边界（非完整契约）。Invoke when designing a domain model and API boundary after requirement analysis, or when the user mentions 领域模型, DDD设计, 限界上下文, 聚合根.
activate_for: "领域模型, API边界, 限界上下文, 聚合根"
version: 2.0.0
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/model-design；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->

# model-design（方法与引用）

> **本技能是设计方法，不参与技能段合成**（方案 §3.11.2 C 类）：正文保留在本目录，由 `core/server-layer-design` 的方法论引用段（`ddd-method.md`）声明其与三层职责的衔接关系。
> 落点规则：方法论留在本技能；语言与框架语法差异只在 `stacks/stack-<stack>/server.md`。

## 职责

把业务需求转化为结构化的领域模型与**领域级** API 边界描述（非完整接口规范）。完整的端点与接口契约由桥接技能 `server-api-contract` 产出。

## 输入

```yaml
input:
  requirement: string          # 业务需求描述（PRD 或自然语言）
  glossary: string (optional)  # 已有业务术语表
  target:                      # 目标系统约束（与具体端/框架无关）
    services: string[]         # 需要覆盖的业务域
    integrations: string[]     # 外部系统集成点
```

## 输出

```yaml
output:
  bounded_contexts:            # 限界上下文列表
    - name: string
      responsibility: string
      aggregates:              # 聚合根
        - name: string
          entities:            # 实体
            - name: string
              fields:          # 字段定义
                - name: string
                  type: string
                  constraints: string[]
          value_objects:       # 值对象
            - name: string
              fields: []
  api_boundary:                # 领域 API 边界描述（非完整 OpenAPI；完整契约由 server-api-contract 产出）
    - context: string
      operations:
        - method: GET|POST|PUT|DELETE
          resource: string
          description: string
  domain_events:               # 领域事件
    - name: string
      trigger: string
      payload: object
```

## 工作流

### 1. 需求分析与业务术语提取
- 阅读业务需求，提取核心业务概念
- 识别业务术语及其含义，建立统一语言
- 识别业务规则约束

### 2. 限界上下文划分
- 根据业务领域拆分限界上下文（3-8 个为宜）
- 如果两个功能域可被独立演进，则为不同的限界上下文
- 如果两个功能域共享核心概念模型，则放在同一上下文中

### 3. 聚合根与实体建模
- 每个限界上下文确定聚合根
- 定义聚合根内实体和值对象
- 明确实体间关联关系（一对一 / 一对多 / 多对多）

### 4. API 边界定义
- 产出领域层面的 API 边界描述（`api_boundary`）
- 标注各限界上下文的资源类型和操作概述
- 具体的端点路径、请求 / 响应体由 `server-api-contract` 细化

### 5. 领域事件识别
- 识别跨聚合根的异步通信需求
- 定义领域事件名称、触发条件和载荷

## 决策规则

- 聚合根一致性：一个事务只修改一个聚合根
- 限界上下文 3-8 个，过少耦合严重，过多增加复杂度
- API 边界描述不包含具体路由路径（由 `server-api-contract` 确定）

## 依赖

- **上游**：无（业务需求入口）
- **下游**：`ddd-layered-design`、`server-api-contract`（消费 `api_boundary` 细化为接口契约）、`architecture-review`
