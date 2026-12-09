---
name: scaffold-init
description: 初始化/纳管工程脚手架。调用 weave-envs 的 init 命令完成 generate/adopt/status 路由，并结算当前工作单元。Invoke when the project has no .scaffold/manifest.json, before system-design contract work, or when the user mentions 初始化工程, 生成骨架, 纳管存量工程.
activate_for: "初始化工程, 生成骨架, 纳管存量工程, scaffold init"
version: "1.0.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/scaffold-init；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# scaffold-init

初始化或纳管工程脚手架。**唯一实现是 CLI**，本技能只负责定位、取身份、执行、结算，不复制状态判定。

## 唯一入口

```bash
node <weave-envs>/scaffold/generator/index.mjs init --out <project> --identity-json <plan.scaffold|file> [--yes]
```

## Agent 侧只做四件事

1. 定位 weave-envs：优先 `WEAVE_ENVS_ROOT`，其次依次探测 `./weave-envs`、`./.weave-envs`；找不到即失败，提示「克隆 weave-envs 或设置 WEAVE_ENVS_ROOT」，**禁止手工组装骨架**。
2. 从 `plan.json` 的根级 `scaffold` 块（`name` / `org` / `package` / `profiles`）或现有工程文件取得身份；把 `scaffold` 块写为临时 JSON 传给 `--identity-json`（或直接传工程文件路径）。非交互且身份缺失时 `init` 会退出 2——照实上报，**禁止空值/占位身份继续**。
3. 执行 `init`；把 stdout（`--json`）的 `mode` / `manifestPath` / `scaffoldVersion` / `identitySource` 写入当前任务结果。
4. 执行 `node <project>/scripts/flow.mjs next --phase 03-system-design`，确认不再返回 `scaffold-init`。

## 完成判据

- `.scaffold/manifest.json` 存在且 `scaffoldVersion` 非空；
- `init` 的 `check` 通过（身份一致、无残留占位符）。

## 禁止

- 不得手写/拷贝模板冒充生成结果；
- 不得在已有业务文件的目录上走 `generate`（`init` 必须路由到 `adopt`）；
- 不得手改 `.scaffold/`；
- 不得把 `scaffold-init` 放进 UseCase 的 `dev_tasks`（只能作为顶层 `dev_tasks`）。
