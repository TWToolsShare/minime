# project-materials 输入输出 Schema

## 输入

```yaml
input:
  project_state: object
  completed_tasks: object[]
  changes: object[]
  meeting_notes: string
  sprint_retrospective: object
  kanban_data: object
```

## 输出

```yaml
output:
  materials:
    changelog:
      - version: string
        date: string
        changes: string[]
        author: string
    architecture_docs:
      - title: string
        path: string
        status: "未定稿" | "已定稿" | "已评审"
    code_stories:
      - story_id: string
        story_name: string
        status: "未开发" | "开发中" | "待测试" | "测试未通过" | "待验收" | "验收未通过" | "已验收"
        completed_files: string[]
    task_records:
      - task_id: string
        status: "done" | "rework"
        output_path: string
        review_notes: string
        human_confirmed: boolean
    sprint_logs:
      - sprint_id: string
        goal: string
        completed_tasks: string[]
        retrospective: string
    project_diary:
      - date: string
        summary: string
        key_decisions: string[]
        blockers: string[]
  asset_candidates: object[]
```
