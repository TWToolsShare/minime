# execution-feedback

执行反馈学习 Skill。记录每次 Agent 任务执行的成败信号，从失败模式中提炼免疫规则，为 task-dispatch 提供门禁检查。

## 核心价值

防止已知的失败模式重复发生。例如：在 DDD 分层设计未完成时，阻止 function-realization-agent 被分派写代码任务。

## 数据文件

- `.weave/evolution/executions.json` — 执行记录
- `.weave/evolution/immunity.json` — 免疫规则

## 协作关系

| 方向 | 对方 | 说明 |
|------|------|------|
| 上游 | task-dispatch | task-dispatch 分派前调用门禁检查，完成后调用记录 |
| 下游 | 无 | 本身不调用其他 Skill |
