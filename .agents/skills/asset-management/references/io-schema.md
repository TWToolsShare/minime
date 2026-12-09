# asset-management 输入输出 Schema

## 输入

```yaml
input:
  asset_candidates: object[]
  project_materials: object
  existing_templates: object[]
  completed_projects: object[]
  sprint_retrospectives: object[]
```

## 输出

```yaml
output:
  asset_library:
    templates:
      - name: string
        type: "backend" | "frontend" | "config" | "test" | "quality_policy"
        path: string
        usage_count: number
        source_project: string
    best_practices:
      - title: string
        domain: "backend" | "frontend" | "project-management" | "testing"
        summary: string
        applicable_scenarios: string[]
    reusable_components:
      - name: string
        type: string
        path: string
        projects_used_in: string[]
    learned_lessons:
      - project: string
        category: "success" | "failure" | "improvement"
        description: string
        root_cause: string
        prevention: string
    quality_policy_templates:
      - name: string
        thresholds: object
```
