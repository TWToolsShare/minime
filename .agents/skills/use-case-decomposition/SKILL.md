---
name: "use-case-decomposition"
description: "Decomposes user stories into structured user use cases from requirement documents. Invoke when planning use case analysis, decomposing user stories into use cases, or when user mentions use case decomposition, use case modeling, or UC analysis."
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/use-case-decomposition；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->

# 用户用例拆解技能 (Use Case Decomposition)

> **定位**：需求分析阶段的核心技能。将项目范围文档中的用户故事（Story-xxx）拆解为结构化的用户用例（UC-xxx），每个用例标注所属用户故事，供下游 five-level-assembly 和 server-api-contract 消费。
> **输入**：需求阶段产出物（项目范围文档 + 术语表 + 业务流程图 + 需求规格说明书为核心输入；需求澄清跟踪表 + 调研问卷为辅助输入）
> **输出**：完整的用户用例文档（含用例 ID、所属用户故事、参与者、前置/后置条件、主流程、备选/异常流程、业务规则、数据实体、界面关联）

---

## 触发条件

- 需要将用户故事拆解为可执行的用户用例
- five-level-assembly 或 server-api-contract 需要用户用例作为输入
- 用户提到「用例拆解」「用例分析」「用例建模」「UC 分析」「use case」
- 需求阶段完成后，进入设计/开发阶段前

---

## 输入材料

### 核心输入（必须）

| 材料 | 路径 | 用途 |
|------|------|------|
| **项目范围文档** | `docs/01-requirements/project-scope/{{version}}/project-scope.md` | 用例拆解的直接入口：Epic / Feature / Story 层级结构，含角色定义、INVEST 检查、GIVEN-WHEN-THEN 验收条件 |
| **术语表** | `docs/01-requirements/terminology/{{version}}/terminology.md` | 确保用例描述中词汇统一无歧义（统一术语表） |
| **业务流程图** | `docs/01-requirements/flowchart/{{version}}/flowchart.md` | 用例主流程/备选流/前置后置条件的依据：Mermaid 流程、泳道图、时序图、状态机、业务规则（BR-xx） |
| **需求规格说明书** | `docs/01-requirements/spec-document/{{version}}/spec-document.md` | 用例的字段级/规则级细节来源：REQ-xxx 功能需求 + NF-xx 非功能需求 + 数据实体 + 接口规范 + 异常处理流程 |

### 辅助输入（影响细节）

| 材料 | 路径 | 用途 |
|------|------|------|
| **需求澄清跟踪表** | `docs/01-requirements/clarification/{{version}}/requirement-clarification.md` | 澄清条目（CLARIFY-xxx），影响用例中相关流程的细节描述 |
| **调研问卷** | `docs/01-requirements/research-survey/{{version}}/research-survey.md` | 调研问卷，部分结论会影响用例的交互方式和数据范围 |

### 验证输入（校验覆盖度）

| 材料 | 路径 | 用途 |
|------|------|------|
| **低保真原型** | `docs/02-design/prototype-design/{{version}}/prototype-design.md` | 线框图 + Story 到页面的映射表，校验用例是否覆盖所有页面交互 |
| **高保真设计** | `docs/02-design/high-fidelity/{{version}}/high-fidelity.md` | 设计令牌 + 组件规格 + 交互细节，校验用例是否覆盖异常态/边界交互 |

---

## 核心流程

```
需求阶段产出物（核心输入 + 辅助输入）
       │
       ▼
┌─────────────────────────────────────────────────┐
│  Step 1: 用户故事筛选与分组                       │
│  从 project-scope 提取 Story，按 Epic/Feature 分组│
└──────────────────────┬──────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────┐
│  Step 2: 逐 Story 用例拆解                       │
│  每个 Story 拆解为 1~N 个用例，标注所属 Story     │
└──────────────────────┬──────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────┐
│  Step 3: 交叉引用补全                             │
│  flowchart 补全主流程/备选流/状态流转              │
│  spec-document 补全字段级/规则级细节               │
│  terminology 统一术语                             │
│  clarification 标注待澄清影响                      │
└──────────────────────┬──────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────┐
│  Step 4: 覆盖度校验                               │
│  对照 prototype-design 页面映射表校验覆盖度        │
│  对照 high-fidelity 交互细节校验异常态覆盖         │
└──────────────────────┬──────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────┐
│  Step 5: 产出用户用例文档                         │
│  完整的用例文档，每个用例标注所属用户故事           │
└─────────────────────────────────────────────────┘
```

---

## 用例结构模板

每个用例必须包含以下结构：

