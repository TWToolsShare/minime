# quality-gate 输入输出 Schema

## 输入

```yaml
input:
  project_phase: string
  phase_transition: { from: string, to: string }
  review_results:
    architecture_review: object
    code_review: object[]
  test_results:
    functional_test: object
    security_test: object
    stress_test: object
  quality_policy: object
```

## 输出

```yaml
output:
  gate_decision:
    gate_id: string
    phase: string
    verdict: "pass" | "conditional_pass" | "block"
    conditions:
      - description: string
        deadline: string
    block_reasons:
      - category: "review_failed" | "test_failed" | "coverage_insufficient" | "unresolved_blockers"
        detail: string
        owner: string
  quality_scorecard:
    review_pass_rate: number%
    test_pass_rate: number%
    code_coverage: number%
    unresolved_critical: number
    rework_count: number
  trend:
    score_trend: "improving" | "stable" | "declining"
    rework_trend: "decreasing" | "stable" | "increasing"
```
