# project-status 输入输出 Schema

## 输入

```yaml
input:
  agent_registry: object
  project_plan: object
  current_progress: object
  task_status: object[]
  kanban_data: object
```

## 输出

```yaml
output:
  project_state:
    phase: "init" | "design" | "development" | "testing" | "delivery"
    overall_progress: 0-100
    milestones:
      - name: string
        target_date: string
        status: "pending" | "in_progress" | "completed" | "delayed"
        completion: 0-100
        human_confirmed: boolean
    agent_statuses:
      - agent_id: string
        current_task: string
        status: "idle" | "working" | "blocked" | "done"
    blockers:
      - description: string
        severity: "high" | "medium" | "low"
        blocked_agents: string[]
  document_statuses:
    - id: string
      name: string
      category: "requirements" | "design" | "architecture" | "test_plan" | "review_report" | "project_doc"
      current_status: "未定稿" | "已定稿" | "已评审"
      last_updated: string
  code_story_statuses:
    - id: string
      story_name: string
      sprint_id: string
      current_status: "未开发" | "开发中" | "待测试" | "测试未通过" | "待验收" | "验收未通过" | "已验收"
      last_updated: string
  health_indicators:
    schedule_variance: number
    risk_level: "green" | "yellow" | "red"
    pending_confirmations: number
    unstabilized_docs: number
    failed_stories: number
```