```markdown
### UC-xxx: {用例名称}

| 字段 | 内容 |
|------|------|
| 用例 ID | UC-xxx |
| 所属用户故事 | Story-Sxx: {故事标题} |
| 所属 Epic | Epic-Exx: {Epic 名称} |
| 所属 Feature | Feature-Fxx: {Feature 名称} |
| 参与者 | {主要参与者} |
| 优先级 | P0 / P1 / P2 |

**前置条件**：
1. {前置条件 1}
2. {前置条件 2}

**后置条件**：
1. {后置条件 1}
2. {后置条件 2}

**主流程（Main Flow）**：
1. {参与者} {动作}...
2. 系统 {响应}...
3. {参与者} {动作}...
4. 系统 {响应}...
5. 用例结束

**备选流程（Alternative Flows）**：
- 4a. {备选条件}：
  1. {备选步骤 1}
  2. {备选步骤 2}
  3. 返回主流程步骤 x

**异常流程（Exception Flows）**：
- 2a. {异常条件}：
  1. 系统 {异常处理}
  2. 用例终止/返回步骤 x

**业务规则**：
- BR-xx: {业务规则描述}（来源：flowchart / spec-document）

**数据实体**：
- {实体名}（来源：spec-document 6.1.x）

**界面关联**：
- P-xx: {页面名称}（来源：prototype-design）

**非功能需求**：
- NF-xx: {非功能需求描述}（来源：spec-document 4.x）

**澄清依赖**：
- CLARIFY-xxx: {影响说明}（来源：requirement-clarification，若有）
```

---

## Step 1: 用户故事筛选与分组

从 `project-scope.md` 第 4 章「用户故事」中提取全部 Story，按 Epic -> Feature 分组：

```
Epic-E01: 示例信息管理
├── Feature-F01: 示例信息录入
│   ├── Story-S01 -> 待拆解
│   ├── Story-S02 -> 待拆解
│   └── Story-S03 -> 待拆解
├── Feature-F02: 示例信息查询
│   ├── Story-S04 -> 待拆解
│   └── Story-S05 -> 待拆解
...

Epic-E02: 示例结果生成
...
```

**分组规则**：
- 同一 Feature 下的 Story 一起拆解（共享业务上下文）
- 跨 Feature 的 Story 独立拆解
- Story 间有依赖的（如 S09 依赖 S08），在拆解时标注依赖关系

---

## Step 2: 逐 Story 用例拆解

### 拆解规则

| 场景 | 拆解策略 |
|------|---------|
| Story 描述单一操作（如 S01 录入示例实体） | 拆为 1 个用例 |
| Story 涵盖多个操作（如 S08 示例信息收集含加载+填写+暂存+提交） | 拆为 2~3 个用例 |
| Story 涉及 AI 交互（如 S09 AI 生成推荐内容） | 拆为「触发生成」+「查看结果」+「降级处理」用例 |
| Story 涉及状态流转（如 S02 编辑后状态重置） | 用例中包含状态变更流程 |
| 多个 Story 共享同一业务流程（如 S01+S02+S03 同属示例录入） | 可合并为同一用例组，但每个 Story 独立标注 |

### 拆解示例

**输入 - Story-S01: 操作员录入标准化示例实体信息**

```
作为：操作员，我希望录入标准化的示例实体信息，以便确保示例数据的完整性和规范性。
验收条件：
- 系统提供表单，包含字段定义中的所有必填字段
- 必填字段未填写时，提交按钮置灰并提示具体缺失字段
- 选择分类后，系统自动关联该分类的默认配置
- 保存成功后，跳转至示例详情页并显示"待AI生成推荐内容"状态
- 支持暂存草稿功能，草稿状态可继续编辑
```

**输出 - 拆解为 2 个用例**：

```
UC-001: 操作员录入示例实体信息（对应 Story-S01）
UC-002: 操作员暂存示例草稿（对应 Story-S01）
```

---

## Step 3: 交叉引用补全

### 3.1 从 flowchart 补全流程

对照 `flowchart.md` 中对应 Feature 的泳道图和时序图，补全用例的主流程和备选流程：

| flowchart 内容 | 用例字段 |
|---------------|---------|
| 泳道图节点 | 主流程步骤 |
| 判断分支（菱形） | 备选流程 / 异常流程 |
| 时序图交互 | 主流程中系统响应步骤 |
| 状态机转换 | 前置条件 / 后置条件 |
| 业务规则表（BR-xx） | 业务规则字段 |

### 3.2 从 spec-document 补全细节

对照 `spec-document.md` 中对应的 REQ-xxx 需求条目，补全字段级细节：

