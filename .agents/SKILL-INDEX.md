# 技能索引（自动生成）

> 来源：`weave-ai-dsh-agents/registry/agent-skill.yml` + `rules/flow/phases.yml`；由 `maintain/scripts/sync-skills.mjs` 生成，请勿手改。
> profile：side=frontend forms=[] stacks=[]；技能 65 个。结构契约见 `spec/flow.contract.json`。

| 阶段 | 技能 | 触发词 | 产物 | 门禁 |
|---|---|---|---|---|
| 00 项目管理（贯穿） | [`aoci-maintain`](skills/aoci-maintain/SKILL.md) | AOCI维护, AOCI 同步, AOCI 对齐, aoci maintain, 认知索引维护, 维护 AOCI, AOCI 掌握, 同步认知 | — | — |
| 00 项目管理（贯穿） | [`asset-management`](skills/asset-management/SKILL.md) | 资产复用, 最佳实践, 模板 | — | — |
| 00 项目管理（贯穿） | [`caveman`](skills/caveman/SKILL.md) | caveman, 穴居人, 输出精简, 精简回复, 回复太长, 废话太多, 压缩输出, 表达精简, output token, 少说废话 | — | — |
| 00 项目管理（贯穿） | [`collect-documents`](skills/collect-documents/SKILL.md) | 文档收集, 原始文档, 文档索引 | — | — |
| 00 项目管理（贯穿） | [`context-checkpoint`](skills/context-checkpoint/SKILL.md) | 上下文检查点, 换窗, 交接, handoff, checkpoint, 上下文快满, 续接, 上下文紧张 | — | — |
| 00 项目管理（贯穿） | [`decision-report`](skills/decision-report/SKILL.md) | 风险, 决策, 汇报 | — | — |
| 00 项目管理（贯穿） | [`evolution`](skills/evolution/SKILL.md) | 进化状态, 进化报告, 进化导出, 进化导入, evolve status, evolve report, evolution | — | — |
| 00 项目管理（贯穿） | [`execution-feedback`](skills/execution-feedback/SKILL.md) | 执行反馈, 失败模式, 免疫规则 | — | — |
| 00 项目管理（贯穿） | [`headroom`](skills/headroom/SKILL.md) | 压缩token, 优化上下文, headroom, 释放空间, 腾出上下文, 上下文不足, token不够, 上下文管理 | — | — |
| 00 项目管理（贯穿） | [`kanban-board`](skills/kanban-board/SKILL.md) | 看板, 状态更新, 阶段确认 | — | — |
| 00 项目管理（贯穿） | [`multi-agent-coordination`](skills/multi-agent-coordination/SKILL.md) | 协调, 调度, 并行, 分派 | — | — |
| 00 项目管理（贯穿） | [`plan-breakdown`](skills/plan-breakdown/SKILL.md) | — | `docs/00-plan/plan.json` | check-contract |
| 00 项目管理（贯穿） | [`playwright-e2e`](skills/playwright-e2e/SKILL.md) | Playwright, E2E, 浏览器验证, UI 回归, trace, browser_snapshot | — | — |
| 00 项目管理（贯穿） | [`ponytail`](skills/ponytail/SKILL.md) | ponytail, 马尾辫, 代码极简, 过度工程, 最小改动, 最短diff, 别写太多代码, 精简代码, YAGNI, 复用优先 | — | — |
| 00 项目管理（贯穿） | [`project-materials`](skills/project-materials/SKILL.md) | 项目文档, Sprint日志, 变更记录 | — | — |
| 00 项目管理（贯穿） | [`project-status`](skills/project-status/SKILL.md) | 项目状态, 进度, 里程碑 | — | — |
| 00 项目管理（贯穿） | [`quality-gate`](skills/quality-gate/SKILL.md) | 质量门禁, 准入, 准出 | — | — |
| 00 项目管理（贯穿） | [`speak-plain`](skills/speak-plain/SKILL.md) | 汇报, 回复, 交付, 说明, 解释, 修复结果, 排查结论 | — | — |
| 00 项目管理（贯穿） | [`task-dispatch`](skills/task-dispatch/SKILL.md) | 任务分派, 任务分配, 指派 | — | — |
| 00 项目管理（贯穿） | [`task-estimation`](skills/task-estimation/SKILL.md) | 任务估算, 复杂度评估, 预估轮次 | — | — |
| 01 需求分析 | [`flowchart-design`](skills/flowchart-design/SKILL.md) | 流程图, 业务流程, 流转, 泳道图, 状态变化 | `docs/01-requirements/flowchart/*/flowchart.md` | — |
| 01 需求分析 | [`requirement-clarification`](skills/requirement-clarification/SKILL.md) | 需求澄清, 信息缺口, 确认, 待澄清 | `docs/01-requirements/clarification/*/requirement-clarification.md` | — |
| 01 需求分析 | [`requirement-scope`](skills/requirement-scope/SKILL.md) | 项目范围, 用户故事, Epic, 系统边界, INVEST原则, 需求文档 | `docs/01-requirements/project-scope/*/project-scope.md` | — |
| 01 需求分析 | [`research-survey`](skills/research-survey/SKILL.md) | 调研, 问卷, 访谈, 信息缺口, 用户反馈 | `docs/01-requirements/research-survey/*/research-survey.md` | — |
| 01 需求分析 | [`spec-document`](skills/spec-document/SKILL.md) | 需求文档, SRS, 规格说明书, 验收标准 | `docs/01-requirements/spec-document/*/spec-document.md` | — |
| 01 需求分析 | [`terminology-table`](skills/terminology-table/SKILL.md) | 术语表, 领域语言, 同义词, 术语标准化 | `docs/01-requirements/terminology/*/terminology.md` | — |
| 01 需求分析 | [`use-case-decomposition`](skills/use-case-decomposition/SKILL.md) | — | `docs/01-requirements/use-cases/*/use-cases.json` | check-contract |
| 02 需求设计 | [`high-fidelity`](skills/high-fidelity/SKILL.md) | 高保真, 视觉设计, 像素级, 设计令牌, 色彩方案, 字体方案 | `docs/02-design/high-fidelity/*/high-fidelity.md` | check-design-doc |
| 02 需求设计 | [`interactive-prototype`](skills/interactive-prototype/SKILL.md) | 交互, 点击, 跳转, 动画, 页面流转, 状态切换 | `docs/02-design/interactive-prototype/*/prototype.json` | check-prototype |
| 02 需求设计 | [`prototype-design`](skills/prototype-design/SKILL.md) | 原型, 线框图, 页面设计, 信息架构, 导航结构 | `docs/02-design/prototype-design/*/prototype-design.md` | check-design-doc |
| 02 需求设计 | [`spec-document-refinement`](skills/spec-document-refinement/SKILL.md) | 需求规格说明书, 设计产物, 需求文档, 需求确认 | `docs/02-design/spec-document-refinement/*/spec-document.md` | check-design-doc |
| 03 系统设计 | [`atomic-component-planning`](skills/atomic-component-planning/SKILL.md) | 原子组件规划, 防腐封装, 契约精简, 缺口转规划 | — | — |
| 03 系统设计 | [`basic-component-planning`](skills/basic-component-planning/SKILL.md) | 基础组件规划, 通用组件设计, 技术壳规划, 复用判定 | — | — |
| 03 系统设计 | [`ddd-layered-design`](skills/ddd-layered-design/SKILL.md) | DDD分层, 三层架构, 领域驱动设计, 跨模块通信 | `docs/03-system-design/ddd-design/*/ddd-design.md` | check-design-doc |
| 03 系统设计 | [`design-source-sync`](skills/design-source-sync/SKILL.md) | 设计源同步, 设计快照, design-source, gap-report, provider | — | — |
| 03 系统设计 | [`five-level-assembly`](skills/five-level-assembly/SKILL.md) | 五级架构, 分层依赖, 页面拆解, 组件组装, 架构决策 | — | — |
| 03 系统设计 | [`layout-component-planning`](skills/layout-component-planning/SKILL.md) | 布局规划, 页面框架, 排版变体, 布局插槽 | — | — |
| 03 系统设计 | [`model-design`](skills/model-design/SKILL.md) | 领域模型, API边界, 限界上下文, 聚合根 | `docs/03-system-design/model-design/*/model-design.md` | check-design-doc |
| 03 系统设计 | [`module-component-planning`](skills/module-component-planning/SKILL.md) | 模块规划, 业务模块拆分, 契约驱动, 模块状态设计 | — | — |
| 03 系统设计 | [`page-component-planning`](skills/page-component-planning/SKILL.md) | 页面规划, 路由设计, 页面组装, 预渲染清单 | — | — |
| 03 系统设计 | [`scaffold-init`](skills/scaffold-init/SKILL.md) | 初始化工程, 生成骨架, 纳管存量工程, scaffold init | — | — |
| 03 系统设计 | [`server-api-contract`](skills/server-api-contract/SKILL.md) | — | `docs/03-system-design/api-contract/*/api-contract.md` | check-design-doc |
| 03 系统设计 | [`static-site-build`](skills/static-site-build/SKILL.md) | 静态化构建, 预渲染, SSG, sitemap, robots | — | — |
| 03 系统设计 | [`test-design`](skills/test-design/SKILL.md) | 测试设计, 用例设计, 测试矩阵, 验收覆盖 | `docs/03-system-design/test-design/*/test-design.json` | check-selectors |
| 04 系统研发 | [`atomic-component-dev`](skills/atomic-component-dev/SKILL.md) | 原子组件开发, 防腐封装实现, 适配层, W组件 | — | — |
| 04 系统研发 | [`basic-component-dev`](skills/basic-component-dev/SKILL.md) | 基础组件开发, 通用组件实现, 技术壳开发 | — | — |
| 04 系统研发 | [`build-config`](skills/build-config/SKILL.md) | 构建配置, 多环境配置, Docker镜像, 构建阶段 | — | — |
| 04 系统研发 | [`i18n-dev`](skills/i18n-dev/SKILL.md) | 国际化, 多语言, 文案, 翻译, i18n, locale | — | — |
| 04 系统研发 | [`layout-component-dev`](skills/layout-component-dev/SKILL.md) | 布局开发, 应用骨架, 排版变体实现, 侧栏导航 | — | — |
| 04 系统研发 | [`module-component-dev`](skills/module-component-dev/SKILL.md) | 模块开发, 业务模块实现, 契约消费, CRUD 实现 | — | — |
| 04 系统研发 | [`observability-dev`](skills/observability-dev/SKILL.md) | 日志, 监控, 可观测性, 健康检查, 埋点, 性能预算 | — | — |
| 04 系统研发 | [`page-component-dev`](skills/page-component-dev/SKILL.md) | 页面开发, 路由配置, 极薄页面, 页面组装实现 | — | — |
| 04 系统研发 | [`project-assembly`](skills/project-assembly/SKILL.md) | 项目组装, 前端集成, 工程组装, 契约生成装配 | — | — |
| 04 系统研发 | [`project-scaffold`](skills/project-scaffold/SKILL.md) | 项目骨架, 包结构, 服务端初始化, 模块划分 | — | — |
| 04 系统研发 | [`server-domain-dev`](skills/server-domain-dev/SKILL.md) | — | — | — |
| 04 系统研发 | [`server-infrastructure-dev`](skills/server-infrastructure-dev/SKILL.md) | — | — | — |
| 04 系统研发 | [`server-service-dev`](skills/server-service-dev/SKILL.md) | — | — | — |
| 04 系统研发 | [`unit-test-dev`](skills/unit-test-dev/SKILL.md) | 单元测试, 单测, unit test, 单测开发 | — | — |
| 05 系统测试 | [`architecture-review`](skills/architecture-review/SKILL.md) | — | — | — |
| 05 系统测试 | [`integration-test-dev`](skills/integration-test-dev/SKILL.md) | 集成测试, integration test, 波及面, impact test | `.weave/test/test-result-*.json` | test-gate |
| 05 系统测试 | [`security-review`](skills/security-review/SKILL.md) | — | — | — |
| 06 系统交付 | [`client-cicd`](skills/client-cicd/SKILL.md) | 前端CI/CD, 自动化部署, 构建流水线 | — | — |
| 06 系统交付 | [`release-deploy`](skills/release-deploy/SKILL.md) | 发布, 部署, 上线, 回滚, 镜像, 制品清单, 服务器初始化, 主机准备, 换源, 安装 Docker, 磁盘扩容, 离线部署, 交付包, 隔离网, 内网, 镜像导出, docker save, docker load, registry 拉取, digest | `runtime/evidence/index.json`<br>`docs/06-delivery/*/delivery-checklist.md` | check-evidence, check-design-doc |
| 06 系统交付 | [`scaffold-upgrade`](skills/scaffold-upgrade/SKILL.md) | 升级脚手架, 升级工程, scaffold upgrade | — | — |
| 06 系统交付 | [`server-cicd`](skills/server-cicd/SKILL.md) | 后端CI/CD, Docker部署, Gradle流水线 | — | — |
