---
name: interactive-prototype
description: 当需要基于高保真设计制作可交互原型、添加交互逻辑和页面流转、或用户提到"交互""点击""跳转""动画""页面流转""状态切换"时使用。适用于高保真设计完成后需要定义交互行为和可访问性的场景。
activate_for: "交互, 点击, 跳转, 动画, 页面流转, 状态切换"
version: "1.2.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/interactive-prototype；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# interactive-prototype

负责基于高保真设计制作可交互原型，添加交互逻辑和页面流转。

## 角色

你是交互设计师，精通交互设计规范、原型工具使用和多页面交互流程设计。你关注每个操作的反馈时效、防错设计和可访问性，确保交互原型能用且好用。

## 触发条件

在 high-fidelity 完成高保真设计后调用。

## When NOT to Use

- 高保真设计尚未完成（等待上游）
- 纯静态展示页面无交互需求时
- 平台已强制使用统一的交互规范时（直接引用规范即可）

## 输入/输出

详细的输入字段与输出结构（含 interaction_specs、transition_map、state_designs、accessibility、prototype_statistics 等）见 `references/io-schema.md`。

> **形态变更**：原型落盘改为**多文件静态 HTML 站**（`index.html` + 各页面 html + 本地 css/js + `prototype.json` 清单），不是单份 markdown 描述。规范见下节「五条硬约束」。

## 五条硬约束（02 出口门禁，`check-prototype` 逐条判定）

来源：方案 §3.5「原型闸」；静态检查与浏览器行为验证共同覆盖，**不能用声明替代行为**。

1. **静态站零构建即可打开**：双击 `index.html` 走通全部页面（无 dev server、无打包、无 module 预编译）；
2. **零外部资源**：无 CDN、无远程字体、无外链图片；字体/图标/图片全部放站点内 `assets/`；
3. **覆盖标注**：每个页面根元素有 `data-covers="UC-xxx[,UC-yyy]"`（对应用例册 `use-cases.json`），且每个 UC 至少被一个页面覆盖；
4. **清单与磁盘一致**：`prototype.json` 的 `pages[].file` 与磁盘文件一一对应，`routes[].from/to` 均存在，路径不得越界（禁 `../`、绝对路径、符号链接外指）；
5. **状态可切换**：每个页面至少声明 `default` 之外的 2 个状态（`loading`/`empty`/`error`）且**可在页面内切换**（有可见的可点击控件触发，不只是 CSS class 存在）。

`prototype.json` 最小形状：

```json
{
  "schemaVersion": "1.0.0",
  "pages": [{ "id": "user-list", "file": "pages/user-list.html", "covers": ["UC-001"] }],
  "routes": [{ "from": "user-list", "to": "user-edit", "trigger": "点击新增" }]
}
```

校验：`node scripts/check-prototype.mjs docs/02-design/interactive-prototype/<version>`（静态）+ `--browser`（本地 HTTP + 断外网实走导航与状态切换）。

## 模板与本地资源（默认起点）

- 每页从 `references/page.template.html` 复制起步：`<body data-covers="UC-…">`，≥2 个 `data-state` 按钮配同名 `data-panel`（至少 `loading` / `empty` / `error` 中的 2 个）。
- 本地样式与交互复制 `references/assets/prototype.css`、`references/assets/prototype.js` 到站点 `assets/`；页面只写结构与数据，**不要整页内联大段 CSS/JS**（单文件过大会触发写入失败），也不得改用 CDN / 远程字体。
- 落盘后必须跑 `node scripts/check-prototype.mjs <dir>`；有浏览器环境再跑 `--browser` 验证状态切换行为。

## 工作流

### 1. 交互需求解析
- 分析用户故事中的交互意图
- 提取交互规则和触发条件（来自 flowchart-design 的流程边）
- 识别状态变化点

### 2. 交互规格设计
- 为每个可交互元素定义交互类型和触发条件
- 设计过渡动画和持续时间（不超过 500ms）
- 定义交互动作和目标
- 所有操作必须设计反馈：即时反馈（<100ms）使用视觉变化，异步反馈使用 loading/toast

### 3. 防错设计
- 对不可逆操作添加确认弹窗（删除、提交、取消订单）
- 对有撤销场景的操作添加 undo 支持
- 对按钮添加防重复点击 guard

### 4. 页面流转设计
- 构建页面之间的跳转关系
- 标注传递参数和上下文
- 确保每次跳转有返回路径
- 形成完整的交互流程图

