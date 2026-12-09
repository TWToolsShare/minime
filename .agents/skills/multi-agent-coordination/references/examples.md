# multi-agent-coordination Examples

## Example 1: 并行调度决策

**Input:**
```yaml
agent_registry:
  并行执行约束:
    - "dev-build 服务端实现线与前端组件线可完全并行"
    - "testing 安全测试线与功能测试线可并行（须在 dev-build 完成后）"
active_agents:
  - agent_id: "dev-design"
    current_tasks: ["T-001"]
    status: "done"
```

**Expected:**
```yaml
schedule:
  parallel_batches:
    - batch_id: 1
      tasks: ["T-002", "T-003"]
      start_condition: "dev-design model-design 完成"
```

---

## Example 2: 分派门禁（dispatch-gate）

**Input:**
```yaml
task:
  task_type: "requirements-analysis"
  description: "编写项目范围文档"
```

**Expected（分派前必须输出的声明）:**
```
<dispatch-gate>
  <task_type>requirements-analysis</task_type>
  <dispatch-match>
    <agent_id>requirements</agent_id>
    <skill_id>requirement-scope</skill_id>
  </dispatch-match>
  <agent-capability-check>requirements skill 清单含 requirement-scope，校验通过</agent-capability-check>
</dispatch-gate>
```

---

## Evaluation Checklist

- [ ] 分派前已读取 agent-registry-snapshot.md 并输出 `<dispatch-gate>` 声明
- [ ] 每次 invoke_agent 前已完成任务估算（≤50 轮，max_rounds 必传）
- [ ] 分步委派前已执行断点检查（read_file 产出物存在性）
- [ ] 并行批次符合注册快照的并行执行约束
- [ ] 互斥资源（共享文件）已串行化
- [ ] 不可中断任务未被上下文切换
- [ ] 完成核实已 read_file 验证落盘且非空，并经人工确认
- [ ] 循环依赖已检测并上报
- [ ] captain 全程未亲自产出专业交付物
