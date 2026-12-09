---
name: "plan-breakdown"
description: "Plans development globally at the start of the development stage: decomposes all user stories (with their use cases) into a prioritized, dependency-ordered plan.json carrying unit tests per use case and integration test per story. Invoke when entering the development stage, when PM plans/schedules development work, or when user mentions 开发计划, 任务拆解, 排期, plan, sprint planning."
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/plan-breakdown；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->

# 开发计划拆解技能 (Plan Breakdown)

> **定位**：**开发阶段入口**的 PM 角色技能。把需求阶段产出的**全部** Story/UseCase 一次性规划为可执行的开发计划（`plan.json`），供逐故事开发消费。
> **输入**：`docs/01-requirements/` 的用例文档（`use-case-decomposition` 产出）、`docs/02-design/` 的设计产物（ddd-design / api-contract / 组件规划，如已就绪）。
> **输出**：`docs/00-plan/plan.json`（机读，契约见 `spec/integration-contract.md` §1）+ `docs/00-plan/plan.md`（其渲染，人读）。

---

## 触发条件

- 进入**开发阶段**（首次规划）；或上一循环**收口后**再次规划。
- 用户提到「开发计划 / 任务拆解 / 排期 / 迭代规划 / plan / sprint」。

## 核心原则：全局优先，禁止"只排下一批"

**计划必须一次性覆盖当前全部已知 Story**——含优先级与依赖 DAG。只排"接下来几个任务"会导致计划在执行中不停变动。局部追加只能通过**显式修订**（见「计划生命周期」）进行。

## 核心流程

```
Step 1  汇总 Story/UseCase（来自用例文档）
Step 2  标注每 Story 的 priority 与 depends_on（故事级依赖）
Step 3  每 UseCase 挂 dev_tasks（task_type 见下表）+ unit_tests（选择器）
Step 4  每 Story 挂 integration_test（选择器）
Step 5  拓扑排序（depends_on）× 优先级（P0>P1>P2）→ 逐故事执行序列
Step 6  产出 plan.json + plan.md；计算 planHash；定稿冻结（revision=1）
```

## dev_task 类型（对齐任务类型词表）

`dev_tasks[].task_type` 取值来自工程采用的开发任务类型词表（与运行时注册表对齐；完整清单见脚手架 `maintain/spec/task-types.json`，漂移由 `scripts/check-task-types.mjs` 检查）：

| 层 | task_type |
|---|---|
| 后端 Domain | `domain-implementation` |
| 后端 Service | `service-implementation` |
| 后端端点 | `resource-implementation` / `operation-implementation` / `derive-implementation` / `deriving-implementation` / `schedule-implementation` / `message-implementation` |
| 前端组件 | `atomic-dev` / `basic-dev` / `module-dev` / `layout-dev` / `page-dev` / `lifecycle-dev` |
| 组装/构建 | `server-assembly` / `server-build-config` / `frontend-assembly` |

> 每个 `dev_task` 对应一次开发委派/提交；一个 UseCase 通常由 1~N 个 `dev_task` 组成（按所在层拆解）。

**包名硬约束**：server 选择器（`unit_tests[].selector` / `integration_test.selector`）的包名必须取自工程事实源——`.scaffold/params.json` 的 `packageName`（旧工程兼容 `package`）；工程尚未纳管时取 `plan.json` 根级 `scaffold.package`。禁止臆造 `com.acme.demo.*` 等示例包名；`check-selectors` 会按工程包名前缀校验，不符即失败。

## 脚手架编排任务注入（顶层 dev_tasks）

工程计划必须把「初始化脚手架」与「升级脚手架」显式排成工作单元，且**只能作为顶层 `dev_tasks`**（不得放进 UseCase 的 `dev_tasks`，避免与单测义务混淆）：

| 触发条件 | 注入位置 | task_type |
|---|---|---|
| 工程缺 `.scaffold/manifest.json` | `plan.json` 顶层 `dev_tasks` | `scaffold-init` |
| `status --gate` 报落后（`behind: true`） | `plan.json` 顶层 `dev_tasks`（06 阶段执行） | `scaffold-upgrade` |

- 同时在 `plan.json` 增加根级 `scaffold` 块（`name` / `org` / `package` / `profiles`），供 `scaffold-init` 取身份；该字段可缺省，不改变既有校验。
- **注入/编辑后必须重算 `planHash` 并 `revision+1`**：plan-adapter 会复算摘要，漏算会被直接判「摘要不一致」拒绝。校验失败时先重跑本技能注入或修正 `plan.json` 后重算摘要。

## 计划生命周期（循环修订）

研发是**循环**的：PM 会在项目周期内反复规划。计划因此是"**每次规划产出一个新版本**"：

1. 定稿 = 冻结：`revision` + `planHash`；执行期**不得随手改**。
2. 变更 = **显式修订**：`revision+1`、重算 `planHash`、并**作废在途的"故事/收口"义务**。
3. 任务与测试结果**绑定 revision**；跨 revision 结果不可混用。

### `planHash` 计算（唯一口径）

```
planHash = "sha256:" + sha256hex( canonicalize(plan \ { planHash, generatedAt }) )
```

- `canonicalize`：删除根级 `planHash` 与 `generatedAt` 后，对象键递归按 JS 字符串序排序、数组保持原序、JSON 标准紧凑序列化；UTF-8 编码；输出 64 位小写 hex。不裁剪字符串、不做 Unicode 归一化；非有限数、重复 JSON 键须拒绝。
- `revision`、`taskTypeVocabulary` 及未知扩展字段均入摘要（词表刷新即视为计划变更，需同步修订）；`generatedAt` 只作审计，不参与 hash，但仍按必填校验。
- 校验方（`check-contract.mjs` / `test-gate.mjs`）按同一算法复算比对，算法变更视为不兼容变更（`schemaVersion` 递增）。

## 完成标准

- `plan.json` 通过结构校验（契约 §1 字段齐全；`task_type` ∈ 词表；`depends_on` 无环）。
- 每 Story 有 `priority`、`depends_on`、`integration_test`；每 UseCase 有 `acceptance`、`unit_tests`、`dev_tasks`。
- 产出排序后的执行序列；`plan.md` 与 `plan.json` 一致。

## 相关技能

- 上游：`use-case-decomposition`（Story/UC 来源）、`test-design`（独立产 `test-design.json`，**不进本计划的 `plan.json`**；两者以 `(Story, UC)` join）。
- 下游：各 `*-dev`（逐用例开发，随码带单测）、`unit-test-dev`、`integration-test-dev`。
- 门禁：`scripts/test-gate.mjs`（用例/故事/收口三节点），其选例集合 = `plan.json` × `test-design.json` 的 join 结果。
