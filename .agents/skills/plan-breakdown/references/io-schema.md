# plan-breakdown 输入输出 Schema

## 输入

```yaml
input:
  agent_registry: object
  requirements:
    - id: string
      title: string
      priority: "P0" | "P1" | "P2"
      acceptance_criteria: string[]
  domain_model: object
  api_contract: object
  server_design: object
  frontend_design: object
  project_scope: string
```

## 输出

```yaml
output:
  plan:
    sprints:
      - id: string
        goal: string
        tasks: string[]
        delivery: string
        start_condition: string
    milestones:
      - name: string
        target: string
        tasks: string[]
    tasks:
      - id: string
        title: string
        task_type: string
        target_agent: string
        target_skill: string
        sprint: string
        dependencies: string[]
        priority: "P0" | "P1" | "P2"
        estimated_effort: "S" | "M" | "L" | "XL"
        acceptance_criteria: string[]
        requirement_ids: string[]
    dependency_graph:
      nodes: string[]
      edges: { from: string, to: string }[]
    parallel_groups: string[][]
  traceability_matrix:
    requirements:
      - id: string
        title: string
        task_ids: string[]
        code_files: string[]
        status: "planned" | "partial" | "implemented" | "verified"
    coverage:
      requirement_coverage: number%
      uncovered_requirements: string[]
```
