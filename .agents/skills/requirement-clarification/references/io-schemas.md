> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# 输入/输出 Schema

## 输入

```yaml
input:
  identified_gaps:                # 发现的信息缺口
    - from_skill: string          # 发现方（requirement-scope / flowchart-design / spec-document）
      question: string            # 待澄清问题
      context: string             # 问题上下文（从哪个需求/流程中产生）
      impact_docs: string[]       # 受影响的文档 ID
      severity: "blocking" | "high" | "medium" | "low"
  existing_clarifications: object[]  # 已存在的澄清条目（持续更新）
  research_results: object[]      # 调研结果（来自 research-survey）
  human_answers:                  # 人的答复（来自统一询问入口 weave_inquiry）
    - clarification_id: string
      answer: string
      confirmed: boolean
```

## 输出

```yaml
output:
  clarifications:                 # 需求澄清跟踪表（写入 docs/01-requirements/clarification/{version}/requirement-clarification.md）
    - id: string                  # 如 CLARIFY-001
      question: string            # 待澄清问题
      context: string             # 问题背景
      status: "待澄清" | "已调研" | "已确认" | "已关闭"
      source_skill: string        # 发现方
      severity: "blocking" | "high" | "medium" | "low"
      assigned_researcher: string # 负责调研的 Skill（research-survey 或人力）
      survey_reference: string    # 关联的调研问卷 ID（如有）
      human_answer: string        # 人给出的最终答复
      resolved_at: string         # 确认时间
      impact:
        docs: string[]            # 受影响的文档
        stories: string[]         # 受影响的故事
      status_history:
        - from: string
          to: string
          timestamp: string
  summary:
    total: number
    pending: number               # 待澄清
    surveyed: number              # 已调研
    confirmed: number             # 已确认
    closed: number                # 已关闭（无需处理）
  pending_confirmations:          # 已调研待确认（上报看板）
    - id: string
      question: string
      research_summary: string
```
