# decision-report 输入输出 Schema

## 输入

```yaml
input:
  project_state: object
  health_indicators: object
  escalated_issues: object[]
  gate_decisions: object[]
  recent_completions: string[]
  change_requests: object[]
  risk_register: object
  kanban_summary: object
```

## 输出

```yaml
output:
  risk_register:
    risks:
      - id: string
        category: "technical" | "schedule" | "resource" | "dependency" | "quality"
        description: string
        probability: 1-5
        impact: 1-5
        score: number
        strategy: "avoid" | "mitigate" | "transfer" | "accept"
        mitigation: string
        trigger: string
        owner: string
        status: "active" | "monitoring" | "closed"
  decisions:
    - type: "scope_change" | "priority_shift" | "resource_reallocation" | "rollback" | "risk_response"
      description: string
      rationale: string
      impact: { schedule: string, quality: string, cost: string }
      alternatives: string[]
  phase_transition_request:
    from_phase: string
    to_phase: string
    gate_verdict: "pass" | "conditional_pass" | "block"
    recommendations: string[]
    pending_human: boolean
  milestone_confirmation:
    milestone_name: string
    current_status: string
    completion: 0-100
    ai_assessment: string
    human_decision_required: boolean
  report:
    summary: string
    progress: number%
    milestone_status: object[]
    risks_top5:
      - risk_id: string
        description: string
        score: number
        mitigation: string
    next_steps: string[]
    recommendations: string[]
    human_decisions_pending:
      - type: "phase_transition" | "milestone_confirm" | "change_approval" | "quality_override"
        description: string
        raised_at: string
```
