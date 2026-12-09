# 集成契约（脚手架 ↔ DSH 预留接口）

> **定位**：脚手架与 DSH 工具层之间的**稳定、版本化接口**。本文件只定义接口，**不实现、不依赖 DSH**。
> 日后集成时，DSH 侧只需写**适配器**（读计划 → 建工作单元；读测试结果 → 结算），**不改脚手架产物结构**。
> 互补文档：[dev-loop.md](./dev-loop.md)（研发循环 SSOT）。

---

## 0. 契约清单与版本

| 契约 | 产物 | 生产方 | 消费方（脚手架内） | 未来 DSH 适配 |
|---|---|---|---|---|
| **计划** | `docs/00-plan/plan.json` | `plan-breakdown`（PM） | 各 `*-dev`、`test-gate` | `plan.json → WorkUnit.start(todos)` |
| **测试结果** | `.weave/test/test-result-<runId>.json` | `scripts/test-gate.mjs` | 计划校验、人工/AI | `result.passed → settle(acceptance_passed)` |
| **节点语义** | 本文件 §3 映射表 | — | — | 节点 ↔ 生命周期事件 |
| **task_type 词表** | `spec/task-types.json` | 从 DSH 注册表快照 | `plan-breakdown` | 分派表直配 |

- 所有契约带 `schemaVersion`（SemVer）。**破坏性变更 → 主版本 +1**，并同步更新本文件与消费方。
- 变更规则：**只增字段（次版本）**为兼容变更；**删 / 改字段名（主版本）**为破坏变更，须提供迁移。

> **校验载体**：`scripts/check-contract.mjs`（生成工程内，`--auto` 扫描产物；脚手架 CI 亦以之校验 `spec/examples/*.sample.json`，实现「样例即契约」）。校验结构 / 取值域（`scope.kind`、`runtime`、`status` 等）/ 引用完整性（`depends_on` 存在、无环）/ 汇总自洽 / `target` 格式，并强制 `schemaVersion` 主版本（§0.1）。

> **02 设计产物（不属于 DSH 适配契约）**：`spec/flow.contract.json` 的 `artifacts` 登记低保真 / 高保真 / 可交互原型 / 需求完善的路径、`requires` 前置链与门禁；由 `scripts/flow.mjs check` 判定「跳步」与内容闸（`check-design-doc` / `check-prototype`），口径见 [dev-loop.md](./dev-loop.md) §10。

### 0.1 `schemaVersion` 冻结策略

| 版本位 | 触发 | 兼容性 | 脚手架侧动作 |
|---|---|---|---|
| 主 `X` | 删字段 / 改字段名 / 改字段语义 / 收紧取值域 | **破坏** | 提供「旧 → 新」迁移（`migrations/` 承载）；更新本文件与所有消费方 |
| 次 `Y` | **只增**可选字段 / 增枚举取值 | 兼容 | 消费方忽略未知字段即可；无需迁移 |
| 补丁 `Z` | 文档澄清 / 示例更新，结构不变 | 兼容 | 无 |

- **初始冻结版本**：`plan.json` 与 `test-result.json` 均为 `1.0.0`。
- **产出即打版**：生产方写文件时必须带 `schemaVersion`；消费方（含未来 DSH 适配器）**必须校验主版本**，主版本不匹配时拒绝并提示迁移。
- **样例即契约**：`spec/examples/*.sample.json` 与本文件同步演进，作为字段含义与取值的**可执行参照**（改动契约时须同步更新样例）。

---

## 1. 计划契约 `plan.json`

> 完整样例见 [`examples/plan.sample.json`](./examples/plan.sample.json)。

```json
{
  "schemaVersion": "1.0.0",
  "revision": 1,
  "planHash": "<sha256(规范化计划体)>",
  "taskTypeVocabulary": "<对齐的 DSH 注册表快照标识：见 spec/task-types.json 的 vocabularyHash>",
  "generatedAt": "2026-10-11T00:00:00Z",
  "stories": [
    {
      "id": "Story-S01",
      "title": "…",
      "priority": "P0",
      "depends_on": ["Story-S00"],
      "integration_test": { "selector": "com.acme.demo.DemoIT", "target": "server:app-demo" },
      "use_cases": [
        {
          "id": "UC-001",
          "title": "…",
          "acceptance": ["GIVEN … WHEN … THEN …"],
          "unit_tests": [
            { "selector": "com.acme.demo.service.CreateDemoServiceTest", "target": "server:app-demo" }
          ],
          "dev_tasks": [
            { "task_type": "domain-implementation", "layer": "server-domain", "desc": "…" }
          ]
        }
      ]
    }
  ]
}
```

