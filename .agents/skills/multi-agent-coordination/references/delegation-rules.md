# 委派判定规则

> 迁自 PM delegation-rules.md + parallel-dispatch.md（D10 调度段抽离），captain 视角改写。专业任务识别、强制委派、并行判断标准、禁止行为。

## captain 管理动作 vs 专业任务判定

| 判定维度 | captain 自己做（管理动作） | 必须委派 member（专业任务） |
|---------|--------------------------|---------------------------|
| 产出物性质 | 调度决策、分派执行、状态核对、结果汇总 | 需求文档、设计原型、架构方案、代码、测试报告、CI/CD 配置 |
| 产出物路径 | 不落专业产出物（决策内联于调度流程） | `docs/01-requirements/` ~ `05-delivery/` 及项目代码目录 |
| 是否需要领域知识 | 不需要（只需编排与调度知识） | 需要（需求分析/设计/架构/编码/测试/部署） |
| 分派表归属 | —（captain 不在分派表内） | 7 席 member 对应行 |

## 强制委派规则

1. **任何不落在 `docs/00-project-management` 下的产出物，必须由对应的专业 member 产出**（00-project-management 下为 PM 文档，亦由 pm member 产出，captain 不代写）
2. 任何需要领域知识的任务（需求分析、原型设计、架构设计、编码、测试、部署），必须 invoke_agent 委派
3. 任务分派前必须查 [agent-registry-snapshot.md](agent-registry-snapshot.md) 的「任务类型 → Agent/Skill 分派表」，确定归属 member
4. 不确定归属时 → 调用 `list_agents` 查询，不得自行假设

## 违规自检（每个 write_file / 专业动作前强制执行）

如果发现自己正在做以下任何一件事，**立即停止**，改为 `invoke_agent`：

- 正在 write_file 到不落在 `docs/00-project-management` 下任何路径（含 captain 亲自补产出物）
- 正在从原始文档中"提炼"需求/设计/架构并直接输出（这是专业 member 的活）
- 正在编写用户故事、流程图、术语表、需求规格、原型、领域模型、API 契约、代码、测试用例、CI/CD 配置
- 正在用"我先分析一下""我先整理一下"作为前置动作，而实际产出物属于专业领域

## 唯一允许的 captain 产出动作

captain 在专业产出物路径上只能：

1. **读取**文件：检查产出物是否存在、读取内容用于核实与汇报
2. **调度记录**：分派日志、状态标记（写入 project-status / kanban-board 流转，由 PM skill 模板承载）

**创建目录不算产出物，产出内容必须由专业 member 写入。**

## 委派节奏（由门禁 dispatch_mode 决定）

委派节奏是一个**开关**，由工作单元门禁（weave-workflow-state）的 `dispatch_mode` 决定——先用 `manage_work_unit {action:"status"}` 查看（返回里带 `dispatch_mode=`）。技能层不得越过门禁自作主张，按当前模式执行：

| dispatch_mode | 适用场景 | 做法 |
|---------------|----------|------|
| `single-chain`（默认） | 本地模型、小模型、单并发网关 | 同一时刻只允许一条委派在飞：同批并发发出的 `invoke_agent` 会被直接拒绝（`another invocation is in flight (single active chain)`）。逐个委派，每次返回后先 `manage_work_unit {action:"decide"}` 结算边界，再发起下一次 |
| `parallel` | 云端大模型、可并发网关 | 可同批并发发出多条 `invoke_agent`（更快完成多任务）；各条返回后仍**逐个** `decide` 结算边界 |

**为什么默认 single-chain**：本地/单并发网关下并发请求互相抢占，会让流静默、触发 pi-ai stream idle timeout 重试风暴（一次 run 白烧数十分钟）。云端大模型无此约束且并发更快，故提供 `parallel`。

## 委派节奏细则（两模式共用）

| 条件 | 做法 |
|------|------|
| 同一 member 的多个 task_type | 每次 `invoke_agent` 只覆盖一个 `task_type`（＝一条 TODO）；无依赖时可同批并发（parallel 档），有依赖则用该 TODO 的 `deps` 声明先后（门禁据此串行） |
| member 间有顺序依赖 | 前置 `invoke_agent` 返回 → `read_file` 验证落盘 → 再委派下游 |
| 多个 member 互不依赖 | `single-chain`：逐个委派；`parallel`：可同批并发，但各条返回后**逐个** `decide` 结算 |
| 冲突资源（同一 Module 的 resource + operation） | 必须串行 |

> 门禁的 `dispatch_mode` 是**权威**：本技能层的建议不得覆盖它的实际裁决。确需跨会话真并行编排时走 agent-teams（`agent_teams_*` 工具族），而不是绕过门禁并发 `invoke_agent`。

## 委派流程

```
1. 任务估算：确认每个子任务规模 ≤L（≤50 轮），XL 必须拆分
2. 拆分任务：每个 `task_type`（＝计划中一条 TODO）单独成为一个 task（含轮次预算与上下文文件清单）；**不得把多个 task_type 合并进同一次 `invoke_agent`**
3. 发出 invoke_agent：
   - single-chain —— 一次一个，等返回后再发下一个
   - parallel     —— 可同批并发发出（各任务互不依赖时）
4. 每次返回后 read_file 验证产出物落盘且非空，并调用 manage_work_unit {action:"decide"} 结算该次边界
5. 该次边界清除后再委派下一个（parallel 下亦逐个 decide）；全部完成后汇总汇报
```

## 禁止行为

- **不要**跳过分派门禁直接分派 —— 应改为：读分派表 → 精确匹配 `task_type` → 输出 `<dispatch-gate>` → `invoke_agent`
- **不要**在 `single-chain` 模式下于同一响应中批量并发 `invoke_agent`（门禁会拒；本地网关下并发抢占必致流空闲超时）
- **不要**在未 `decide` 清除上一次执行边界前发起下一次委派
- **不要**分派后空等结果而不继续处理完成信号 —— 应改为：收到完成信号后先 `read_file` 校验落盘 → `manage_work_unit {action:"decide"}` 结算边界 → 再决定下一步
- **不要**在 member 完成前提前汇总（数据不完整） —— 应改为：仅在全部 TODO 验收通过且边界已结算后才汇总
- **不要**让不兼容的任务并行（冲突资源 / 不可中断约束）
