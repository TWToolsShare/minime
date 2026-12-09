> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# 输入/输出 Schema

## 输入

```yaml
input:
  project_scope: object           # 项目范围文档（来自 requirement-scope）
  flowcharts: object[]            # 流程图列表（来自 flowchart-design）
  terminology_table: object       # 术语表（来自 terminology-table）
  research_survey: object         # 调研结果（来自 research-survey）
  user_feedback: string[]         # 用户反馈（如有）
```

## 输出

```yaml
output:
  spec_document:
    metadata:
      title: string
      version: string
      authors: string[]
      last_updated: string
      status: "draft" | "review" | "approved"
    sections:
      - section_id: string
        title: string
        content: string           # 结构化内容
        subsections:
          - id: string
            title: string
            content: string
    requirements_catalog:         # 可追溯的需求列表
      - req_id: string            # REQ-{NNN} 格式
        type: "functional" | "non_functional"
        description: string
        priority: "P0" | "P1" | "P2"
        acceptance_criteria:      # 使用 GIVEN-WHEN-THEN 格式
          - id: string
            given: string
            when: string
            then: string
        covered_by: string[]      # 关联用户故事/流程图
    appendices:
      - id: string
        title: string
        type: "user_story" | "flowchart" | "terminology" | "data_dictionary" | "glossary"
        content: object
    version_history:
      - version: string
        date: string
        changes: string
        author: string
    approval:
      approvers: string[]
      status: "pending" | "approved" | "rejected"
      comments: string[]
```
