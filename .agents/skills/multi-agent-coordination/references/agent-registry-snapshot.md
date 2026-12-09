# Agent/Skill 注册快照（7 member）

> 本文件是 multi-agent-coordination 的自包含数据源（物化到 `~/.dsh/skills` 后仍可寻址）。
> 权威数据源为仓库 `registry/agent-skill.yml`；本快照为调度所需核心子集，完整注册中心（能力矩阵、使用方式）见仓库 `registry/AGENT-REGISTRY.md`。

## Member 总览（7 席）

| agent_id | 阶段 | 职责 | skill 数 |
|----------|------|------|---------|
| pm | 全程 | PM 文档产出：WBS 计划、任务分派单、估算、门禁决策、状态与风险报告（**不调度 agent**，分派单交 captain 执行） | 12 |
| requirements | 01-requirements | 需求调研、项目范围、业务流程图、术语表、需求澄清、需求规格 | 6 |
| demand-design | 02-design | 低保真原型、高保真设计、可交互原型、需求文档精化 | 4 |
| dev-design | 03-system-design（设计侧） | 用例拆解、领域模型、DDD 分层设计、API 契约、五级组件规划与组装 | 10 |
| dev-build | 04-development（实现侧）+ 03（仅 scaffold-init） | 服务端三层实现（8 键路由到 3 技能）、前端五级组件开发、项目组装构建、脚手架初始化 | 15 |
| testing | 03-system-design + 05-testing | 03 测试设计；05 集成测试、架构审查、安全审查 | 4 |
| ops | 06-delivery | CI/CD、部署、发布、脚手架升级、监控、应急（4 存量：release-deploy / client-cicd / server-cicd / scaffold-upgrade；6 项 P1 待落地） | 4 |

另有 `multi-agent-coordination` 为 captain 侧全局 skill，不属于任何 member 席位、不出现在分派表。

## 各 member skill 清单

- **pm**：collect-documents / kanban-board / project-status / plan-breakdown / task-dispatch / task-estimation / quality-gate / decision-report / project-materials / asset-management / execution-feedback / evolution
- **requirements**：requirement-scope / requirement-clarification / flowchart-design / spec-document / terminology-table / research-survey
- **demand-design**：prototype-design / interactive-prototype / high-fidelity / spec-document-refinement
- **dev-design**：use-case-decomposition / model-design / ddd-layered-design / server-api-contract / five-level-assembly / atomic-component-planning / basic-component-planning / module-component-planning / layout-component-planning / page-component-planning
- **dev-build**：server-domain-dev / server-service-dev / server-infrastructure-dev / atomic-component-dev / basic-component-dev / layout-component-dev / module-component-dev / page-component-dev / project-scaffold / build-config / project-assembly / unit-test-dev / i18n-dev / observability-dev / scaffold-init（15；interactive-prototype / high-fidelity 属 demand-design 不计入本席）
- **testing**：test-design / integration-test-dev / architecture-review / security-review
- **ops**：release-deploy / client-cicd / server-cicd / scaffold-upgrade（存量）+ deploy-plan / deploy-execution / release-management / monitoring-config / incident-response / ops-runbook（P1 新写）

## 任务类型 → Agent/Skill 分派表

> captain 使用此表将 `task_type` 映射到具体的 agent_id + skill_id。
> **匹配规则：仅精确匹配。禁止语义近似、关键词联想或任务描述文本推断。不在表内的 task_type 一律按 unknown_task_type 升级处理。**
>
> **注**：`task-estimation` 是分派前置步骤（估算在分派前内部执行），不作为独立 task_type 外部分派；`multi-agent-coordination` 归 captain 侧，不在分派表。