| spec-document 内容 | 用例字段 |
|-------------------|---------|
| REQ-xxx 验收标准（GIVEN-WHEN-THEN） | 主流程 / 异常流程步骤 |
| 6.1.x 数据实体字段 | 数据实体字段 |
| 4.x 非功能需求（NF-xx） | 非功能需求字段 |
| 5.x 接口需求 | 隐含在主流程中 |
| 7.4 异常处理流程 | 异常流程 |

### 3.3 从 terminology 统一术语

用例描述中涉及的术语必须与 `terminology.md` 保持一致：

| 术语 | 统一用词 | 禁止用词 |
|------|---------|---------|
| T-01 示例实体 | "示例实体" | "业务对象"/"临时对象" |
| T-03 AI生成内容 | "AI生成内容" | "AI提问"/"智能问询" |
| T-04 处理结果 | "处理结果" | "业务结果"/"项目结果" |
| T-08 操作员 | "操作员" | "业务人员"/"管理人员" |

### 3.4 从 clarification 标注待澄清影响

检查 `requirement-clarification.md` 中的澄清条目，标注对用例的影响：

```
澄清依赖标注规则：
- CLARIFY-001（AI 服务选型，阻塞）-> 标注在所有 AI 相关用例的「澄清依赖」字段
- CLARIFY-003（分类枚举值，高）-> 标注在示例录入相关用例
- CLARIFY-006（默认配置初始数据，高）-> 标注在 AI 生成相关用例
- 已标记「不适用」的条目（如 CLARIFY-002）-> 不标注
```

---

## Step 4: 覆盖度校验

### 4.1 页面覆盖校验

对照 `prototype-design.md` 第 2.1 节「页面概览」表，校验每个页面至少有 1 个用例覆盖：

```
校验矩阵：
| 页面 | 对应 Story | 对应用例 | 覆盖状态 |
|------|-----------|---------|---------|
| P-01 示例看板 | S07,S08,S09 | UC-xxx | ✅/❌ |
| P-02 示例列表 | S01,S02,S03 | UC-xxx | ✅/❌ |
| ...  | ... | ... | ... |
```

### 4.2 异常态覆盖校验

对照 `high-fidelity.md` 中各页面的「状态设计」，校验用例是否覆盖异常态：

```
校验项：
- 表单校验失败 -> 异常流程
- AI 生成超时/失败 -> 异常流程 + 降级处理
- 网络中断 -> 异常流程
- 权限不足 -> 异常流程
- 并发冲突 -> 异常流程
```

### 4.3 验收条件覆盖校验

对照 `project-scope.md` 中每个 Story 的 GIVEN-WHEN-THEN 验收条件，校验用例是否全部覆盖：

```
校验项：
每个 GIVEN-WHEN-THEN 条件 -> 对应用例中的主流程/备选流程/异常流程步骤
```

---

## Step 5: 产出用户用例文档

### 文档结构

```markdown
# 示例项目 管理系统 - 用户用例文档

> 版本：x.x.x
> 创建时间：YYYY-MM-DD
> 上游输入：project-scope v1.0.0、terminology v1.0.0、flowchart v1.0.0、spec-document v1.0.0

## 1. 文档说明

### 1.1 用例编号规则
- 格式：UC-{三位序号}
- 全局唯一，按 Epic 分组连续编号

### 1.2 Story 与用例映射总览

| Story | 用例 | 用例名称 |
|-------|------|---------|
| Story-S01 | UC-001 | 操作员录入示例实体信息 |
| Story-S01 | UC-002 | 操作员暂存示例草稿 |
| Story-S02 | UC-003 | 操作员编辑已录入示例实体信息 |
| ... | ... | ... |

## 2. Epic-E01: 示例信息管理

### 2.1 Feature-F01: 示例信息录入

#### UC-001: 操作员录入示例实体信息
（按用例结构模板完整展开）

#### UC-002: 操作员暂存示例草稿
（按用例结构模板完整展开）

...

## 3. Epic-E02: 示例结果生成
...

## 附录

### A. 用例与 Story 追溯矩阵
### B. 用例与页面覆盖矩阵
### C. 用例与验收条件覆盖矩阵
### D. 待澄清事项影响清单
```

### 机读用例册 `use-cases.json`（必须同时产出）

`docs/01-requirements/use-cases/{version}/use-cases.json` 是 **02/03 的覆盖基准**（原型 `data-covers`、计划 UC 集合、测试设计的 UC 来源都以它为准），**不得让下游依赖 03 才生成的 `plan.json`**：

