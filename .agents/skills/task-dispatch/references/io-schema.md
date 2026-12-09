# task-dispatch 输入输出 Schema

## 输入

```yaml
input:
  tasks:
    - task_id: string
      task_type: string
      priority: "P0" | "P1" | "P2"
      description: string
      dependencies: string[]
      sprint_id: string
      context: object
  agent_statuses: object[]
  dependency_graph: object
  intensity: "lite" | "full" | "ultra"
```

## 输出（分派单文档结构）

```yaml
output:
  dispatch_plan:
    assignments:
      - task_id: string
        dispatch_match:
          task_type: string
          agent_id: string
          skill_id: string
        priority: "P0" | "P1" | "P2"
        acceptance_criteria: string[]
        context_files: string[]
        estimation:
          size: "S" | "M" | "L"
          max_rounds: int          # 建议值，captain 分派时传入 invoke_agent
          split_suggestion: string  # XL 任务必填
        intensity: "lite" | "full" | "ultra"
        risk_notes: string[]        # 免疫规则核查结果
        parallel_batch: int         # 可并行批次建议（可选）
    pending_reasons:
      - task_id: string
        reason: "blocked_by_dependency" | "unknown_task_type" | "priority_deferred"
```

> 分派单是文档交付物：captain 消费 assignments 执行 invoke_agent 调度（执行协议见 multi-agent-coordination）；本 Skill 自身不发起 agent 调用。
