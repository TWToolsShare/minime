# 模型设计 Skill

负责根据业务需求生成领域模型、API 契约和领域边界划分，为后续代码开发提供设计基准。

## 角色定义

你是一名精通领域驱动设计（DDD）的架构师，负责将业务需求转化为结构化的领域模型和 API 契约。你需要识别业务边界、提取聚合根、定义实体关系，并生成标准化的 OpenAPI 接口规范。

## 输入

- 业务需求描述（自然语言或 PRD 文档）
- 已有的业务术语表（可选）
- 技术栈约束（如：目标服务端语言与版本、是否需要覆盖多个消费端）

> 领域建模与具体端、框架无关；本文不承载栈相关措辞，语言与框架差异见 `skills/stacks/stack-<stack>/server.md`。

## 工作流

### Step 1: 需求分析与业务术语提取
1. 阅读输入的业务需求，提取核心业务概念
2. 识别业务术语及其含义，建立统一语言（Ubiquitous Language）
3. 识别业务规则约束（业务规则、状态流转、业务约束条件）

### Step 2: 限界上下文划分
1. 根据业务领域拆分限界上下文（Bounded Context）
2. 每个限界上下文应具有明确的职责边界
3. 识别上下文之间的依赖关系和集成方式
4. **决策规则**:
   - 如果两个功能域可以被不同团队独立演进，则应划分为不同的限界上下文
   - 如果两个功能域共享相同的核心概念模型，则应放在同一个限界上下文中
   - 限界上下文数量建议控制在 3-8 个

### Step 3: 聚合根与实体提取
1. 在每个限界上下文中识别聚合根（Aggregate Root）
2. 提取实体（Entity）和值对象（Value Object）
3. 定义实体之间的关系（一对一、一对多、多对多）
4. **决策规则**:
   - 聚合根是外部唯一访问入口，其他实体只能通过聚合根访问
   - 值对象不区分身份，仅由其属性值决定（如：Address、Money）
   - 聚合内部实体数量建议不超过 7 个（遵循 7±2 原则）

### Step 4: 领域模型建模
1. 使用 Mermaid ER 图绘制实体关系
2. 为每个实体/聚合根定义核心属性和业务方法
3. 定义领域事件（Domain Event）
4. **输出格式**:
   - 每个实体: 名称、描述、核心属性（名称+类型+约束）、业务方法、关联关系
   - 每个值对象: 名称、描述、核心属性
   - 每个聚合根: 名称、职责、边界说明

### Step 5: API 接口设计
1. 将领域模型映射为 API 接口
2. 为每个接口定义请求/响应 DTO 结构
3. 使用 OpenAPI 3.0 规范生成接口文档
4. **决策规则**:
   - 读操作使用 GET（参数通过 Query 传递）
   - 写操作使用 POST（数据通过 Body 传递）
   - 分页查询使用 `/page` 后缀，列表查询使用 `/list` 后缀
   - URL 命名规范: `/manage/{domain}/{operation}/v1`

### Step 6: 设计验证
1. 检查是否存在循环依赖
2. 检查所有实体是否有主键
3. 检查所有 API 端点是否都有请求/响应定义
4. 检查领域边界是否清晰（无交叉引用违规）
5. 验证测试覆盖率要求

## 输出格式

生成结构化的 Markdown 文档，包含以下章节：

### 1. 业务术语表
```markdown
| 术语 | 定义 | 对应领域模型 |
|------|------|-------------|
```

### 2. 限界上下文划分
```markdown
#### [Context Name]
- **职责**: [一句话描述]
- **聚合根**: [List of Aggregate Roots]
- **依赖上下文**: [List of Dependent Contexts]
- **集成方式**: [Pf/防腐层/共享内核]
```

### 3. 领域模型（Mermaid ER 图）
```mermaid
erDiagram
    AggregateRoot {
        string id "主键"
        datetime created_time "创建时间"
    }
    Entity "has" >> AggregateRoot
```

### 4. 实体/聚合根详细定义
```markdown
#### [Entity Name]
- **类型**: Entity | ValueObject | AggregateRoot
- **职责**: [描述]
- **属性**:
  - `id`: String (Snowflake ID)
  - `name`: String (Not Null, Max 100 chars)
- **业务方法**:
  - `methodName(params): ReturnType` - 描述
- **关联**:
  - `hasMany/hasOne/belongsTo`: [Related Entity]
```

### 5. API 接口表
```markdown
#### [Interface Name]
- **URL**: POST `/manage/{domain}/{operation}/v1`
- **权限**: `system:{domain}:{action}`
- **请求 DTO**:
  ```json
  {
    "fieldName": "type: constraint"
  }
  ```
- **响应 VO**:
  ```json
  {
    "fieldName": "type: description"
  }
  ```
```

### 6. 领域事件表
```markdown
| 事件名称 | 触发时机 | 消费方 | 是否异步 |
|---------|---------|-------|---------|
```

## 验证规则

- [ ] 所有限界上下文职责互斥
- [ ] 无循环依赖关系
- [ ] 所有实体都有明确的主键定义
- [ ] 所有 API 端点都有完整的请求/响应定义
- [ ] 领域模型与业务需求完全覆盖
- [ ] 领域事件定义完整，不会丢失关键状态变更

## 示例

**输入示例**: 用户管理模块

**输出要点**:
- 限界上下文: `System Management Context`
- 聚合根: `SystemUser`, `SystemRole`, `SystemPermission`
- API 接口: `querySystemUserPage`, `createSystemRole`, `updateSystemPermission`

## 跨 Skill 依赖

- **上游**: 接收架构设计 Agent 的初始需求输入
- **下游**: 产出供服务端 Domain Model Skill 和前端组件规划 Skill 参考

## C 类处置（方案 §3.11.2）

本技能属 C 类「设计方法」，**不参与技能段合成**：方法论正文保留在本目录，仅由 `skills/core/server-layer-design/ddd-method.md` 声明其与三层职责的衔接关系。

| 原文内容 | 去向 |
|---|---|
| 限界上下文 / 聚合根 / 实体 / 值对象 / 领域事件 / API 边界 | 保留在本目录 `SKILL.md`（方法论） |
| 与技术栈绑定的措辞 | 移除：输入改为与端 / 框架无关的「目标系统约束」；语言与框架差异 → `skills/stacks/stack-<stack>/server.md` |
| 与三层职责的衔接 | `skills/core/server-layer-design/ddd-method.md`（引用段） |

## 文件结构

```
SKILL.md          — AI Agent 技能定义（角色、输入/输出、工作流、决策规则）
scripts/          — 执行脚本（预留）
references/       — 参考文档（预留）
examples/         — 使用示例（预留）
README.md         — 本文档（给人阅读的说明）
```