字段要点：
- `revision` / `planHash`：计划版本与内容摘要（对应 DSH 的 `plan` 冻结语义）；修订递增。`planHash` 算法由 `plan-breakdown` 唯一实现：删除根级 `planHash` 与 `generatedAt` 后，对象键递归按 JS 字符串序排序、数组保持原序、JSON 标准紧凑序列化，UTF-8 编码取 SHA-256，输出 `sha256:<64位小写hex>`；`generatedAt` 只作审计（不参与摘要但仍必填）。样例中的占位文本仅示意，不作为可校验值。
- `taskTypeVocabulary`：记录对齐的 DSH 词表标识（漂移可查）。
- `stories[].depends_on`：故事级依赖 → 拓扑排序依据。
- `use_cases[].dev_tasks[].task_type`：**DSH 注册表键**（见 §4）。
- **排序规则**：`depends_on` 拓扑排序 × `priority`（P0>P1>P2）；产出物另附 `plan.md`（人读，`plan.json` 的渲染）。

## 2. 测试结果契约 `test-result-<runId>.json`（schema 2.0.0）

> 完整样例见 [`examples/test-result.sample.json`](./examples/test-result.sample.json)。
> **主版本独立**：plan / test-design / use-cases / prototype 保持 `1.0.0`；测试结果因新增 `runId`/`executed`/来源绑定为破坏性变更，升 `2.0.0`。1.x 结果仅历史可读，**不作成功证据**。

```json
{
  "schemaVersion": "2.0.0",
  "runId": "0f4b0f9e-6c2f-4c53-9d1a-4a7d2f6a1c11",
  "cliVersion": "2.0.0",
  "generatedAt": "2026-10-11T00:00:00Z",
  "revision": 1,
  "planHash": "sha256:<64 hex>",
  "testDesignHash": "sha256:<64 hex>",
  "scope": { "kind": "unit", "story": "Story-S01", "useCase": "UC-001", "changed": ["server/app-demo/…"] },
  "runtime": "container",
  "passed": true,
  "summary": { "total": 3, "passed": 3, "failed": 0, "skipped": 0, "executed": 9 },
  "tests": [
    { "id": "UC-001:com.acme.demo.service.CreateDemoServiceTest", "kind": "unit",
      "selector": "com.acme.demo.service.CreateDemoServiceTest", "target": "server:app-demo",
      "status": "passed", "detail": "", "executed": 3 }
  ]
}
```

- `runId`：本次运行的唯一标识（独立 CLI 未传 `--run-id` 时自行生成 UUID）；结果文件名与之一致，禁止按「最新文件」猜测归属。
- `cliVersion`：产生结果的 `test-gate` 版本，主版本须为 `2`；与消费端期望不一致即拒绝。
- `planHash` / `testDesignHash`：来源绑定，由 `scripts/lib/plan-contract.mjs` 计算（禁第二份实现）；与当前计划/设计不一致即 stale。
- `scope.kind` ∈ `unit | integration | security | impact`（`story` 子命令映射为 `integration`；`security` 为安全用例专用，05 可 `--tests security,story` 同时产出两类结果）。
- `runtime` ∈ `container | memory | mock`（实际使用的数据环境，见 dev-loop §5）；**缺失或未知一律拒绝执行**，不产证据。
- `summary.executed`：本次**实际执行的测试数**（由 runner 输出解析）；`executed === 0` 不得判 `passed`（零测试假绿）。
- `status` ∈ `passed | failed | skipped`；**`skipped` 须在 `detail` 说明原因**（环境受限等），不得伪装为通过。
- 自洽：`passed === (summary.failed === 0 && summary.skipped === 0)`；`summary.*` 与 `tests[]` 计数一致。

**`test-gate` 子命令 → scope 对应**：
| 命令 | scope.kind | 时机（节点） |
|---|---|---|
| `test-gate unit --changed` / `--use-case UC-xxx` | `unit` | 用例完成 |
| `test-gate story --story Story-Sxx` / `--all` | `integration` | 故事完成 |
| `test-gate security` | `security` | 05 安全测试 |
| `test-gate impact` | `impact` | 本批收口 |

