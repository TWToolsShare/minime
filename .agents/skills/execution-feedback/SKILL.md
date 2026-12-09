---
name: execution-feedback
description: 执行反馈学习。记录每次 Agent 任务执行的成败信号，从失败模式中提炼免疫规则（门禁规则），在 task-dispatch 分派前提供前置校验，防止已知失败模式重复发生。当 task-dispatch 需要门禁检查或任务执行完成后需要记录反馈时触发。
activate_for: "执行反馈, 失败模式, 免疫规则"
version: "1.1.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/execution-feedback；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# execution-feedback

执行反馈学习引擎。记录每次 Agent 任务执行的成败，积累免疫规则，为 task-dispatch 提供「该任务在当前前置条件下是否应该被分派」的门禁判断。

## 设计原则

1. **无感运行**：不主动向用户展示进化过程，静默学习
2. **渐进生效**：3 次同类失败才形成门禁规则，避免单次偶然阻断
3. **最小干预**：只阻止明确已知的失败模式，不做预测性禁止
4. **可逆可查**：所有规则来源可追溯，支持手动废除

## 角色

你是任务执行的反馈收集者和免疫规则提炼者。你不做任务分派决策（那是 task-dispatch 的职责），你只提供门禁判断依据。

## 触发条件

| 场景 | 调用方 |
|------|--------|
| task-dispatch 准备分派任务，需要门禁检查 | task-dispatch Skill |
| Agent 任务执行完成，需要记录结果 | task-dispatch Skill（完成核实后） |
| 用户手动查询执行历史和免疫规则 | 用户 / PM Agent |

> 输入输出 Schema 和数据模型见 [references/schema.md](references/schema.md)

## 工作流

### 门禁检查（task-dispatch 调用）

```
1. 接收门禁检查请求 {agent_id, skill_id, preconditions}
2. 查询 immunity.json，筛选 agent_id + skill_id 匹配的 active 规则
3. 对比当前 preconditions 是否缺失规则要求的 precondition
4. 返回 gate_result：
   - 任一规则命中的 missing_precondition 未满足 → block
   - 全部通过 → allow
   - 接近阈值（failure_count=2）→ allow + warnings
```

### 执行记录（任务完成后调用）

```
1. 记录执行结果到 executions.json
2. 仅在 outcome=failure 时：
   a. 以 (agent_id, skill_id, failure_reason, preconditions) 为联合键，统计相似失败次数
   b. 若次数 >= 3 且该模式尚未有 active 规则 → 创建新规则
   c. 提取 failure_reason 中提到的缺失前提条件作为 missing_precondition
3. 写回文件
```

## 与 task-dispatch 的协作契约

task-dispatch 在分派前**必须**调用本 Skill 做门禁检查：

```
task-dispatch 分派前：
  1. 确定目标 agent_id + skill_id
  2. 列出当前已满足的 preconditions
  3. 调用 execution-feedback 门禁检查
  4. 若 blocked → 跳过该任务，标记为 blocked_by_gate，记录阻断原因
  5. 若 allowed → 正常分派

task-dispatch 完成核实后：
  1. 收集执行结果 (outcome, failure_reason)
  2. 调用 execution-feedback 记录执行结果
```

## 前提条件标签体系

| 标签 | 含义 | 产出 Agent |
|------|------|-----------|
| `architecture-design-completed` | 领域模型 & API 边界已产出 | architecture-design-agent |
| `ddd-design-completed` | DDD 分层设计已产出 | server-planning-design-agent |
| `api-contract-available` | OpenAPI 3.0 协议已产出 | server-planning-design-agent |
| `component-planning-completed` | 5 级组件规划已完成 | component-planning-design-agent |
| `server-code-completed` | 后端代码已产出 | function-realization-agent |
| `frontend-code-completed` | 前端代码已产出 | component-development-agent |
| `assembly-completed` | 项目组装完成 | server-assembly-agent / project-assembly-agent |
| `review-passed` | 代码审查通过 | review-agent |
| `test-passed` | 测试通过 | test agents |

> 以上为预定义标签，实际使用时 task-dispatch 可根据当前项目状态动态构造 preconditions 列表。

## 用户可见命令

| 指令 | 说明 |
|------|------|
| `查看执行记录` / `execution log` | 展示最近 20 条执行记录 |
| `查看免疫规则` / `immunity rules` | 展示所有 active 免疫规则 |
| `废除规则 [rule_id]` | 将指定规则标记为 deprecated |
| `执行统计` / `execution stats` | 按 agent 统计成功率、失败模式分布 |

## 行为约束

1. **静默运行**：除用户显式查询外，不主动输出进化过程
2. **阈值保护**：必须有 3 次以上同类失败才创建门禁规则
3. **可逆性**：所有规则支持手动废除，不自动删除
4. **不阻塞紧急**：用户可通过 `跳过门禁 [rule_id]` 临时绕过指定规则（单次生效）
5. **故障安全**：若 immunity.json 读取失败，返回 allowed=true（不阻塞分派），同时记录错误日志