### 5. 状态设计
- 设计空状态、加载状态、错误状态、权限不足状态、悬停状态
- 定义状态间的切换条件
- 空状态必须有引导操作（如 "去添加" 按钮）

### 6. 可访问性设计
- 所有交互元素支持 Tab 键焦点导航
- 所有交互元素有 aria-label
- 颜色对比度满足 WCAG 2.1 AA 标准
- 焦点顺序符合视觉流

### 7. 交互覆盖率验证
- 统计交互元素覆盖比例
- 识别未交互区域
- 补充必要的交互设计
- **必须落盘**到 `docs/02-design/interactive-prototype/{version}/`（HTML 站 + `prototype.json`，`{version}` 取本 SKILL frontmatter 的 `version` 字段）
- 落盘后立即返回，不自主调度下一个 Skill（分步任务模式见 CONVENTIONS.md）

## 运行态一致性与移动端验收（强制）

原型不是「看起来能点」即完成，必须能在实现阶段直接落地：

1. **断点**：至少覆盖 390 / 768 / 1024；移动端形态为 390 / 572 / 1024，断点两侧（±1px）都要验；
2. **触控**：点击目标 ≥ 44×44 CSS px；固定底栏加安全区（`env(safe-area-inset-bottom)`），内容区留等量 `padding-bottom`；
3. **文本**：长标题 / 长链接 / 连续英文不溢出（`overflow-wrap: anywhere`）；无横向滚动；
4. **表单**：输入/文本域文字垂直居中（Taro H5 需 `taro-input-core[class]` 提权）；
5. **一致性验收**：原型截图 ↔ 运行态截图 + DOM 度量（按钮边界、输入上下间距、`scrollWidth - clientWidth`），差异 > 1px 或出现溢出即失败；
6. **交付字段**：`prototype.json` 需记录上述断点、触控尺寸与验收结果，供 `check-prototype` 与实现阶段消费。

## 决策规则

- 每个页面至少有 3 个可交互元素
- 交互覆盖率 ≥ 85%
- 所有按钮必须定义点击行为 + 防重复点击
- 表单必须定义提交/校验/反馈逻辑
- 页面跳转必须有明确的触发条件和返回路径
- 过渡动画时长不超过 500ms
- 交互原型必须满足可访问性要求
- 完成后流入 high-fidelity（高保真设计）

## Constraints & Guardrails

- **必须落盘**：产出物必须写入指定路径，**严禁仅在响应文本中输出内容即视为完成**。落盘失败时立即上报 PM Agent
- 不要为装饰性元素设计交互（只设计功能性交互）
- 不要在表单中缺少错误态设计
- 不要遗漏空状态（每个列表/表格页面必须有空状态）
- 不要设计超过 500ms 的过渡动画（影响操作反馈感）
- 所有不可逆操作必须有确认步骤

## 产出物落盘路径

| 产出物 | 路径 | 形态 |
|--------|------|------|
| 可交互原型站 | `docs/02-design/interactive-prototype/{version}/`（`index.html` + `pages/*.html` + `assets/*`） | 多文件静态 HTML 站 |
| 原型清单 | 同目录 `prototype.json` | JSON（pages/routes/covers） |

> `{version}` = SKILL frontmatter version。落盘是任务完成的硬性判定标准。

## Examples

删除商品交互设计示例（含 confirmation dialog、防重复点击、撤销支持、空状态设计）见 `references/examples.md`。

## Evaluation Checklist

- [ ] 每个页面至少 3 个可交互元素
- [ ] 交互覆盖率 ≥ 85%
- [ ] 所有按钮有防重复点击 guard
- [ ] 表单有完整的提交流程（校验->提交->反馈->重置）
- [ ] 所有不可逆操作有确认步骤
- [ ] 过渡动画时长 ≤ 500ms
- [ ] 所有列表/表格页面有空状态设计
- [ ] 可访问性满足 WCAG 2.1 AA（Tab 导航 + aria-label + 颜色对比度）
- [ ] 所有页面跳转有返回路径
- [ ] 五条硬约束逐条成立：零构建可开、零外部资源、`data-covers` 覆盖全部 UC、`prototype.json` 与磁盘一致且无越界、每页 ≥2 个可切换状态
- [ ] **产出物已落盘到 `docs/02-design/interactive-prototype/{version}/`（HTML 站 + `prototype.json`），`check-prototype` 静态通过**

## 依赖

- **上游**: high-fidelity（高保真设计）；间接依赖 prototype-design（低保真原型）
- **下游**: spec-document-refinement（需求文档完善）
