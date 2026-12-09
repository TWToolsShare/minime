> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# Examples

## Example 1: 信息缺口 → 澄清条目创建

**Input:**
```yaml
identified_gaps:
  - from_skill: "requirement-scope"
    question: "评论是否需要后台审核后才能显示？"
    context: "用户故事 US-005 发表评论，验收标准未明确审核流程"
    impact_docs: ["DOC-001", "DOC-002"]
    severity: "blocking"
```

**Expected Output:**
```yaml
clarifications:
  - id: "CLARIFY-001"
    question: "评论是否需要后台审核后才能显示？"
    context: "用户故事 US-005 发表评论，验收标准未明确审核流程"
    status: "待澄清"
    source_skill: "requirement-scope"
    severity: "blocking"
    assigned_researcher: "research-survey"
    impact:
      docs: ["DOC-001", "DOC-002"]
      stories: ["US-005"]
```

## Example 2: 调研完成后等待人确认

**Input:**
```yaml
research_results:
  - clarification_id: "CLARIFY-001"
    findings: "调研结果显示 80% 受访者选择先发后审，20% 选择先审后发"
    recommendation: "建议采用先发后审，配套敏感词过滤"
```

**Expected:**
```yaml
clarifications:
  - id: "CLARIFY-001"
    status: "已调研"
    survey_reference: "SRVY-001"
    # 等待人确认
pending_confirmations:
  - id: "CLARIFY-001"
    question: "评论是否需要后台审核后才能显示？"
    research_summary: "调研显示 80% 选择先发后审，建议采用先发后审 + 敏感词过滤"
```