退出码：**0 = 有真实执行且无失败、无跳过；1 = 有失败 / 零选例 / 零实际执行 / 有跳过**。`--version` 与 `--dry-run` 不检查 runtime、不产证据；真实执行要求 `WEAVE_TEST_RUNTIME ∈ container|memory|mock`。结果落 `.weave/test/test-result-<runId>.json`（审计副本，授权以宿主回执为准）。

**选例来源**：`docs/00-plan/plan.json` × `docs/03-system-design/test-design/{ver}/test-design.json` 的 join（唯一实现 `scripts/lib/plan-contract.mjs` 的 `joinPlanAndDesign`）；缺测试设计即拒绝执行，冲突（Story 集成绑定不一致 / 计划单测不在设计）硬失败。

## 3. 节点语义映射（脚手架 ↔ DSH，仅定义不实现）

| 脚手架节点 | 触发点 | DSH 生命周期（预留） |
|---|---|---|
| 计划定稿 / 修订 | `plan-breakdown` 产出 / 修订 | `manage_work_unit {start|revise}`（`revision`/`plan_intent_hash`） |
| 用例完成 | UC 的 `dev_tasks` 全完成 + 单测绿 | (`Todo` 结算) `settle(ok && acceptance_passed)` |
| 故事完成 | Story 全 UC 完成 + 集成测试绿 | 单元末检查点（`CheckpointKind='unit-end'`） |
| 本批收口 | 全部修改完成 + 波及面集成绿 | `manage_work_unit {done}` → `canComplete` |
| 计划变更 | 显式修订 | `revise` / `add-todos`（作废在途检查点） |

> 语义一致是有意为之：脚手架「用例/故事/收口」三节点，可直接映射 DSH 的「TODO 结算 / 单元末检查点 / 完成门禁」。

**实现状态（逐节点，勿误读为已接线）**：

| 节点 | 脚手架侧产出/判定 | DSH 侧接线 |
|---|---|---|
| 计划定稿 / 修订 | ✅ `plan.json`（`revision` / `planHash`，`check-contract` 复算） | ⏳ 未实现（S4） |
| 用例完成 | ✅ `test-gate unit --use-case`（2.0.0 结果） | ⏳ 未实现（S4） |
| 故事完成 | ✅ `test-gate story --story`（结果 `scope.kind=integration`） | ⏳ 未实现（S4） |
| 本批收口 | ✅ `test-gate impact` + `check-coverage`（`--result` 证据） | ⏳ 未实现（S4） |
| 计划变更 | ✅ `revision` 递增 + 重算 `planHash` / `testDesignHash` | ⏳ 未实现（S4） |

> 结果 `stale` 判据：结果中的 `planHash` / `testDesignHash` 与当前计划/设计不一致即失效（消费前校验，不得按时间猜测）。

## 3.1 其他契约（同一版本纪律）

| 契约 | 路径 | 版本 | 校验 |
|---|---|---|---|
| 用例册 | `docs/01-requirements/use-cases/{ver}/use-cases.json` | `1.0.0` | `check-contract --auto` + `check-prototype --book`（覆盖基准） |
| 测试设计 | `docs/03-system-design/test-design/{ver}/test-design.json` | `1.0.0` | `check-contract --auto`（结构 + 选择器）+ `test-gate` join 必读 |
| 原型清单 | `docs/02-design/interactive-prototype/prototype.json` | `1.0.0` | `check-prototype` R1–R5 |
| 业务契约 | `contracts/<模块>.yaml` | 框架契约随 `hexaVersion` | `check-contract --coverage` + `--endpoints`（G1）、`contract-lint`、`gen:api` diff |

> 主版本**逐产物独立**：只有测试结果升到 `2.0.0`，其余仍为 `1.0.0`；`check-contract` 按产物类型分别校验主版本，不搞「全部升 2」。

## 3.2 契约链（S3b 落地口径）

**唯一源**：业务契约在工程根 `contracts/<模块>.yaml`，前端模块 `openapi/manifest.ts` 只声明消费关系
（`contracts` 本模块契约 + `externalContracts` 跨模块契约，均为相对工程根路径）；`contracts/framework/` 是只读副本。

