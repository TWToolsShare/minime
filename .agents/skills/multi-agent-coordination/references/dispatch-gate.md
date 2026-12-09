# 分派表硬门禁

> 迁自 task-dispatch（D10 调度段抽离），读表目标改为本 skill 内注册快照。captain 执行 invoke_agent 前的门禁协议。

**本步骤是调用 invoke_agent 的前置条件。未执行本步骤不得启动分派。**

每次分派任务前，必须执行以下校验链：

1. **读表**：读取本 skill 的 [agent-registry-snapshot.md](agent-registry-snapshot.md)「任务类型 → Agent/Skill 分派表」
2. **精确匹配**：在分派表中查找 `task.task_type`，**必须完全相等**，不允许模糊匹配、语义联想或近似映射
3. **能力校验**：查表得到 `agent_id` 后，核对目标 member 的 skill 清单（快照「各 member skill 清单」节），确认 `skill_id` 存在于该 member 的清单中
4. **强制输出分派结论**：分派前必须输出以下结构化声明（不可省略）：

```
<dispatch-gate>
  <task_type>{实际 task_type}</task_type>
  <dispatch-match>
    <agent_id>{分派表匹配的 agent_id}</agent_id>
    <skill_id>{分派表匹配的 skill_id}</skill_id>
  </dispatch-match>
  <agent-capability-check>{目标 member 是否确实拥有该 skill}</agent-capability-check>
</dispatch-gate>
```

5. **不匹配处理**：如果 `task_type` 在分派表中无精确匹配 → 立即标记 `pending_reasons: unknown_task_type`，**不尝试语义推演**，直接升级到 decision-report

**禁止行为**：

- 禁止跳过读表直接 invoke_agent（即使认为"很明显该用哪个 member"）
- 禁止看到 task 描述中的关键词（如「HTML」「前端」「开发」）后自行推断 member
- 禁止在分派表中找不到匹配时换用语义相似的 task_type（如把 `interactive-design` 换成 `page-dev`）
- 禁止不输出 `<dispatch-gate>` 就调用 invoke_agent

> **正确流程**：读表 → 精确匹配 → 输出 `<dispatch-gate>` → `invoke_agent`。

> **设计原理**：LLM 天然倾向语义匹配。本门禁通过强制结构化输出阻断语义推断路径，确保分派逻辑严格由分派表驱动。
