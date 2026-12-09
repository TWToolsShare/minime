---
name: scaffold-upgrade
description: 在 Agent 阶段执行 status --gate → upgrade-diff → upgrade --strict → 冲突处理 → 门禁复跑；独立用户等价命令见 README「仅用脚手架」。Invoke before release when status --gate reports behind, or when the user mentions 升级脚手架, 升级工程, scaffold upgrade.
activate_for: "升级脚手架, 升级工程, scaffold upgrade"
version: "1.0.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/scaffold-upgrade；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# scaffold-upgrade

发布前的脚手架升级闭环。**与独立用户完全一致**：所有步骤都是 CLI 命令，本技能只按顺序执行并处理冲突。

## 流程（顺序不可颠倒）

1. `node <weave-envs>/scaffold/generator/index.mjs status --out <project> --gate --json`
2. 落后 → `node <weave-envs>/scaffold/generator/index.mjs upgrade-diff --out <project>`（只读）
3. `node <weave-envs>/scaffold/generator/index.mjs upgrade --out <project> --strict`
4. 逐个处理 `.rej`：保留冲突标记，人工/AI 逐条合并；**不得整文件覆盖**
5. 删除已处理完的 `.rej`；`node <weave-envs>/scaffold/generator/index.mjs status --out <project> --gate`（必须退出 0）
6. `node <project>/scripts/flow.mjs check`；`node <project>/scripts/test-gate.mjs`（按阶段）
7. 记录 before/after `scaffoldVersion` 到 `SCAFFOLD.md` 与当前计划

## 退出码约定

| 码 | 含义 |
|---|---|
| 0 | 可发布 |
| 1 | 存在阻断项（落后 / 链不完整 / 依赖落后 / `.rej` 未处理） |
| 2 | 用法/参数错误 |
| 3 | 未纳管（缺 manifest） |
| 4 | 迁移链不完整 |

## 策略

- `status --gate` 非零：阻断发布；
- `upgrade --strict` 非零：任务不得标记完成，按 `.rej` 清单逐条处理；
- 重跑 `upgrade` 若仍有 `.rej`，先列清单处理，不做静默 no-op。

## 禁止

- 不得跳过 `upgrade-diff`；
- 不得自动吞掉 `.rej`，不得 `rm` 了事（丢弃冲突属已知残余风险）；
- 不得回滚用户业务代码。
