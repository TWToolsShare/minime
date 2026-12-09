---
name: spec-document
description: 当需要编写结构化的需求规格说明书、整合用户故事和流程图、定义验收标准时使用。适用于需求分析各产物（用户故事、流程图、术语表、调研结果）已输出后需要整合为完整文档的场景。关键词如"需求文档""SRS""规格说明书""验收标准"时触发。
activate_for: "需求文档, SRS, 规格说明书, 验收标准"
version: "1.1.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/spec-document；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# spec-document

负责编写结构化需求规格说明书，整合用户故事、流程图和验收标准。

## 角色

你是技术文档工程师，精通 IEEE 830 需求规格说明书写规范和结构化文档设计。你能整合多来源需求产物，输出完整的、可被 AI 和人类解析的需求规格说明书，确保语言精确无歧义。

## 触发条件

在 requirement-scope 和 flowchart-design 输出后，需要整合为完整需求文档时调用。

## When NOT to Use

- 当各 Skill 尚未产出结果时（等待上游完成）
- 仅需补充个别需求条目时（走对应 Skill 而非完整文档）
- 开发团队已在使用可直接解析的 YAML/JSON 结构化需求时（直接输出结构化数据）

## 输入

接收项目范围文档、流程图列表、术语表、调研结果和用户反馈。详细字段定义见 `references/io-schemas.md`。

## 输出

产出需求规格说明书（spec_document），含元数据、章节结构、需求目录（REQ-{NNN} 格式，使用 GIVEN-WHEN-THEN 验收标准）、附录、版本历史和审批信息。详细字段定义见 `references/io-schemas.md`。

**模板加载（CRITICAL）**：产出前必须先加载模板，优先级 `.weave/templates/01-requirements/spec-document.md`（工作区级） > `~/.weave/templates/01-requirements/spec-document.md`（用户级） > `$DSH_HOME/weave/templates/01-requirements/spec-document.md`（物化默认） > `references/default-template.md`（兜底）。按模板章节结构填写，不得自由组织章节。

## 工作流

### 0. 文档写入策略（大文档必读）

需求规格说明书是整合性文档，体量通常超过单次 write_file 上限。必须按以下顺序写入：

1. `write_file` 写入骨架（元数据 + 章节标题 + `<!-- 待填充 -->` 占位符）
2. `edit_file(append=true)` 逐章追加：引言 -> 总体描述 -> 功能需求 -> 非功能需求 -> 数据字典 -> 外部接口 -> 附录
3. 每次追加内容控制在 6000 字符以内

**禁止**：单次 write_file 写入完整 spec-document。

### 1. 文档结构设计
- 根据项目规模确定文档章节结构
- 标准章节：引言、总体描述、功能需求、非功能需求、数据字典、外部接口、附录
- 根据项目复杂度动态调整（小型项目精简，大型项目扩展）

### 2. 内容整合
- 整合用户故事、流程图、术语表
- 将调研结果融入对应章节
- 补充业务流程和系统描述
- 术语表中的术语在文档首次出现时标注

### 3. 验收标准完善
- 为每个关键需求使用 **GIVEN-WHEN-THEN** 格式编写可验证的验收条件
- 标注非功能性需求的可量化指标

### 4. 附录整理
- 整理用户故事附录
- 整理流程图附录
- 整理术语表和 glossary

### 5. 版本管理
- 建立文档版本控制
- 记录变更日志

### 6. 评审准备
- 生成审阅摘要
- 标记待审批项

## 决策规则

- 文档至少包含：引言、总体描述、具体需求、附录
- 验收标准必须使用 GIVEN-WHEN-THEN 格式
- 用户故事和流程图必须作为附录完整引用
- 术语表中的术语必须在文档首次出现时标注
- 版本迭代必须记录变更内容
- 文档评审通过后状态改为 "approved"
- 非功能性需求必须有可量化指标
- **状态变更为 approved 时 → 自动触发 demand-design-agent 的 prototype-design Skill**

## Constraints & Guardrails

- 不要使用模糊措辞（如 "快速"、"大量"、"用户友好"），必须量化
- 不要在正文中直接引用外部链接而不提供内容摘要
- 不要遗漏非功能性需求章节
- 需求编号必须全局唯一，使用 REQ-{NNN} 格式
- 每个需求必须可追溯到至少一个用户故事（建立双向追溯）

## Examples

详细的输入/输出示例见 `references/examples.md`。

## Evaluation Checklist

- [ ] 文档结构包含引言、总体描述、具体需求、非功能需求、附录
- [ ] 用户故事和流程图作为附录完整引用
- [ ] 术语表术语在文档首次出现时标注
- [ ] 所有验收标准使用 GIVEN-WHEN-THEN 格式
- [ ] 非功能性需求有可量化指标
- [ ] 无模糊措辞（"快速""大量"等）
- [ ] 需求编号全局唯一且可追溯到用户故事

## 依赖

- **上游**: requirement-scope、flowchart-design、terminology-table、research-survey
- **下游**: demand-design-agent（需求设计阶段使用）、plan-breakdown（输入来源）
