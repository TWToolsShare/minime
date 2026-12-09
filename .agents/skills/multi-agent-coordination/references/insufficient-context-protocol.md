# 下游信息不足处理协议

> 迁自 task-dispatch（D10 调度段抽离），captain 视角改写。captain 分派执行时对 `<runtime-control type="insufficient-context">` 信号的响应协议。

当下游 member 返回 `<runtime-control type="insufficient-context">` 时，captain 必须按以下协议响应：

```
1. 解析 insufficient-context 报告中的 <missing> 字段，识别缺失的输入项
2. 根据缺失项的类型，确定应该由哪个上游 member 补充：
   - user_stories / spec_document / flowcharts → requirements
   - prototype / design_system → demand-design
   - model / ddd / api_contract → dev-design
   - 原始文档缺失 → 委派 pm 的 collect-documents 补充
3. 将当前下游任务标记 blocked_by_upstream，记录 blocking_reason
4. 调用 invoke_agent 唤起上游 member 补充缺失产出：
   invoke_agent(agent_id="requirements", task="补全设备管理模块的 {缺失项}...，task 描述中附缺失项相关的上下文文件路径清单")
5. 上游同步返回产出后，重新分派下游 member（task 描述中附更新后的上下文文件清单）
```

**禁止行为**：

- 不要忽略 insufficient-context 信号，直接重新分派同一任务 —— 应执行前面第 4 步的 `invoke_agent` 唤起上游
- 不要在上游产出补全前分派被阻塞的下游任务（同一响应中的批量调用同样须先等上游完成）—— 应执行前面第 4 步的 `invoke_agent` 唤起上游，待上游返回产出后再重新分派
- 不要跳过上游补充环节直接在 task 描述中口头补充信息 —— 应执行前面第 4 步的 `invoke_agent` 唤起上游产出缺失项