```json
{
  "schemaVersion": "1.0.0",
  "revision": 1,
  "stories": [{ "id": "Story-S01", "title": "…", "priority": "P0", "depends_on": [] }],
  "use_cases": [
    { "id": "UC-001", "story": "Story-S01", "title": "…", "acceptance": ["GIVEN … WHEN … THEN …"] }
  ]
}
```

- 与 §1.2 映射总览表**逐行一致**（同一 UC 集合、同一 Story 归属）；`revision` 变更即下游需同步修订。
- 每 Story ≥1 UC；每 UC ≥1 条可证伪的 `acceptance`。
- 校验：`node scripts/check-contract.mjs` 的用例册分支（结构 + ID 唯一 + Story 引用存在）。

---

## 拆解决策规则

| 问题 | 决策 |
|------|------|
| 一个 Story 拆几个用例？ | 按「用户操作粒度」拆：一次完整的用户交互为一个用例（如"填写并提交"为一个，"暂存草稿"为另一个） |
| AI 交互类 Story 怎么拆？ | 拆为「触发 AI 操作」+「查看 AI 结果」+「AI 失败降级」三个用例 |
| 状态流转类 Story 怎么拆？ | 状态变更作为用例的后置条件，不单独拆为用例 |
| 多个 Story 对应同一页面怎么办？ | 各自独立拆解，在用例的「界面关联」字段标注同一页面 |
| Story 的验收条件跨多个用例怎么办？ | 在用例组中分配，每个验收条件至少被一个用例覆盖 |
| 澄清条目未结论的怎么办？ | 在用例「澄清依赖」字段标注，用例按当前最优理解编写，待澄清结论后修订 |
| 用例涉及多个角色怎么办？ | 主要参与者写在「参与者」字段，其他角色在流程中标注 |

---

## 与其他技能的协作

```
需求阶段产出物
  │
  ▼
use-case-decomposition    ← 本技能（产出用户用例文档）
  │
  ▼
┌─────────────────────────────────────────────┐
│                                             │
  ▼                                           ▼
five-level-assembly                    server-api-contract
（前端五级拆解，以用户用例为入口）        （API 契约设计，以用户用例为入口）
  │                                           │
  ├──────────────────────┐                    ├──────────────────────────────┐
  ▼                      ▼                    ▼                              ▼
module-component-dev    page-component-dev   server-domain-dev          server-service-dev
                                             server-infrastructure-dev
```

**协作要点**：
- `use-case-decomposition` 是 `five-level-assembly` 和 `server-api-contract` 的**上游输入**
- 下游技能以**用户用例**（而非用户故事）为入口开展工作
- 用例中的「界面关联」字段指导 `five-level-assembly` 的页面拆解
- 用例中的「主流程/备选流程」字段指导 `server-api-contract` 的 API 端点设计
- 用例中的「业务规则」字段指导 `server-service-dev` 的 Command.check() 校验逻辑

---

## 检查清单

- [ ] 每个 Story 至少有 1 个用例覆盖
- [ ] 每个用例标注了所属用户故事（Story-Sxx）
- [ ] 每个用例包含完整结构（ID/Story/参与者/前置/后置/主流程/备选/异常/业务规则）
- [ ] 主流程步骤可追溯到 flowchart 泳道图/时序图
- [ ] 字段级细节可追溯到 spec-document REQ-xxx
- [ ] 术语使用与 terminology.md 一致
- [ ] AI 相关用例标注了降级处理流程
- [ ] 状态流转用例的后置条件与 flowchart 状态机一致
- [ ] 澄清依赖已标注（CLARIFY-xxx）
- [ ] 页面覆盖校验通过（prototype-design 页面映射表）
- [ ] 验收条件覆盖校验通过（GIVEN-WHEN-THEN 全覆盖）
- [ ] 产出了 Story 与用例映射总览表
- [ ] 产出了用例与页面覆盖矩阵

---

## 深入参考

- `docs/01-requirements/project-scope/<version>/project-scope.md` - 用户故事来源（上游核心输入）
- `docs/01-requirements/terminology/<version>/terminology.md` - 术语统一参照
- `docs/01-requirements/flowchart/<version>/flowchart.md` - 流程/状态机/业务规则来源
- `docs/01-requirements/spec-document/<version>/spec-document.md` - 功能需求/数据实体/非功能需求来源
- `docs/01-requirements/clarification/<version>/requirement-clarification.md` - 待澄清事项
- [five-level-assembly](skills/five-level-assembly/SKILL.md) - 下游消费方（前端五级拆解）
- [server-api-contract](skills/server-api-contract/SKILL.md) - 下游消费方（API 契约设计）
