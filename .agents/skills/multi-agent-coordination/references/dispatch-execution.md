# 委派执行协议

> 迁自 PM invocation-protocol.md 的调度执行段（D10 抽离），captain 视角改写。任务估算、断点续跑、方向确认门禁、Auto-continue、阶段转换的完整规则。

## 任务估算与拆分

**每次 invoke_agent 分派前，必须先执行任务估算。** 这是强制步骤，不可省略。

```
估算维度：产出文件数 → 预估轮次 → 规模判定（S/M/L/XL） → max_rounds 设置
```

### 强制规则

| 规则 | 说明 |
|------|------|
| **分派前必估算** | 每次 invoke_agent 调用前必须先估算，不可省略后补 |
| **单次上限 50 轮** | 轮次预算不得超过 50，这是硬限制 |
| **XL 强制拆分** | 预估 >50 轮的任务必须拆分为多个子任务，每个 ≤50 轮 |
| **轮次预算必传** | 估算后必须将轮次预算写入 invoke_agent 的 task 描述，不可留空 |
| **保守原则** | 不确定时往上一级估算，宁可多拆不冒险 |

### 估算速查

| 规模 | 预估轮次 | max_rounds | 典型场景 |
|------|---------|-----------|---------|
| S | ≤10 | 10 | 读+写 1 个文件 |
| M | 11-30 | 30 | 设计+实现一个模块 |
| L | 31-50 | 50 | 跨模块编排、多文件 |
| XL | >50 | **必须拆分** | 全量项目生成 |

> 档位与 task-estimation 权威档位一致（`../task-estimation/SKILL.md`），冲突时以 task-estimation 为准。

### 拆分策略

1. **按产出物分组**：将文件按功能域分组，每组 1-3 文件为子任务
2. **按阶段拆分**：设计 → 开发 → 组装，每阶段独立子任务
3. **无依赖并行**：拆分后无依赖的子任务在同一响应中批量调用 invoke_agent（工具并发安全，可并行执行）
4. **有依赖串联**：先调用前置任务的 invoke_agent（同步返回产出并验证落盘），再调用下游

## 上下文组装

- `task` 必须包含完整上下文、约束条件、输入文件、期望输出格式、验收标准、轮次预算与上下文文件清单
- 上下文文件清单并入 `task` 文本（invoke_agent 实际签名仅 task/agent_id/task_type/skill_id，无独立 context_files 参数），至少列明原始文档索引 `docs/00-project-management/original-docs/README.md` 及所有相关原始文档、上游产物路径
- **代码精简强度（intensity）** 按 PM 分派单传递到 task 描述：
  - `lite`：正常实现，task 中注明 "附上更简洁的替代方案建议"
  - `full`（默认）：task 中注明 "严格遵守六步决策阶梯，最短 diff 优先"
  - `ultra`：task 中注明 "YAGNI 极端模式，先删减再实现，一行能解决就质疑需求"

## 断点续跑协议（Checkpoint Resume）

**分步委派时，每个子任务分派前必须检查目标产出物是否已存在且非空。** 已存在的产出物跳过，只对缺失项分派。这样即使前次执行中断，重跑时只补缺失部分，不从头开始。

### 检查流程

```
对每个子任务：
  1. 查该子任务的目标产出物路径（项目文档阶段目录约定）
  2. 用 read_file 检查路径是否存在且非空
  3. 存在且非空 -> 跳过此子任务（checkpoint 已命中）
  4. 不存在或为空 -> invoke_agent 分派此子任务
  5. member 完成后 -> 再次 read_file 验证产出物已落盘且非空
  6. 验证失败 -> 重新分派（最多重试 2 次）
```

### 分步子任务依赖顺序表（7 席版）

| member | 分步子任务顺序（按依赖） |
|--------|------------------------|
| requirements | (1) requirement-scope → (2) flowchart-design → (3) terminology-table → (4) requirement-clarification → (5) research-survey → (6) spec-document |
| demand-design | (1) prototype-design → (2) high-fidelity → (3) interactive-prototype → (4) spec-document-refinement |
| dev-design | (1) use-case-decomposition → (2) model-design → (3) ddd-layered-design → (4) server-api-contract（产 `contracts/<模块>.yaml`）→ 组件规划 (5) atomic → (6) basic → (7) module → (8) layout → (9) page-component-planning → (10) five-level-assembly。**审查不在本席**（移交 testing 的 architecture-review / security-review） |
| dev-build（服务端线） | (1) domain-implementation → (2) service-implementation → (3) resource-implementation → (4) operation-implementation → (5) derive-implementation → (6) deriving-implementation → (7) schedule-implementation → (8) message-implementation（技能分别为 server-domain-dev / server-service-dev / server-infrastructure-dev ×6） |
| dev-build（前端线） | (1) atomic-component-dev → (2) basic-component-dev → (3) layout-component-dev → (4) module-component-dev → (5) page-component-dev |
| dev-build（组装） | project-scaffold → build-config → project-assembly |
| testing | 03 阶段：(1) test-design；05 阶段：(2) integration-test-dev / (3) architecture-review / (4) security-review（产码就绪后可并行） |
| ops | client-cicd / server-cicd（部署线按 deploy-plan → deploy-execution → release-management） |

