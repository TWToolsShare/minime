# kanban-board 输入输出 Schema

## 输入

```yaml
input:
  project_plan: object          # 项目计划和任务清单（来自 plan-breakdown）
  agent_registry: object        # Agent/Skill 注册中心
  completed_tasks: object[]     # Agent 完成上报的任务
  human_confirmation:           # 人对物料/阶段的确认
    confirmed: boolean
    target_type: "document" | "code_story" | "milestone" | "phase"
    target_id: string
    decision: "approve" | "reject" | "rework"
    comment: string
```

## 输出

```yaml
output:
  kanban:
    documents:
      - id: string
        name: string
        category: "requirements" | "design" | "architecture" | "test_plan" | "review_report" | "project_doc"
        current_status: "未定稿" | "已定稿" | "已评审"
        status_history:
          - from: string
            to: string
            timestamp: string
            changed_by: "human"
        last_updated: string
        assigned_agent: string
    code_stories:
      - id: string
        story_name: string
        story_id: string
        sprint_id: string
        current_status: "未开发" | "开发中" | "待测试" | "测试未通过" | "待验收" | "验收未通过" | "已验收"
        status_history:
          - from: string
            to: string
            timestamp: string
            changed_by: "human"
        assigned_dev_agent: string
        assigned_test_agent: string
        last_updated: string
    pending_human_decisions:
      - type: "milestone_confirm" | "phase_transition" | "document_confirm" | "code_acceptance" | "change_impact" | "requirement_clarification"
        target_id: string
        description: string
        raised_at: string
        status: "pending" | "resolved"
    requirement_clarification_summary:
      total: number
      pending: number
      surveyed: number
      confirmed: number
```
