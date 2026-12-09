# multi-agent-coordination 输入输出 Schema

## 输入

```yaml
input:
  agent_registry: object
  active_agents:
    - agent_id: string
      agent_layer: number
      agent_role: string
      current_tasks: string[]
  dependency_graph: object
  shared_resources: string[]
  task_queue: object[]
```

## 输出

```yaml
output:
  schedule:
    parallel_batches:
      - batch_id: number
        tasks: string[]
        start_condition: string
    sequential_chain: string[]
  conflict_resolution:
    conflicts:
      - type: "resource_contention" | "output_override" | "dependency_cycle"
        agents: string[]
        resolution: string
  agent_switching:
    - agent_id: string
      from_task: string
      to_task: string
      reason: string
      save_context: object
```
