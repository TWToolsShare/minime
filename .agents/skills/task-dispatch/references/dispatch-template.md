# 任务分派单模板

> PM 产出、captain 消费执行的文档模板。落盘路径：`docs/00-project-management/task-dispatch/{version}/task-dispatch.md`（路径按项目文档约定）。

---

# 任务分派单

> 项目：{项目名} · 版本：{版本号} · 日期：{日期} · 编制：pm · 执行方：captain

## 分派概要

- 本轮分派任务总数：{N}（assignments {n} / pending {m}）
- 覆盖 member：{agent_id 列表}
- 可并行批次建议：{批次说明（依据分派表并行执行约束）}
- 依赖说明：{上游未完成项及其解锁条件}

## 分派明细

### T-{id} {任务名}

- **dispatch-match**: task_type={task_type} / agent_id={agent_id} / skill_id={skill_id}
- **优先级**: {P0|P1|P2} · **依赖**: {依赖任务 ID 或「无」}
- **任务描述**: {做什么，含产出物}
- **验收标准**:
  1. {可核验的验收条目}
  2. {…}
- **上下文清单 (context_files)**:
  - {原始文档索引路径}
  - {上游产物路径}
- **估算**: 规模 {S|M|L} · max_rounds 建议 {5|20|50}
- **代码精简强度**: {lite|full|ultra}
- **风险与禁令**: {免疫规则核查结果，无则写「无」}
- **并行批次**: {批次号或「串行」}

（每条任务一个 H3 块，逐条复制）

## 待定任务

| task_id | task_type | pending_reasons | 处置建议 |
|---------|-----------|-----------------|---------|
| {id} | {task_type} | {unknown_task_type / blocked_by_dependency / priority_deferred} | {升级 decision-report / 等待依赖 / 下轮分派} |

## 免疫规则核查记录

- 已核查的免疫规则：{规则 ID 或条目}
- 触发条目：{T-id 列表}
- 未触发说明：{历史失败模式与本轮任务的匹配结论}

---

## 模板使用说明

- 「分派明细」每条任务必含 dispatch-match 三元组（来自分派表精确匹配，见 references/dispatch-gate.md）
- 估算字段使用 task-estimation 的 S/M/L/XL 体系；XL 任务不出现在分派明细，先拆分后入单
- 本单是**数据交付物**：不写 invoke_agent 调用序列、断点续跑等执行指令（执行协议归 captain 侧 multi-agent-coordination）
