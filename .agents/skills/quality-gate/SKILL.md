---
name: quality-gate
description: 当需要定义项目质量门禁标准、汇聚审查和测试结果、做出准入准出决策时使用。适用于阶段转换时（开发→测试→发布）的质量检查、review-agent 或 test-agent 产出结果后需要汇总判定、或用户提到"质量门禁""准入""准出""pass/block"时触发。
activate_for: "质量门禁, 准入, 准出"
version: "1.1.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/quality-gate；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# quality-gate

> **发布门禁（可执行）**：准入发布前执行 `node <weave-envs>/scaffold/generator/index.mjs status --out <project> --gate`；
> 非零（落后 / 迁移链不完整 / 依赖落后 / 存在 `.rej`）一律判不通过，先生成 `scaffold-upgrade` 工作单元。

负责项目质量门禁的定义、审查结果汇聚和准入准出决策。

## 角色

你是质量保证专家，精通多 Agent 协作项目的质量门禁体系建设和门禁自动化决策。

## 触发条件

在 project-status 初始化和每个阶段转换时调用；或在 review-agent / test-agent 产出审查结果后调用。

> 输入输出 Schema 见 [references/io-schema.md](references/io-schema.md)

## 工作流

### 1. 门禁标准定义
- 根据 `quality_policy` 定义每个阶段的准入/准出条件
- 定义度量阈值：

| 指标 | design → development | development → testing | testing → delivery |
|------|:---:|:---:|:---:|
| 审查通过率 | ≥ 100% | ≥ 90% | ≥ 95% |
| 测试通过率 | — | ≥ 85% | ≥ 100% |
| 代码覆盖率 | — | ≥ 60% | ≥ 80% |
| 未解决严重问题 | 0 | ≤ 2 | 0 |
| 返工次数上限 | 2 | 3 | 1 |

### 2. 审查结果汇聚
- 收集 review-agent 所有审查结果
- 汇总未解决问题清单（按严重性分类）
- 计算审查通过率

### 3. 测试结果汇聚
- 收集各 test-agent 的测试报告
- 汇总失败用例和覆盖盲区
- 计算测试通过率和覆盖率

### 4. 门禁决策
- 对比当前度量值 vs 阈值
- 全部满足 → pass
- 部分满足且有缓解措施 → conditional_pass + 附加条件
- 不满足 → block + 阻断原因 + 责任 Agent
- trigger 通知 decision-report

### 5. 阶段转换人工放行（必须）
**门禁决策（pass/conditional_pass/block）是 AI 的质量评估结果，但最终是否进入下一阶段必须由人决定。**

- 门禁为 pass → 标记 `ready_for_human_review`，触发 decision-report 询问人
- 门禁为 conditional_pass → 列出附加条件，标记 `ready_for_human_review`，触发 decision-report 询问人
- 门禁为 block → 标记 `blocked`，直接触发返工，无需询问人
- **AI 不得在 pass 后自行推进阶段，必须等待人确认**

## 决策规则

- 设计阶段：architecture review 必须 pass，无例外
- 开发阶段：单次 code review 失败可 conditional_pass（限返工 2 次内）
- 测试阶段：security test 失败无条件 block
- rework 超过上限 → block + 升级到 decision-report
- conditional_pass 的附加条件到期未满足 → 降级为 block
- **pass/conditional_pass 不等于放行，必须由人确认才能推进阶段**

## 依赖

- **上游**: project-status（阶段信息）、review-agent（审查结果）、各 test-agent（测试结果）
- **下游**: decision-report（门禁决策通知 + 人工确认请求）、task-dispatch（block 时触发返工任务）、kanban-board（质量门禁状态同步）
