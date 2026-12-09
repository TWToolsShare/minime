---
name: ddd-layered-design
description: 将由领域模型推导出的边界落地为服务端三层架构（应用服务 → 领域 → 基础设施）：定义各层职责、用例粒度、端点分类与跨模块通信判定。Invoke after domain modeling to map requirements onto a server-side layered architecture, or when the user mentions DDD分层, 三层架构, 领域驱动设计.
activate_for: "DDD分层, 三层架构, 领域驱动设计, 跨模块通信"
version: 2.0.0
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/ddd-layered-design；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->

# ddd-layered-design（方法与引用）

> **本技能是设计方法，不参与技能段合成**（方案 §3.11.2 C 类）：正文保留在本目录；三层职责与依赖方向的**规范条目**由 `core/server-layer-design` 声明，本技能负责「从需求推到这些边界」。
> 落点规则：分层方法论留在本技能；语言、注解与测试框架差异只在 `stacks/stack-<stack>/server.md`。

## 职责

把领域模型落地为服务端分层方案：三层职责边界、用例粒度、端点分类、包结构与跨模块通信判定。

## 输入

```yaml
input:
  business_requirements: string  # 业务需求
  domain_model: object           # 领域模型（来自 model-design）
```

## 输出

```yaml
output:
  layers:
    domain:
      entities:   [ { name: string, fields: object[] } ]
      mappers:    [ { name: string, extends: "数据访问接口" } ]
    application_service:
      services:   [ { name: "{Verb}{Entity}Service", inner_classes: [Command, CommandLogic] } ]
    infrastructure:
      resources:  [ { name: "Query{Entity}PageResource" } ]
      operations: [ { name: "{Verb}{Entity}Operation" } ]
      derives:    [ { name: "{Verb}{Entity}Derive", visibility: hidden } ]
      derivings: []
      schedules: []
      messages: []
  endpoint_groups:               # 按消费端分组（与具体网关路径无关）
    - scope: manage
    - scope: web-api
    - scope: mini
    - scope: open
  package_structure: string      # 包结构树
```

## 工作流

### 1. 三层职责边界划分
- **领域层**：领域实体、数据访问接口；**无独立仓储层**
- **应用服务层**：每个用例一个服务，含命令对象与命令逻辑
- **基础设施层**：读端点、写端点、内部调用端点、跨模块聚合端点、定时任务、消息监听

### 2. 领域层设计
- 实体不继承框架基类；复杂查询用注解内联，不写映射文件
- 枚举独立定义在领域包下

### 3. 应用服务层设计
- 一个服务对应一个用例，命名 `{动词}{实体}Service`
- 命令对象与命令逻辑是服务的内部类；领域事件由注解驱动

### 4. 基础设施层设计
- 读 / 写端点按消费端分子目录
- 内部调用与跨模块聚合端点不对外暴露接口文档
- 定时任务用调度注解，消息监听实现统一监听接口

### 5. 端点多端分组
每个模块的端点可按消费端进一步分子目录（管理端 / 业务端 / 开放端），**分组语义与具体路径前缀无关**，路径前缀由契约层决定。

## 决策规则

- 实体不继承框架基类；仓储层不存在，数据访问接口即数据访问边界
- 映射文件非必要（注解足够，除非超复杂查询）
- 端点实现与实体 / 数据访问接口允许使用不同语言（见 `stacks/stack-<stack>/server.md`）

### 跨模块通信（按「有无状态变更 + 是否需要返回值」二选一）

| 需求特征 | 必须走 | 禁止 |
|---|---|---|
| **有状态变更**（创建 / 修改 / 删除 / 状态流转 / 要求对方执行一段业务） | **事件消息解耦**：领域事件 + 发件箱 → 对方消息监听消费，最终一致 | 跨模块共享事务；直连对方服务 / 数据访问接口写；用聚合端点触发写入 |
| **无状态变更 + 需要返回值**（读对方数据后继续计算 / 渲染） | **衍生服务**：提供方只读端点（不对外暴露）+ 消费方声明式客户端 | 用事件消息「取数据」（异步无返回值）；直连对方数据访问接口 |
| **无状态变更 + 不需要返回值**（日志 / 通知 / 埋点 / 缓存刷新） | **事件消息（纯通知型）** | 用同步衍生调用（把对方可用性绑进本模块成功路径） |

- 判据是「**是否改变对方状态**」+「**是否需要立刻拿到返回值**」，不是「跨不跨库 / 跨不跨表」。
- 两者可并用：先同步读 → 本模块落库 → 再发事件通知（读同步、写异步）。
- 端点分类的实现细节见 `server-infrastructure-dev`；消息可靠性审查见 `architecture-review`。

## 依赖

- **上游**：`model-design`（领域模型）
- **下游**：`server-domain-dev`（领域层实现）、`server-service-dev`（应用服务实现）、`server-api-contract`（接口契约）