| 环节 | 命令 | 判据 |
|---|---|---|
| 框架契约抽取 | 生成器（`--maven-repo` 可指定本地仓根） | 从 hexa jar 的 `META-INF/hexa/contract/*.yaml` 抽出 3 份 + `manifest.json`（`hexaVersion` + 每文件 sha256）；整目录替换，重跑字节一致；抽不到时**不生成目录**（不留空 `contracts/framework/`） |
| 覆盖面 G1 | `node scripts/check-contract.mjs --coverage` | 每域一份契约、根级 `x-module` 与文件名一致、无同域碎片；`contracts/` 缺失时告警跳过 |
| 端点对齐 G1 | `node scripts/check-contract.mjs --endpoints` | 契约 `operationId` 全局唯一；manifest 声明的契约文件必须存在；未被任何模块消费的业务端点告警 |
| 形状 lint G2 | `node scripts/contract-lint.mjs contracts/` | L1 端点路由形状（Resource/Operation、Derive、服务间内部端点 `/open/{module}/internal/v{n}/<action>`）/ L2 读写分离、internal 限 GET/POST / L3 `bearerAuth` 与 `x-hidden` 同真同假、`x-public` 免登录与 `security` 互斥且只允许查询类、internal 不得声明 `bearerAuth` 且与 `x-public` 互斥（可选标 `x-internal: true`，仅限 internal 路径）/ L4 operationId 与路径末段同名 / L5 Long 写 `string` / L6 `x-module` / L7 每端点至少 1 个 4xx-5xx 响应 / L8 `x-error-codes` 引用码须在 `contracts/framework/errors.yaml` 登记且唯一 |
| 存量契约迁移 | `node scripts/contract-lint.mjs contracts/ --fix` | 仅为缺 L7 的端点插入一行 `'401': { description: 未登录 }`（不改 schema、不重排原文、幂等）；业务错误码（404/409）仍须人工判断。`upgrade` 末尾会对缺 4xx 的业务契约给出文件清单与该命令提示（业务契约不入 manifest，升级不自动改写） |
| 生成物一致 | `cd frontend && pnpm gen:api && git diff --exit-code src/api/generated` | 生成物不入库但构建需可重现；codegen 只读 `contracts/`，缺文件即失败（不静默跳过） |
| 反向草稿（不进 CI） | `node scripts/contract-draft.mjs server --module <域>` | 从实现扫端点出草稿；非三类形状端点（如框架内置 `/admin/...`）显式跳过；草稿必须人工审定后才可入库 |

> **跳过不等于通过**：无 `contracts/` 或无可解析 jar 时，G1 仅告警跳过；04/05 验收、release/strict、S5 均要求制品可解析且真实执行，不能用跳过进入 06。

## 4. task_type 词表对齐

- **词表来源**：DSH `weave-ai-dsh-agents/registry/agent-skill.yml` 的 `dispatch:` 键。
- **脚手架侧**：`maintain/spec/task-types.json`（快照：`{ vocabularyHash, types: [...] }`）+ `maintain/scripts/check-task-types.mjs`（**漂移检查**：可读到 DSH 注册表则逐键比对，缺失/改名即报错；不可达则跳过并告警——与 `gen-rules.mjs --check` 同口径）。
- **为什么对齐**：`dev_tasks[].task_type` 若与 DSH 分派表同键，日后 `plan.json → WorkUnit.todos` 可**机械转换**，无需映射层。
- **风险与缓解**：DSH 侧改名/删键会导致「计划里的 task_type 无法分派（硬失败）」。缓解三条：① 漂移检查进 CI；② `plan.json` 带 `taskTypeVocabulary`；③ 预留一层 `layer → task_type` 映射，DSH 变更时只改映射（见 dev-loop §5）。
- **脚手架编排任务类型**：`scaffold-init` / `scaffold-upgrade` 属**编排任务**，不新增产物契约；只能出现在 `plan.json` 的**顶层 `dev_tasks`**（不得放进 `use_cases[].dev_tasks`），避免与 UseCase 的单测义务混淆。计划可新增根级 `scaffold` 对象（`name` / `org` / `package` / `profiles`）供初始化取身份，该字段可缺省。
- **注入后重算摘要**：向计划注入上述任务类型或编辑计划后，必须重算 `planHash` 并 `revision+1`，否则校验方会判「摘要不一致」。

## 5. 演进与兼容

- **`schemaVersion` 主版本变更**：必须提供「旧计划 → 新计划」的迁移说明（脚手架 `migrations/` 机制可承载已生成工程的计划迁移）。
- **DSH 集成上线时**：只新增「适配器」，不改 `plan.json` / `test-result.json` 结构；若必须改，走本文件 §0 的版本规则。
