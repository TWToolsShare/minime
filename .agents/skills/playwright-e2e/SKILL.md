---
name: playwright-e2e
description: 浏览器验证与 Playwright E2E 技能。验证项目 Web UI、复现浏览器问题、采集 E2E 证据时触发；规定 smoke / 全栈分层、选择器与证据口径，并划分 Playwright MCP 与 chrome-devtools 的职责。不适用于纯接口测试、单元测试或无需浏览器的静态检查。
activate_for: "Playwright, E2E, 浏览器验证, UI 回归, trace, browser_snapshot"
version: 1.0.0
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/playwright-e2e；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->

# Playwright E2E — 浏览器验证

面向开发侧 Agent 的浏览器验证合同：**可复现、可回归、留证据**。工作流顺序以项目规约文档为准。

## 何时使用

- 验证项目的 Web UI（管理端、站点、大屏、移动端等）。
- 复现「页面打不开 / 按钮无响应 / 控制台报错 / 路由跳转异常」类问题。
- 需要判断一次改动是否破坏关键业务路径（登录、导航、CRUD）。

不适用：纯接口/契约测试、单元测试、只读静态检查（应走对应技能或脚本）。

## 两条执行路径

| 路径 | 用途 | 入口 |
|---|---|---|
| 工程内 Playwright | 可回归、进 CI 的用例 | 项目自身的 e2e 脚本（如 `pnpm e2e` / `npm run e2e`，以项目脚本为准） |
| Playwright MCP | 探索、复现、临时验证、采集快照 | `browser_navigate` / `browser_snapshot` / `browser_click` / `browser_type` |

- **先跑工程内用例**：能回归的断言必须落到项目既有 e2e 用例文件，不要只留一次性 MCP 操作。
- MCP 只用于工程还没覆盖的场景；验证完把稳定步骤沉淀为用例。
- chrome-devtools 类工具负责实时网络/控制台/性能排查；Playwright MCP 负责可复现流程与结构化快照，两者不互相替代。

## 分层口径

| 层 | 依赖 | 覆盖 | 失败口径 |
|---|---|---|---|
| smoke | 构建产物 + 预览服务，无后端 | 登录页/路由守卫/页面可加载/无控制台错误 | CI 必过 |
| full | 容器（数据库/缓存）+ 后端 | 真实登录 + 关键业务路径（demo CRUD 等） | 独立触发；失败不得用 smoke 绿替代 |

- 全栈用例统一打独立标记（如 `@full`）；默认 e2e 只跑 smoke——具体筛选规则以项目脚本配置为准。
- 缺容器 / 后端不可达 → 标 `BLOCKED` 并写明缺什么，不伪装通过。

## 选择器与稳定性

- 优先 `getByRole` / `getByLabel` / 可见文本；无稳定可访问名称时再加 `data-testid`。
- 禁止依赖样式类名、DOM 层级、`waitForTimeout`；用自动等待与业务可见断言。
- 数据隔离：唯一编码（时间戳）+ 用例自造自清；避免依赖环境既有记录。

## 证据要求

- 失败必须保留 `playwright-report/`、`test-results/` 与 trace；截图只作辅助。
- MCP 验证要记录：访问 URL、关键 snapshot、操作步骤、截图路径。
- 报告结论时区分「页面能打开」与「业务断言通过」；后者才算通过。
- 只访问本地开发/预览地址，不访问生产或外部站点。

## 常用命令（以项目脚本为准）

```bash
# 示例：具体命令名以项目 package.json 的 scripts 为准
pnpm e2e                     # smoke，无后端
pnpm e2e:full                # 全栈，需后端与测试账号
npx playwright install chromium   # 首次安装浏览器
```

## 反模式

- 只用截图肉眼判断，不保留 trace / report。
- 用「首页标题非空」冒充关键路径通过。
- 全栈失败后用 smoke 绿或「本地能开」替代结论。
- 在用例里写死形态目录、端口或账号，而不从配置/环境变量读取。
- 把 Playwright MCP 的临时操作当成已入库回归用例。

## 与其他 Skill 的联动

- 集成测试口径 → 项目自身的集成测试规范。
- 工程导航 / 联动 → 按项目导航约定。
- 上下文收敛 → `headroom`；输出精简 → `caveman`。