> 服务端线与前端线**可并行**（见注册快照并行执行约束）；同线内严格按序分步。

### 通用流程示例

```
captain 分派任意多产出物 member 前：

  STEP 1: 任务估算识别目标 member 有 3+ 独立产出物 -> 触发按产出物粒度拆分
  STEP 2: 查分步子任务依赖顺序表
  STEP 3: 对每个子任务执行断点检查（read_file 存在性 + 非空 -> 跳过；缺失 -> 分派）
  STEP 4: member 完成后 read_file 验证落盘；失败重试 ≤2 次

  若某步 member 失稳（NO RESPONSE / 空响应）：
    -> 重跑时从 STEP 3 重新开始
    -> 已落盘的产出物自动跳过
    -> 只对缺失项分派
```

## 方向确认门禁（CRITICAL）

**需求分析阶段特殊规则：第一个产出物（requirement-scope / 项目范围文档）完成后，必须设置方向确认门禁，用户确认方向后才可继续后续 Skill。**

目的：避免方向理解偏差导致后续 5 个文档全部返工。requirement-scope 产出的项目范围文档（愿景、系统边界、用户角色、Epic）就是"粗略方向和范围"，在此节点确认成本最低。

**操作流程**：

1. 委派 requirement-scope → requirements 产出 project-scope.md
2. `read_file` 验证 project-scope.md 已落盘且非空
3. **经统一询问入口向用户展示项目范围文档核心内容**（愿景、系统边界、用户角色、Epic 分层），并调用 `weave_inquiry`（`kind=confirm`、`audience='human'`）询问用户是否确认方向
4. **用户确认** → 继续委派后续 5 个 Skill（flowchart-design → terminology-table → requirement-clarification → research-survey → spec-document）
5. **用户否决** → 重新委派 requirement-scope，在 task 中明确用户修正意见 → 回到步骤 2

**禁止行为**：在用户确认方向前，禁止委派 requirement-scope 之后的任何 Skill。

## 同步返回与批次推进

`invoke_agent` 为同步调用：每次调用直接返回子 Agent 的最终产出文本（`output_text`），无需轮询子 Agent 状态（DSH 运行时无 check_agent 工具）。同一响应中的多次调用并发执行、各自返回。

**收到各调用返回后的行为**：

1. 逐个读取返回的 `output_text`，`read_file` 验证产出物落盘且非空
2. 如有下一批待分派任务 → 执行任务估算 → 分派
3. 如全部完成 → 汇总所有结果，经统一询问入口 `weave_inquiry` 向人汇报确认

## 结果验证与重试

- 检查委派 member 的返回结果是否满足原始需求
- 不满足时，用更具体的指令重新调用 invoke_agent
- 多次不满足时，考虑切换到其他 skill 路由或调整任务拆解方式
- 遇到需要用户决策的问题，经统一询问入口 `weave_inquiry`（`kind=choose`/`input`、`audience='human'`）提问
- member 连续 3 次返工 → 升级 decision-report

## 阶段转换人工确认

**每个关键节点结束时，必须经统一询问入口发起阶段推进，AI 不得自行推进阶段。**

> **代码层强制**：`invoke_agent` 工具集成阶段门禁（weave-reflection-gate 包，读取 `.phase-state.yaml` 拦截越级调用），跨阶段调用下游 member 会被拦截。必须按以下流程操作才能推进阶段。

操作流程：

1. member 完成任务并上报
2. **产出物完整性检查（强制，不可跳过）**：
   - 获取当前阶段的产出物清单和路径模板（项目文档阶段目录约定）
   - 使用 `read_file` 检查每个产出物路径是否存在且非空
   - 任何必须产出物缺失或为空 → **block，不得进入步骤 3**，重新 invoke_agent 委派对应 member 补产
   - 严禁 captain 亲自 write_file 补产出物（违反"专业任务识别与强制委派"）
   - 全部存在且非空 → 进入步骤 3
3. 汇总结果并通过看板快照展示当前状态
4. 调用 `manage_phase(action=advance, target=下一阶段)`（其内部向人确认是否进入下一阶段）
5. 人做出决策（通过/不通过/返工）
6. 根据人的决策：
   - **通过**：由 `manage_phase` 写入阶段权威态（`phase_approved=true` 并推进 `current_phase` 至下一阶段）
   - **不通过/返工**：重新分派任务，不推进阶段

> **阶段状态维护**：阶段权威态由 `weave-workflow-state` 的 `manage_phase` 工具维护（approve / advance 均内含 host-verified 人工确认）；captain **不得手工编辑** `.phase-state.yaml`（该文件仅是权威态镜像候选，恢复时作废）。weave-reflection-gate 只读该文件执行门禁，不负责写入。
>
> **阶段状态文件**：`.weave/state/.phase-state.yaml`，向后兼容（不存在时默认 `01-requirements` 阶段）
