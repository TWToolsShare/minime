# execution-feedback Schema 和数据模型

## 执行记录输入

| 字段 | 类型 | 说明 |
|------|------|------|
| `agent_id` | string | 被分派的 Agent ID |
| `skill_id` | string | 被调用的 Skill ID |
| `task_type` | string | 任务类型（来自 AGENT-REGISTRY 分派表） |
| `outcome` | enum | `success` / `failure` |
| `failure_reason` | string? | 失败原因摘要（outcome=failure 时必填） |
| `preconditions` | string[] | 前置条件标签 |

## 门禁检查输入

| 字段 | 类型 | 说明 |
|------|------|------|
| `agent_id` | string | 待分派的目标 Agent |
| `skill_id` | string | 待调用的 Skill |
| `preconditions` | string[] | 当前已满足的前提条件标签 |

## 门禁检查输出

```yaml
gate_result:
  allowed: true | false
  blocked_by:
    - rule_id: string
      reason: string
      source_evidence: string[]
  warnings:
    - agent_id: string
      pattern: string
      failure_count: number
      threshold: number
```

## 数据模型

### `executions.json` (`.weave/evolution/executions.json`)

```json
[{
  "id": "exec_001",
  "timestamp": "2026-06-24T10:30:00Z",
  "agent_id": "function-realization-agent",
  "skill_id": "service",
  "task_type": "service-implementation",
  "outcome": "failure",
  "failure_reason": "DDD 分层设计未完成，缺少聚合根定义",
  "preconditions": ["architecture-design-completed"]
}]
```

### `immunity.json` (`.weave/evolution/immunity.json`)

```json
{
  "rules": [{
    "id": "rule_001",
    "agent_id": "function-realization-agent",
    "skill_id": "service",
    "missing_precondition": "ddd-design-completed",
    "failure_count": 4,
    "created_at": "2026-06-24T10:30:00Z",
    "status": "active",
    "evidence": ["exec_001", "exec_012", "exec_045", "exec_078"]
  }],
  "threshold": 3
}
```

规则状态：`observation(1次) → warning(2次) → active(3次) → deprecated(手动废除)`
