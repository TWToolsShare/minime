> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# 输入/输出 Schema

## 输入

```yaml
input:
  business_requirements: string       # 用户原始需求描述
  target_users: string[]              # 目标用户群体
  existing_systems: object[]          # 现有系统信息（如有）
  constraints: string[]               # 约束条件
  compliance_requirements: string[]   # 合规要求（如等保、GDPR等）
```

## 输出

```yaml
output:
  project_scope:
    vision_statement: string          # 项目愿景陈述
    system_boundaries:
      in_scope: string[]              # 范围内功能
      out_of_scope: string[]          # 范围外功能
    user_roles:
      - id: string
        name: string
        description: string
        permissions: string[]
    user_stories:
      - id: string
        title: string
        as: string                    # 作为...
        i_want: string                # 我希望...
        so_that: string               # 以便...
        priority: "P0" | "P1" | "P2"
        acceptance_criteria: string[]
        INVEST_check:
          independent: boolean
          negotiable: boolean
          valuable: boolean
          estimable: boolean
          small: boolean
          testable: boolean
    epics:
      - id: string
        title: string
        stories: string[]
    non_functional_requirements:
      - category: string             # "performance" | "security" | "usability" | "reliability"
        description: string
        priority: "P0" | "P1" | "P2"
        metric: string               # 量化指标（如 "页面加载时间 < 1秒"）
    glossary_candidates:              # 术语候选（流入 terminology-table）
      - term: string
        definition: string
        context: string
  identified_gaps:                    # 发现的信息缺口（流入 requirement-clarification）
    - question: string
      context: string
      impact_docs: string[]
      severity: "blocking" | "high" | "medium" | "low"
```
