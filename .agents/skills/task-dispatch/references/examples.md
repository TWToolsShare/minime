# task-dispatch Examples

## Example 1: 需求分析任务分派条目

**Input:**
```yaml
tasks:
  - task_id: "T-001"
    task_type: "requirements-analysis"
    priority: "P0"
    description: "编写项目范围文档"
```

**Expected（分派单条目）:**
```yaml
# 查分派表（../multi-agent-coordination/references/agent-registry-snapshot.md）：
# requirements-analysis → requirements / requirement-scope
assignments:
  - task_id: "T-001"
    dispatch_match: { task_type: requirements-analysis, agent_id: requirements, skill_id: requirement-scope }
    priority: "P0"
    acceptance_criteria: ["project-scope.md 含愿景/系统边界/用户角色/Epic 分层", "通过方向确认门禁"]
    context_files: ["docs/00-project-management/original-docs/README.md"]
    estimation: { size: M, max_rounds: 20 }
    intensity: "full"
```

## Example 2: 后端 DDD 设计分派条目

**Input:**
```yaml
tasks:
  - task_id: "T-003"
    task_type: "server-ddd-design"
    priority: "P0"
```

**Expected:** `server-ddd-design → dev-design / ddd-layered-design`（dispatch-match 三元组写入条目）

## Example 3: 前端代码审查分派条目

**Input:**
```yaml
tasks:
  - task_id: "T-015"
    task_type: "architecture-review"
    priority: "P1"
```

**Expected:** `architecture-review → dev-build / architecture-review`（审查任务在目标代码产出后才进入分派明细）

## Example 4: 未知 task_type

**Input:**
```yaml
tasks:
  - task_id: "T-020"
    task_type: "frontend-beautify"   # 分派表中不存在
```

**Expected:** 不写入 assignments；条目进 pending_reasons（reason: unknown_task_type），升级 decision-report。

---

## Evaluation Checklist

- [ ] 所有条目写入前已读取分派表（multi-agent-coordination 注册快照）
- [ ] 每个 task_type 都在分派表找到精确匹配的 agent_id + skill_id，三元组已落单
- [ ] 每个条目含验收标准、context_files、估算（max_rounds 建议）
- [ ] 依赖未完成的任务已标记 blocked_by_dependency
- [ ] 返工任务优先级高于新任务
- [ ] 未知 task_type 已升级到 decision-report
- [ ] XL 任务已给出拆分建议
- [ ] 免疫规则已核查并写入风险与禁令
- [ ] 全程未出现 invoke_agent 调用指令（分派单是数据，执行归 captain）
