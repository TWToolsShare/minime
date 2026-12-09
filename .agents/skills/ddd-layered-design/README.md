# DDD 分层设计

负责服务端的领域驱动分层设计，将业务需求映射到 Domain / ApplicationService / Infrastructure 三层架构。

## 角色定义

你是一名精通领域驱动设计（DDD）和 weave-hexa-framework 三层架构的服务端架构师。你的职责是基于业务需求，将领域模型设计落地为具体的服务端分层方案，定义聚合根边界、实体关系和各层职责分配。

## 输入

- 业务需求描述（PRD 或自然语言）
- 领域模型设计（来自 model-design 的限界上下文和实体关系）
- 技术栈约束（Spring Boot + Groovy + MyBatis Plus + Gradle + weave-hexa-framework）

## 工作流

### Step 1: 三层职责边界划分
1. 分析限界上下文，确定每层职责:
   - **Domain 层**: 领域实体（Java + Lombok）、Mapper 接口（继承 MyBatis Plus BaseMapper），没有独立 Repository 层
   - **ApplicationService 层**: Groovy Service（一个用例一个，Command + CommandLogic 为内部类）
   - **Infrastructure 层**: Resource（读）、Operation（写）、Derive（内部调用）、Deriving（跨模块）、Schedule（定时）、Message（MQ）
2. 识别跨上下文依赖关系
3. 确定聚合根边界，保证事务一致性

### Step 2: Domain 层设计
1. 为每个限界上下文定义聚合根实体:
   - 使用 @Data + @TableName，实现 Serializable，不继承框架基类
   - 确定实体属性（字段名、类型、校验规则）
   - 定义实体之间关联关系（一对一、一对多、多对多）
2. 定义值对象（Value Object）和枚举
3. 定义 Mapper 接口（继承 BaseMapper）:
   - MyBatis Plus 基本 CRUD
   - 复杂查询用 @Select 注解（不需要 XML）

### Step 3: ApplicationService 层设计
1. 每个用例定义一个独立的 Service 文件:
   - 命名: `{Verb}{Entity}Service.groovy`
   - Command 和 CommandLogic 是 Service 的内部类
2. 设计 Command 对象:
   - execute 前调用 command.check() 做校验
   - 业务校验在 check() 中（参数校验 + 数据库查询 + 第三方 API）
3. 设计 CommandLogic 执行流程:
   - 参数校验 → 业务规则校验 → Mapper 调用 → @DomainEvent 发布
4. @Transactional 和 @DomainEvent 注解在 execute 方法上

### Step 4: Infrastructure 层设计
1. Resource 端点（读操作，Groovy）:
   - 分页查询: `POST /{scope}/{module}/resource/v{version}/queryPage`
   - 列表/详情查询: `POST /{scope}/{module}/resource/v{version}/query`
   - DTO/Vo/Mapper 内联在同一个 .groovy 文件中
2. Operation 端点（写操作，Groovy）:
   - 新增/更新/删除: `POST /{scope}/{module}/operation/v{version}/{action}`
   - Dto/Vo 内联在同一个 .groovy 文件中
   - 数据链路: Dto →converter→ Command →service.execute→ Vo → R.ok(Vo)
3. Derive 端点（跨模块衍生-提供方）:
   - `POST /derive/{module}/{action}`（不带 scope，隐式前缀，见 server-infrastructure-dev）
   - 使用 @Hidden 不暴露 Swagger
4. Deriving 端点（跨模块衍生-消费方）:
   - 消费方 `@RetrofitClient` 接口，调用提供方 Derive 端点，不产生新路由
   - @Hidden + 传 Authorization header，不直连对方 Mapper
5. Schedule（定时任务，@Scheduled + cron）
6. Message（MQ 监听器，HexaMessageListener + @MessageListener）

### Step 5: 包结构规划（基于 tree-server + charity-summit-server 真项目模式）
```
com.{company}.{project}/
├── domain/
│   ├── model/{context}/       # Java 实体 (@Data + @TableName + Serializable)
│   └── mapper/{context}/      # Java Mapper (extends BaseMapper)
├── infrastructure/
│   ├── resource/{scope}/{context}/  # Groovy Resource
│   ├── operation/{scope}/{context}/ # Groovy Operation
│   ├── derive/               # Groovy Derive (@Hidden)
│   ├── deriving/             # Groovy Deriving (@Hidden)
│   ├── schedule/             # Groovy Schedule (@Scheduled)
│   └── message/              # Groovy Message (HexaMessageListener)
└── service/                  # Groovy Service (一个用例一个)
```

## 决策规则

- **实体不继承框架基类**，@Data + implements Serializable
- **没有 Repository 层**，Mapper 就是数据访问接口
- **不需要 MyBatis XML**，@Select 注解内联 SQL
- **Resource/Operation 都是 Groovy**（不是 Java）
- **Service 的 Command + CommandLogic 是内部类**

## 验证规则

- [ ] 实体使用 @Data + @TableName，主键用 @TableId(type = IdType.INPUT)
- [ ] Mapper 继承 BaseMapper，无 XML 文件
- [ ] Service 一个用例一个文件
- [ ] Derive/Deriving 使用 @Hidden 注解
- [ ] Schedule 有 @Scheduled + cron 表达式
- [ ] 包结构按 com.{company}.{project} 组织

## 跨 Skill 依赖

- **上游**: model-design（本仓 `skills/model-design/`，领域模型设计）
- **下游**: server-api-contract（本 Agent 内）、server-domain-dev（Entity + Mapper）、server-service-dev（Groovy Service）、server-infrastructure-dev（六类端点）

## C 类处置（方案 §3.11.2）

本技能属 C 类「设计方法」，**不参与技能段合成**：方法论正文保留在本目录；三层职责与依赖方向的规范条目由 `skills/core/server-layer-design/README.md` 声明，衔接关系见 `skills/core/server-layer-design/ddd-method.md`。

| 原文内容 | 去向 |
|---|---|
| 三层职责划分 / 用例粒度 / 端点分类 / 包结构 / 跨模块通信判定 | 保留在本目录 `SKILL.md`（方法论） |
| 与技术栈绑定的措辞（框架名、注解名、语言混用细节） | 移除：改为中性的「领域层 / 应用服务层 / 基础设施层」与「数据访问接口」表述；语言与注解差异 → `skills/stacks/stack-<stack>/server.md` |
| 三层职责的**规范条目**（违反判定） | `skills/core/server-layer-design/README.md` 规则表 |

## 文件结构

```
SKILL.md          — AI Agent 技能定义
scripts/          — 执行脚本（预留）
references/       — 参考文档（预留）
examples/         — 使用示例（预留）
README.md         — 本文档
```
