---
name: context-checkpoint
description: 按需上下文检查点与换窗交接协议。在阶段/批次完成、跨模块切换、大范围探索结束、连续失败或上下文紧张时，写结构化检查点并用新窗口恢复；只做交接与恢复，不宣称压缩当前上下文、不做 token 计量、不自动删档。
activate_for: "上下文检查点, 换窗, 交接, handoff, checkpoint, 上下文快满, 续接, 上下文紧张"
version: 1.1.0
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/context-checkpoint；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# context-checkpoint（按需检查点 / 换窗）

> **定位**：全局交接协议。控制面在项目规约文档（如 `AGENTS.md` / `CONTRIBUTING.md` 中的上下文协议；本技能不绑定具体工程），本技能只承载操作手册（模板 / 命令 / 恢复 / 反模式）。
> 不替代 `headroom`（后续读取规模）与宿主 compaction（真正压缩层）。**不宣称**释放当前窗口或降低已用上下文。

## 1. 触发条件（与项目规约文档同一张表）

满足任一即写检查点：

| 触发 | 说明 |
|---|---|
| 阶段 / TODO 批次完成 | 一个可独立验收的单元刚收尾，结论已固化 |
| 跨仓或跨模块切换前 | 上下文主体即将换主题 |
| 大范围探索结束 | 调研结论已定，过程材料不再需要 |
| 同一问题连续失败 2 次 | 换窗可打断错误路径依赖 |
| 宿主提示上下文紧张 | 宿主明确给出余量信号时 |

## 2. 豁免（明确不建）

- 小任务、单文件局部改动；
- 上下文余量充足且没有交接需求；
- 仅为「多存一份」而重复记录。

检查点是交接工具，不是每轮仪式。**宁可不建，也不要写流水账。**

## 3. 检查点摘要模板（固定小节，缺项写「无」）

```md
## 目标
<一句话：这件事要达成什么>

## 已完成
<逐条，带证据：命令 / 产物路径 / 测试名>

## 关键决策
<为什么这样做；被否决的方案与原因>

## 未完成
<剩余任务 + 阻塞点 + 解除条件>

## 关键文件
<绝对路径或仓库相对路径；只列恢复时必读的>

## 恢复步骤
<新窗口第一件事做什么；按序可执行>

## 禁止项
<不要重复踩的坑、不要碰的目录、不要把未验证说成已完成>
```

约束：不写凭据、密钥、大段原始日志；引用路径要能在新窗口直接打开。

## 4. 命令（在工程根目录执行）

检查点脚本位置以项目文档为准：生成工程在 `scripts/context.mjs`；维护仓若脚本随技能提供，在技能目录下的 `scripts/context.mjs`（技能目录可能是 `.trae/skills` 或 `.agents/skills`）。二选一执行：

```bash
# 形态 A：脚本在 scripts/
node scripts/context.mjs save --title "B3 完成" --phase B3 \
  --file runtime/tmp/context-checkpoint/summary.md --ref AGENTS.md --tag handoff
node scripts/context.mjs list --limit 20
node scripts/context.mjs search "关键词"
node scripts/context.mjs show <id>
node scripts/context.mjs status
node scripts/context.mjs prune --keep 20 --yes

# 形态 B：脚本在 <技能目录>/scripts/
node <技能目录>/scripts/context.mjs save --title "B3 完成" --phase B3 \
  --file runtime/tmp/context-checkpoint/summary.md --ref AGENTS.md --tag handoff
node <技能目录>/scripts/context.mjs list --limit 20
node <技能目录>/scripts/context.mjs search "关键词"
node <技能目录>/scripts/context.mjs show <id>
node <技能目录>/scripts/context.mjs status
node <技能目录>/scripts/context.mjs prune --keep 20 --yes
```

- 存储：`runtime/tmp/context/`（不入库）；`CONTEXT_STORE_DIR` 可覆盖（测试用）。
- `save` 必须给 `--title`，且 `--file` / `--text` 二选一；脚本会校验 cwd 是否为工程根。
- `prune` 是破坏性操作，必须显式 `--yes`；默认不自动删除。
- `show` 会校验 sha256，文件被改动时退出 3。

## 5. 换窗与恢复

**宿主提供 `new_context` 时**：先 `save` → 用最小 handoff note（检查点 id + 一行状态 + 「先 `show <id>`」）调用 → 新窗口第一动作 `show <id>` 并按「恢复步骤」继续。

**宿主不提供 `new_context` 时**：先 `save` → 开新会话 → `show`（不知道 id 就 `list --limit 5`）→ 需要定位历史结论时 `search "<关键词>"`。

handoff note 示例：

```
检查点：cp-xxxxxxxx-xxxxxxxx（B3 完成，剩 B4 待授权）
下一步：先 node scripts/context.mjs show cp-xxxxxxxx-xxxxxxxx
```

## 6. 反模式（禁止）

- 把检查点当「压缩」，声称释放了上下文或省了多少 token；
- 不写检查点直接换窗，靠记忆恢复；
- 把整段对话、全量日志、凭据写进摘要；
- 每轮都建检查点，制造噪声；
- 自动批量删除历史检查点（只允许人工 `prune`）；
- 在子目录执行写操作（会被工程根锚点校验拒绝，不要绕过）。

## 7. 联动

- **headroom**：余量收紧时先按 headroom 约束读取；确需交接再走本技能。
- **flow / 技能路由**：若项目提供 flow 或技能路由工具，可用它检索本技能（仅建议，不阻断）。
- 本技能触发条件或命令变更时，同步项目规约文档、注册表计数与认知索引。
