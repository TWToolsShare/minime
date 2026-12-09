# 脚手架信息（SCAFFOLD）

> 本文件由脚手架生成，`upgrade` 成功后自动维护 managed 块；块外内容可自由补充。
> 机器可读事实源：`.scaffold/manifest.json` 的 `scaffoldVersion`。

<!-- <scaffold:managed id="scaffold-version"> -->
| 项 | 值 |
|---|---|
| 脚手架版本 | 0.1.0-alpha.93 |
| 版本历史 | `weave-envs/CHANGELOG.md` |
| 升级指南 | `weave-envs/maintain/upgrades/<from>-<to>.md` |
| 依赖基线 | `weave-envs/maintain/baselines/<当前版本>.json` |
<!-- </scaffold:managed> -->

## 升级步骤

1. 把脚手架工具包更新到目标版本（`git pull` 后按 README 重跑 bootstrap；`.weave-envs/` 不会自动更新）。
2. 在工程根执行 `node <weave-envs>/scaffold/generator/index.mjs status --out .`，查看落后版本、迁移链与依赖体检。
3. 读对应的 `maintain/upgrades/<from>-<to>.md` 与 `CHANGELOG.md` 的「升级影响」；依赖版本以 `maintain/baselines/<目标版本>.json` 为准。
4. 先 `upgrade-diff` 只读复核，再 `upgrade` 执行；冲突文件看 `*.rej`。
5. 按指南完成人工项：工具链、`pnpm install` / `./gradlew build`、数据库迁移、业务契约、环境变量与 CI 配置。
6. 成功后本文件与 `.scaffold/manifest.json` 的版本会同步为当前脚手架版本。

## 发布前门禁（可执行）

```bash
node <weave-envs>/scaffold/generator/index.mjs status --out . --gate
```

- 退出码：`0` 可发布；`1` 存在阻断项（落后 / 依赖落后 / 存在 `.rej`）；`2` 用法错误；`3` 未纳管；`4` 迁移链不完整。
- 非零即**阻断发布**：先生成 `scaffold-upgrade` 工作单元，升级并清理 `.rej` 后复跑。
- `upgrade --strict` 产生冲突时退出非零并保留 `.rej`；**逐条合并后再删除 `.rej`**，禁止整文件覆盖。
- 已知残余风险：直接 `rm` 丢弃 `.rej` 不会被机器识别为「已合并」；建议处理后跑一次 `upgrade-diff` 复核冲突文件与模板的一致性。

> 块内版本是**最近一次生成或升级时**的脚手架版本；最初生成时间与来源见 `.scaffold/manifest.json` 的 `generatedAt` / `templateSource`。
