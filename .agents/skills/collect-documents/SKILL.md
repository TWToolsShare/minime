---
name: collect-documents
description: 收集用户提供的原始项目文档（需求文档、规格说明、设计方案、会议纪要等），统一存储到 docs/00-project-management/original-docs/ 并以 README.md 索引。后续编写分派单时在 context_files 清单中列明文档路径，避免下游 member 重复向用户索取。
activate_for: "文档收集, 原始文档, 文档索引"
version: "1.2.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/collect-documents；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# collect-documents

PM member 首先执行的技能。将用户提供的所有原始文档收集到统一位置，建立索引。

## 触发条件

- PM member 首次启动（项目初始化）
- 用户提供新的原始文档
- 编写 WBS/任务分派单前（确保文档已收集，分派单 context_files 可列明路径）

## 统一存储路径

```
docs/00-project-management/original-docs/
├── README.md                  # 文档索引（自动维护）
├── {文档名称}.md               # 用户提供的文档（按原名称保存）
└── ...
```

## 工作流

### Step 1: 经统一询问入口询问用户

如果用户提到了文档但未明确提供内容，经统一询问入口 `weave_inquiry`（`kind='input'`、`audience='human'`）询问：

```
请提供项目的原始文档。支持以下方式：
1. 直接粘贴文档内容
2. 提供文档文件路径
3. 描述文档存放位置

已有的文档会统一存储，供所有下游 Agent 使用。
```

### Step 2: 收集文档

对每份文档：
1. 获取文档内容（read_file 读取 / 用户直接粘贴 / web_fetch 从 URL 获取）
2. 确定文档名称（使用用户描述的名称，或从文件名/标题提取）
3. 使用 write_file 保存到 `docs/00-project-management/original-docs/{文档名称}.md`

### Step 3: 建立索引

创建/更新 `docs/00-project-management/original-docs/README.md`：

```markdown
# 原始项目文档索引

> 本文档由 PM member 自动维护。下游 member 可先阅读此索引，再按需读取具体文档。

## 文档列表

| # | 文档名称 | 类型 | 内容概要 | 路径 |
|---|---------|------|---------|------|
| 1 | {名称1} | {需求/设计/技术/其他} | {一句话概要} | [{名称1}.md]({名称1}.md) |
| 2 | {名称2} | ... | ... | ... |

## 使用说明

下游 member 如需原始文档，请先阅读本索引。
```

### Step 4: 记录变更

更新完成后，通知用户已收集的文档数量和索引位置。

## 分派单中列明文档路径

PM 不执行 invoke_agent。编写任务分派单（task-dispatch）时，在每条任务的 `context_files` 清单中列明相关文档路径，供 captain 执行分派时传递给下游 member：

```
context_files:
  - docs/00-project-management/original-docs/README.md
  - docs/00-project-management/original-docs/需求文档.md
```

## 决策规则

- 用户提供的任何文档都必须保存，不可遗漏
- 文档索引 README.md 必须与实际文件保持同步
- 分派单每条任务的 context_files 至少包含 README.md 索引文件
- 文档名使用中文（便于识别），统一 `.md` 格式