| task_type | agent_id | skill_id | class | 说明 |
|---|---|---|---|---|
| plan-breakdown | pm | plan-breakdown | production | work |
| task-dispatch | pm | task-dispatch | production | work |
| project-status | pm | project-status | production | work |
| quality-gate | pm | quality-gate | production | review |
| decision-report | pm | decision-report | production | work |
| project-materials | pm | project-materials | production | work |
| asset-management | pm | asset-management | production | work |
| kanban-management | pm | kanban-board | production | work |
| execution-record | pm | execution-feedback | production | work |
| gate-check | pm | execution-feedback | production | review |
| collect-documents | pm | collect-documents | production | work |
| evolution | pm | evolution | production | work |
| requirements-analysis | requirements | requirement-scope | production | requirements |
| requirements-clarification | requirements | requirement-clarification | production | requirements |
| flowchart-drawing | requirements | flowchart-design | production | requirements |
| spec-writing | requirements | spec-document | production | requirements |
| terminology-setup | requirements | terminology-table | production | requirements |
| requirements-research | requirements | research-survey | production | requirements |
| prototype-design | demand-design | prototype-design | production | work |
| interactive-design | demand-design | interactive-prototype | production | work |
| high-fidelity-design | demand-design | high-fidelity | production | work |
| spec-refinement | demand-design | spec-document-refinement | production | requirements |
| domain-modeling | dev-design | model-design | production | work |
| server-ddd-design | dev-design | ddd-layered-design | production | work |
| api-contract-design | dev-design | server-api-contract | production | work |
| use-case-decomposition | dev-design | use-case-decomposition | production | work |
| five-level-assembly | dev-design | five-level-assembly | production | work |
| atomic-planning | dev-design | atomic-component-planning | production | work |
| basic-planning | dev-design | basic-component-planning | production | work |
| module-planning | dev-design | module-component-planning | production | work |
| layout-planning | dev-design | layout-component-planning | production | work |
| page-planning | dev-design | page-component-planning | production | work |
| domain-implementation | dev-build | server-domain-dev | execution | implementation |
| service-implementation | dev-build | server-service-dev | execution | implementation |
| resource-implementation | dev-build | server-infrastructure-dev | execution | implementation |
| operation-implementation | dev-build | server-infrastructure-dev | execution | implementation |
| derive-implementation | dev-build | server-infrastructure-dev | execution | implementation |
| deriving-implementation | dev-build | server-infrastructure-dev | execution | implementation |
| schedule-implementation | dev-build | server-infrastructure-dev | execution | implementation |
| message-implementation | dev-build | server-infrastructure-dev | execution | implementation |
| atomic-dev | dev-build | atomic-component-dev | execution | implementation |
| basic-dev | dev-build | basic-component-dev | execution | implementation |
| module-dev | dev-build | module-component-dev | execution | implementation |
| layout-dev | dev-build | layout-component-dev | execution | implementation |
| page-dev | dev-build | page-component-dev | execution | implementation |
| server-assembly | dev-build | project-scaffold | execution | integration |
| server-build-config | dev-build | build-config | execution | integration |
| frontend-assembly | dev-build | project-assembly | execution | integration |
| unit-test-dev | dev-build | unit-test-dev | execution | verification |
| i18n-dev | dev-build | i18n-dev | execution | implementation |
| observability-dev | dev-build | observability-dev | execution | implementation |
| scaffold-init | dev-build | scaffold-init | execution | work |
| test-design | testing | test-design | production | verification |
| integration-test-dev | testing | integration-test-dev | execution | verification |
| architecture-review | testing | architecture-review | production | review |
| security-review | testing | security-review | production | review |
| client-cicd | ops | client-cicd | execution | integration |
| server-cicd | ops | server-cicd | execution | integration |
| release-deploy | ops | release-deploy | execution | integration |
| scaffold-upgrade | ops | scaffold-upgrade | execution | work |

## Member 依赖图（调度拓扑）

```mermaid
graph LR
    PM[pm 计划/分派单/门禁决策] -.文档交付.-> CAPTAIN{{captain 调度执行}}
    CAPTAIN --> REQ[requirements]
    CAPTAIN --> DD[demand-design]
    CAPTAIN --> DEVD[dev-design]
    CAPTAIN --> DEVB[dev-build]
    CAPTAIN --> TEST[testing]
    CAPTAIN --> OPS[ops]
    REQ -->|产出物| DD
    DD -->|产出物| DEVD
    DEVD -->|产出物| DEVB
    DEVB -->|产出物| TEST
    TEST -->|产出物| OPS
```

- pm 产出文档 → captain 消费执行（pm 与 6 阶段 member 之间**无直接调度关系**）
- 阶段间串行（phase-guard 拦截跨阶段调用）；阶段内并行约束见下表

## 并行执行约束

| 约束类型 | 说明 |
|----------|------|
| 设计并行 | dev-design 内 server 侧（ddd-layered-design、server-api-contract）与 client 侧（组件规划）可并行 |
| 开发并行 | dev-build 内服务端实现线（domain→service→infrastructure）与前端组件线（atomic→…→page-component-dev）可完全并行 |
| 测试并行 | testing 在 05 阶段的三项（integration-test-dev / architecture-review / security-review）可在 dev-build 产码完成后并行 |
| 审查串行 | architecture-review / security-review 必须在目标设计/代码产出后才能执行（属 testing 席，不属 dev-design） |
| 组装串行 | project-scaffold/build-config 在服务端实现后；project-assembly 在前端组件开发后 |
| 不可中断 | integration-test-dev、build-config 等长时间任务标记为不可中断 |
| 依赖门禁 | parallel 档同批并发仅拦「同一 TODO 重复派发」与「`deps` 未满足」；同一 member 的多个**无依赖** task_type 可并发。真实依赖由 TODO 的 `deps`（主轨为 `plan.tasks[].dependencies`）显式声明；single-chain 档按数组顺序串行 |
| 冲突资源 | 同一 Module 的 resource 与 operation 共享文件，不可并行 |
