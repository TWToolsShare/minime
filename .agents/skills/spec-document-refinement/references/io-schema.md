> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# 输入/输出 Schema

## 输入

```yaml
input:
  spec_document: object         # 原始需求规格说明书（来自 requirements-agent 的 spec-document）
  prototype: object             # 产品原型（来自 prototype-design，可选）
  interactive_prototype: object # 可交互原型（来自 interactive-prototype，可选）
  high_fidelity: object         # 高保真设计（来自 high-fidelity，可选）
  user_test_results: object[]   # 用户测试结果（如有）
  design_feedback: string[]     # 设计反馈
  business_rules_updated: string[] # 更新后的业务规则
```

## 输出

```yaml
output:
  refined_spec_document:
    metadata:
      title: string
      version: string
      status: "draft" | "review" | "approved"
      authors: string[]
      last_updated: string
    sections:
      - section_id: string
        title: string
        content: string
        additions: string         # 新增内容（来自设计产物）
        modifications: string     # 修改内容（相比原始版）
        deletion_flags: string[]  # 删除标记
    appendices:
      - id: string
        title: string
        type: "prototype" | "interactive_prototype" | "high_fidelity" | "user_test_result"
        content: object
    design_artifacts:
      prototypes:
        - id: string
          type: string
          page_count: number
          source: string
      design_tokens:
        color_palette: object
        typography: object
        spacing: string[]
      interaction_coverage: number%
    verification:
      requirements_traceability:
        - requirement_id: string
          covered_by: string[]    # 设计元素/页面
          verification_status: "verified" | "partial" | "uncovered"
      completeness_checklist:
        - item: string
          status: "done" | "pending" | "not_applicable"
    version_history:
      - version: string
        date: string
        changes: string
        author: string
        type: "addition" | "modification" | "deletion"
```
