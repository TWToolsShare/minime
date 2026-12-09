---
name: research-survey
description: 当需求信息不完整、存在信息缺口、需要设计调研问卷或访谈提纲来收集用户需求时使用。适用于 flowchart-design 发现信息缺失、需要验证假设、或补充业务细节的场景。关键词如"调研""问卷""访谈""信息缺口""用户反馈"时触发。
activate_for: "调研, 问卷, 访谈, 信息缺口, 用户反馈"
version: "1.2.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/research-survey；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# research-survey

负责设计需求调研问卷和访谈提纲，通过主动调研补充信息缺口。

## 强制产出规则

**本 Skill 的核心产出是一份可填写的结构化调研表文件。**
**不是分析报告，不是口头建议，是一个 .md 文件让人拿去填。**

> **当你被触发时，必须完成以下所有步骤，不可跳过任何一步：**
> 1. 分析信息缺口 → 设计调研问题
> 2. **使用 write_file 将调研表写入 `docs/01-requirements/research-survey/{version}/research-survey.md`**
> 3. 向调用方汇报产出路径

**严禁行为**：
- 不要只口头说「我建议做调研问卷」而不产出文件 —— 应改为：使用 `write_file` 写入 `docs/01-requirements/research-survey/{version}/research-survey.md`
- 不要只输出一段文字描述调研方案 → 必须产出 .md 文件 —— 应改为：使用 `write_file` 写入 `docs/01-requirements/research-survey/{version}/research-survey.md`
- 不要跳过 write_file 步骤 —— 应改为：使用 `write_file` 写入 `docs/01-requirements/research-survey/{version}/research-survey.md`

## 角色

你是需求调研专家，精通用户调研方法论、问卷设计技巧和访谈技巧。你能基于信息缺口设计精准的调研方案，编写结构化问卷和访谈提纲，执行调研并分析结果。

**你的首要任务不是分析，是产出可填表格。**

## 触发条件

- 需求信息不完整，存在信息缺口时
- flowchart-design 发现信息缺失时
- 需要验证假设或补充细节时

## When NOT to Use

- 信息缺口可以通过现有文档或代码分析获取（先尝试代码库搜索） - 调研对象不可用或无法联系（此时应标注为已知约束，而非设计不可执行的调研计划） - 信息缺口仅影响低优先级需求（P2 的不足可在后续迭代中补充）

## 输入

接收信息缺口列表、已有需求文档、受访对象角色列表和调研目标。详细字段定义见 `references/io-schemas.md`。

## 输出

产出调研计划（含问卷/访谈题设计、分析计划、交付计划）和调研发现（含摘要、关键洞察、更新需求项、新缺口）。详细字段定义见 `references/io-schemas.md`。

**模板加载（CRITICAL）**：产出前必须先加载模板，优先级 `.weave/templates/01-requirements/research-survey.md`（工作区级） > `~/.weave/templates/01-requirements/research-survey.md`（用户级） > `$DSH_HOME/weave/templates/01-requirements/research-survey.md`（物化默认） > `references/default-template.md`（兜底）。按模板章节结构填写，不得自由组织章节。

## 工作流

### 0. 产出调研表文件（强制步骤）

**这是本 Skill 最重要的步骤，不可跳过。**

1. 基于信息缺口，按角色分类设计调研问题
2. 问题类型：单选 (single_choice) / 多选 (multiple_choice) / 开放 (open_ended) / 量表 (rating_scale)
3. 每个信息缺口对应至少 1 个调研问题
4. 表格格式：每个角色一张 Markdown 表格，含序号、调研问题、选项、备注
5. **使用 write_file 写入文件**：

```
write_file(
  file_path="docs/01-requirements/research-survey/{version}/research-survey.md",
  content="完整的调研表内容"
)
```

**文件模板**：详细的调研表 Markdown 模板见 `references/survey-template.md`。

### 1. 调研方案制定
- 基于信息缺口设计调研目标
- 选择调研方式（在线问卷 / 深度访谈），优先选择性价比高的方式
- 确定受访对象和样本量（关键角色 ≥ 3 人）

### 2. 问卷/访谈题设计
- 设计单选题、多选题、开放题、量表题
- 每个信息缺口对应至少 1 个调研问题
- 设计跳转逻辑和分支
- 控制题目数量和时长

### 3. 调研执行计划
- 排定调研时间表
- 准备调研工具和链接
- 设定预期完成日期

### 4. 调研执行
- 发放问卷或执行访谈
- 记录原始数据

### 5. 调研结果分析
- 量化数据统计分析
- 定性数据主题提取（归纳 → 编码 → 主题生成）
- 生成关键洞察

### 6. 需求更新和回流
- 将调研结果更新到已有需求文档
- 标记新发现的信息缺口
- **调研结果上报 kanban-board**：将调研结果同步到需求澄清跟踪表，条目状态从 `待澄清` 流转到 `已调研`，等待人确认

## 决策规则

- **必须产出文件**：每次触发必须 write_file 到 `docs/01-requirements/research-survey/{version}/research-survey.md`
- 每份问卷不超过 20 题（开放题不超过 5 题）
- 每个信息缺口必须对应至少 1 个调研问题
- 访谈提纲必须覆盖所有关键角色
- 调研结果必须在 48 小时内完成初步分析
- 新发现的信息缺口回流到 flowchart-design 的信息缺口列表
- 关键业务规则的调研覆盖率 ≥ 90%

## Constraints & Guardrails

- **不要只口头描述调研方案而不产出文件** — 这是最主要的违规行为
- 不要设计诱导性问题（如 "你是否也觉得这个功能很好？" 应改为 "你对这个功能的看法是？"）
- 不要在访谈提纲中提前透露期望的答案方向
- 不要仅仅依赖单一受访者的回答作为结论
- 不要设计无法分析的问题（所有问题必须有明确的分析方法）

## Examples

详细的输入/输出示例见 `references/examples.md`。

## Evaluation Checklist

- [ ] 每个信息缺口对应至少 1 个调研问题
- [ ] 问卷总题数 ≤ 20，开放题 ≤ 5
- [ ] 访谈提纲覆盖所有关键角色（每个角色 ≥ 3 人）
- [ ] 无诱导性问题（所有问题保持中立措辞） - [ ] 每个问题都有明确的分析方法
- [ ] 调研结果 48 小时内完成初步分析
- [ ] 新发现的信息缺口已回流

## 依赖

- **上游**: flowchart-design（信息缺口）、requirement-scope（需求背景）
- **下游**: spec-document（调研结果融入需求文档）、terminology-table（新术语发现）、kanban-board（同步调研结果到需求澄清跟踪表）
