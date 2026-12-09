# 分派表精确匹配规则

> PM 编写分派单的硬门禁（runtime 版 dispatch-gate 声明协议已随调度执行段迁至 multi-agent-coordination/references/dispatch-gate.md，由 captain 执行）。

**分派单每一条目都必须来自分派表的精确匹配。未查表不得写入条目。**

每条任务写入分派单前，必须执行以下校验链：

1. **读表**：读取 [../multi-agent-coordination/references/agent-registry-snapshot.md](../multi-agent-coordination/references/agent-registry-snapshot.md)「任务类型 → Agent/Skill 分派表」
2. **精确匹配**：在分派表中查找 `task.task_type`，**必须完全相等**，不允许模糊匹配、语义联想或近似映射
3. **能力校验**：查表得到 `agent_id` 后，核对快照「各 member skill 清单」节，确认 `skill_id` 存在于该 member 的清单中
4. **三元组写入分派单**：条目必须含 dispatch-match 三元组，格式：

```
- dispatch-match: task_type={实际 task_type} / agent_id={分派表匹配的 agent_id} / skill_id={分派表匹配的 skill_id}
```

5. **不匹配处理**：如果 `task_type` 在分派表中无精确匹配 → 条目标记 `pending_reasons: unknown_task_type`，**不尝试语义推演**，直接升级到 decision-report

**禁止行为**：

- 禁止不查表直接写分派条目（即使认为"很明显该用哪个 member"）
- 禁止看到 task 描述中的关键词（如「HTML」「前端」「开发」）后自行推断 member
- 禁止在分派表中找不到匹配时换用语义相似的 task_type（如把 `interactive-design` 换成 `page-dev`）
- 禁止写入分派表映射之外的 agent_id / skill_id 组合

> **无匹配时应改为**：条目标记 `pending_reasons: unknown_task_type` 并升级 decision-report，不写入本分派单明细。

> **设计原理**：LLM 天然倾向语义匹配。本规则通过强制查表 + 三元组落单阻断语义推断路径，确保 captain 拿到的分派单条目严格由分派表驱动、可被 dispatch-gate 原样复核。
