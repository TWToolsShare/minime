---
name: aoci-maintain
description: 通用 AOCI 认知维护协议。仅在用户明确要求维护、同步或对齐 AOCI 认知时触发，不因普通代码改动或索引 stale 自动触发。流程覆盖排他性前置检查、会话认知契约与完整掌握、逐仓增量维护与写前校验、终态证明、完成后输出当前项目 AOCI 具体状况，以及只提交 AOCI 产出物和切分支合并策略。
activate_for: AOCI维护, AOCI 同步, AOCI 对齐, aoci maintain, 认知索引维护, 维护 AOCI, AOCI 掌握, 同步认知
version: 2.0.0
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/aoci-maintain；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->

# AOCI 认知维护（通用）

你被激活了。目标：在用户明确要求时，把目标仓库的 AOCI 认知从任意状态（stale / repair_required / pending recovery）治理到 `aligned=true`，**真正读懂并验证**当前认知（不是只写不读），最后给用户一份当前项目 AOCI 的具体状况。

## 0. 触发与边界

**唯一触发**：用户明确要求「维护 / 同步 / 对齐 AOCI 认知」。

**不触发**（改用只读命令即可，不要进入维护）：

- 代码改动后索引出现 stale —— 这是正常状态，等用户要求维护时再处理；
- 提交前想确认能否提交 —— 跑 `aoci --repo <仓> check`；
- 只想查询某块认知 —— 用 `aoci_search` / `aoci_get_entries`；
- 新仓首次建立索引 / 从 Legacy 迁移 —— 走 `aoci index agent guide` 的 onboarding，不在本技能范围。

**权威边界**（按 AOCI 运行合同）：

- 机器事实只由当前编译版本的 Schema、Spec、Validator 与工具返回决定；本技能、AGENTS、说明书都不能覆盖机器事实。
- 认知「模型生成、模型读取」：标签与 F/R/A/S 由模型创作；路径扫描、AST、正则只能辅助定位与校验，不能生成或拼接语义。
- **错误认知比暂时缺失更有害**：证据不足时宁可不写，**禁止猜写、禁止降档、禁止手工编辑 `aoci.*.txt`**。
- 内部批次不是用户决策：`remaining` 非零就继续领取，不中途问用户要不要继续。
- 允许提交（用户已授权提交时）；**推送、打 tag、版本升级、制品发布必须单独授权**。

## 1. 目标仓库发现（不写死仓库清单）

按以下顺序确定本次维护的目标：

1. **用户指定**：给出仓路径/名称时以用户为准。
2. **工作区已注册的 AOCI 服务**：`ToolSearch` 查询 `aoci maintain`，或读工作区的 MCP 配置（Trae `.trae/mcp.json` / Cursor `.cursor/mcp.json` / Pi `.pi/mcp.json` / Codex `.codex/config.toml`），由 server 的 `cwd` / 启动参数反推仓库根。
3. **兜底扫描**：从工作区根做有限深度查找，同时含 `aoci.txt` 与 `.aoci/` 的目录即候选；跳过 `node_modules`、`.git`、`dist`、`build`、`archive` 等非活跃目录。

维护顺序：项目文档/注册表声明了依赖顺序就遵循；否则**根仓优先，其余按路径深度、再按字母序**。同一时刻只对一个仓做写操作，只读检查可并行。

## 2. 阶段 0：排他性前置检查（硬门）

维护会重写 `aoci.*.txt`，与其他 Agent 的写入、提交、切分支互斥。**任何证据表明可能有人正在工作，都必须停下来问用户。**

### 2.1 证据收集（通用）

```bash
# ① 活跃工作树：项目有 worktree 机制时逐个检查
git worktree list --porcelain 2>/dev/null | grep '^worktree ' | sed 's/^worktree //' | while read -r wt; do
  echo "== $wt"; git -C "$wt" status --short | head -20
done

# ② 目标仓的非 AOCI 未提交改动（AOCI 产出物本身就是脏的，不算证据）
for r in <目标仓...>; do
  echo "== $r"
  git -C "$r" status --porcelain \
    | grep -vE '^(.. )?(aoci\.txt|aoci\.code\.txt|aoci\.meta\.txt|aoci\.database\.txt|\.aoci-baseline|\.aoci-scope\.json|\.aoci/baseline\.json)$' \
    | head -20
done

# ③ 疑似 Agent 进程（best-effort，仅作提示，不能证明没有）
ps -Ao pid,etime,command | grep -Ei '(^|/)(dsh|trae-cli|codex|claude|aider|cline)' | grep -v grep

# ④ AOCI 自身是否处于未完成状态（上一轮中断 / pending recovery）
for r in <目标仓...>; do echo "== $r"; aoci --repo "$r" check 2>&1 | tail -5; done
```

### 2.2 判定

| 结果 | 动作 |
|---|---|
| ① 有非空工作树；② 有非 AOCI 未提交改动；④ 报 pending recovery / repair_required | **停止**，用 `AskUserQuestion` 列出证据（仓 / 路径 / 时间），说明疑似有其他 Agent 正在工作，请用户确认 |
| ③ 只有疑似进程 | 一并提示，不单独阻断（可能包含用户自己的编辑器） |
| 全部干净且用户确认 | 继续，写占位锁 |

- 用户确认「无其他 Agent」后才可继续；未确认则结束并说明原因。
- **不得**自行 `git stash`、`git checkout --`、删工作树、杀进程来制造干净状态。
- 锁（可选）：项目有 `runtime/tmp/` 就写 `runtime/tmp/aoci-maintain.lock`（pid / 时间 / 会话 / 目标仓），否则写到系统临时目录；结束或中止时删除。发现未过期旧锁 → 作为证据询问用户。

## 3. 阶段 1：读合同 + 完整掌握（先掌握，再动手）

AOCI 合同要求「正常 Agent Run 开始时读取一次运行合同，并请求一次完整 Overview，完成交付确认与一次性认证」。**没完成这一步，不得声称掌握系统，也不得开始创作。**

### 3.1 读运行合同

```text
ToolSearch        tool_names: ["mcp_<server>_aoci_rules", "mcp_<server>_aoci_overview"]
DeferExecuteTool  toolName: "mcp_<server>_aoci_rules" params: {}
```

同一认知周期只读一次；宿主压缩后合同不可靠时，重新读一次。

### 3.2 完整读取 Overview 并认证

```text
DeferExecuteTool  aoci_overview  { "scope": "all" }
# continuation_required=true 时，原样回传 next_cursor，直到 completed=true
DeferExecuteTool  aoci_overview  { "scope": "all", "cursor": "<next_cursor>" }
# 结束时按最后一块的 attestation_prompt：确认交付 + 提交一次 model-cognition-attestation/v1
```

硬规则：

- 分块期间**不得**询问用户、不得用 `aoci_search` / `aoci_get_entries` / 记忆 / 源码去补缺块；缺块、重复、乱序、Host 截断即停止。
- `entry_count` 只计正式 Entry；`ordinal` 是 1-based 位置；`index_sha256` / `entry_sequence_sha256` / `entry_count` 原样回绑 Challenge。
- 返回 `delivery_mode=capacity_stop`（`host_context_capacity_exceeded`）时**不要重试、不要调小 chunk_tokens**；按 source-bound 继续，且不得作无保留的完整认知声明。
- 宿主压缩后：先重读合同，再用新的 `refresh_event_id` 声明 `context_compaction`，发起普通完整 Overview 并重新认证。
- 认证成功，只输出合同规定的这句话：
  `已完整读取并校验AOCI：<entry_count>/<entry_count>条、约<estimated_tokens> tokens、共<chunk_count>块，Challenge <passed>/<total>、索引覆盖率<coverage_percent>%；我对系统框架的掌握度约<system_mastery_percent>%。`
- 交付失败，只输出：
  `AOCI完整读取失败：已读取<received>/<total>块，索引覆盖率约<coverage>%；原因是<reason>，当前不能声称已经掌握完整系统框架。`
- `current_system_cognition_reliable=true` 才允许无保留地声称当前完整系统认知可靠。

### 3.3 多仓时的掌握范围

- 用户指定的「当前项目」必须完成完整掌握。
- 其余被维护仓若 Overview 在交付预算内，同样执行；预算不足或仓过多时，用 `aoci_overview { "check_only": true }` 取 checkpoint 事实，并在最终报告中**明确标注哪些仓未做完整掌握**。
- 掌握结果（receipt / coverage / mastery）记入最终报告。

## 4. 阶段 2：盘点

逐仓（只读）：

```bash
aoci --repo <仓> status --deep    # 对齐状态与差集计数
aoci --repo <仓> verify           # 原始四态、Missing 三分、完整策展路径
aoci --repo <仓> check            # 提交门禁（可能追加本地 Ledger）
```

记录每仓：`aligned` / `stale N` / `repair_required` / `pending recovery` / 索引缺失。
范围收窄不属于默认动作：仅在用户明确要求时，改项目的 scope 清单（如 `.aoci-scope.json`）并用项目提供的重放脚本幂等重放（例如 `aoci-baseline.sh`，其实现为 `aoci-scope.mjs`）；项目没有该脚本时按 `aoci scope` / `aoci config` 的 Guide 处理。

## 5. 阶段 3：逐仓维护循环

受管对象到达**最终稳定状态**后才进入维护；只读任务不调用维护工具。

```
maintain({}) → 解析批次 → 读源码 → 创作 FRAS → 写前校验 → update_entry(完整批次)
   ↑                                                              │
   └──────── remaining>0 / repair_required 修复后重提 ←───────────┘
```

### 5.1 领取批次

```text
ToolSearch        tool_names: ["mcp_<server>_aoci_maintain", "mcp_<server>_aoci_update_entry"]
DeferExecuteTool  aoci_maintain  params: {}
```

- 记住：`code_plan.batch_id`、`candidates`、`authoring_batch.remaining`、`orphan_remove_candidates`、`observe_review`、`refresh_status`。
- 大输出：MCP 通常会把大响应落盘（`~/.trae-cn/work/.trae/mcp-output/*.txt` 等）。记路径，用 `Shell` 解析，**不要把整段 JSON 读进上下文**。
- 解析参考（把 MCP 包裹还原成纯 JSON）：

```bash
python3 - "$OUT" "$META" <<'PY'
import json, re, sys
raw = open(sys.argv[1]).read()
try:
    d = json.loads(raw)                      # 已是纯 JSON
except Exception:
    m = re.search(r'"text":"(.*)"', raw, re.S)
    d = json.loads(json.loads('"' + m.group(1) + '"'))
json.dump(d, open(sys.argv[2], 'w'), ensure_ascii=False)
print(d.get('status'), d.get('aligned'),
      (d.get('code_plan') or {}).get('batch_id'),
      len(d.get('candidates') or []),
      (d.get('authoring_batch') or {}).get('remaining'))
PY
```

### 5.2 批次身份

- `code_batch_id` **只能**取 `code_plan.batch_id`。
- **绝不能**用 `authoring_batch.batch_identity`（两者不同，填错会被拒）。
- Database 候选用 `batch_id`，且不得把 Evidence 哈希复制到 `source_sha256`。

### 5.3 创作 FRAS

- 先读当前 Header/Meta 字典（`aoci_header`），再读目标源码、测试、配置与必要关联证据。
- **更新类**：保留 F/R/A/S 语义与 A/B/C 档，只做机器要求的最小修复。
- **新建类**：按源码写 `filename[tag]: F:... | R:... | A:... | S:...`，`filename` 必须是 `basename(path)`。
- `candidate_id` / `path` / `source_sha256` 与候选**逐字节一致**，不手抄、不重算。
- 整批提交：不得只提子集，不得用空 `entries` 试探。

### 5.4 硬规则与预算

| 项 | 规则 |
|---|---|
| E 档 | 必须等于候选 `expected_e[0]`（常见 T/M/L/S），这是 stale 条目最常见的成因 |
| C 档 | 不得低于 `existing_entry` 的 C；拒绝降档 |
| 标签 | 必须落在当前 Meta 字典允许域内；C 为 1-9；E 由机器指定 |
| R | 每项 `code:<仓库相对路径>` 或 `-`，一般 ≤8 项 |
| S | 配额随 C 档变化（常见 C≤3 时 ≤50 rune，C4-7 ≤200，C8-9 ≤600）；同时受 token 上限约束（UTF-8 字节/3，CJK 约 1 token） |
| 语义 | 只写「文件此刻是什么」，不写演进叙事（“改为 / 以前是”会被告警） |

预算以候选 `cost` 或 `governance.budget` 为准；两者都没有时，保守按下限处理。

### 5.5 写前校验

若项目提供写前校验器（常见位置 `scripts/validate-aoci-payload.js` 或技能目录下的 `scripts/validate-aoci-payload.js`，可随技能复制到其他项目），**必须**跑（路径以项目实际为准）：

```bash
node scripts/validate-aoci-payload.js --maintain <maintain.json> --payload <payload.json>
```

没有该脚本时按下面清单手工核对（同一组规则）：批次身份、候选集完整性、三字段绑定、单行格式、E 档、C 不降档、F/R/A/S 长度与 token 预算、removals 对齐。

**自检通过不等于外部通过**，最终以 `aoci_update_entry` 的 findings 为准。

### 5.6 提交与结果处理

| 返回 | 动作 |
|---|---|
| `applied` + `remaining=0` + `aligned=true` | 记录 `terminal_proof`，该仓结束，**不再 maintain** |
| `applied` + `remaining>0` | 立刻回到 5.1 领取下一批，不询问用户 |
| `repair_required` + findings | **只修** findings 指向的 `retry_scope` 字段，**重提同一完整批次** |
| `orphan_remove_candidates` | 同批用 `removals` 删除，路径照列表写；非孤儿 removal 会被拒且零写入 |
| `observe_review` | 同批带 `{review_digest, reviewed_by}` 确认后写入 |
| `stopped` | 检查 `failed_step` / `error` / `recovery`；可证明零写入则重新 Plan，安全时 Resume，要求 Rollback 则完成后重新 Plan；不绕过审批、CAS 与安全信号 |
| `refresh_ready_for_overview` | 维护已对齐；按阶段 6 重新 Overview 并认证，拿到维护后的最新掌握 |

## 6. 阶段 4：维护后的再次掌握与终态证明

1. `terminal_proof` 必须同时满足：`governance_result=aligned`、`check_passed=true`、`guide_complete=true`。
2. 若返回 `refresh_ready_for_overview` 或 `semantic_threshold`：重新执行 3.2 的完整 Overview + 认证（这一次是对**维护后**的认知），否则不声称掌握当前状态。
3. 只读交叉验证：`aoci --repo <仓> verify`；CI 门禁用 `check`。
4. **口径**：terminal proof 是机器证据；语义真实性靠人审抽查，不宣称“机器强制”。

## 7. 阶段 5：向用户输出当前项目 AOCI 具体状况

维护不是终点，报告必须让用户看清「现在是什么状态、我掌握了什么」。

### 7.1 数据表（每仓）

| 仓 | 治理状态 | Code 条目 | Database 条目 | 受管对象 | 全量 tokens | 索引覆盖率 | 系统掌握度 | 本轮写入 |
|---|---|---|---|---|---|---|---|---|
| … | aligned | N | N | N | N | N% | N% | N 条 |

### 7.2 索引身份与证明

- 布局与版本：`layout`（如 `volumes-v1`）、`mcp_service_version`。
- 身份指纹：`root_sha256` / `index_sha256` / `scope_identity` 的前 12 位。
- 终态证明：`governance_result` / `check_passed` / `guide_complete`。
- 认知收据：`cognition_state`（valid / uncertain / invalid）、`current_system_cognition_reliable`。

### 7.3 关键认知（证明“掌握”而非“对齐”）

从本次 Overview 中提炼 3–8 条当前项目的关键事实，例如：分层与依赖方向、核心入口与扩展点、不可违反的工程约束、关键配置与版本源、已知风险点。
每条都要能在索引里指到对应条目（文件路径或对象标识）。

### 7.4 变更与未做

- 本轮写入的条目数与涉及文件。
- 未做：推送 / tag / 版本升级 / 发布（需单独授权）。
- 残留风险、未掌握范围（如多仓中只做了 `check_only` 的仓）。

## 8. 阶段 6：只提交 AOCI 产出物

仅在用户授权提交后执行；**只提交 AOCI 产出物，绝不夹带其他未提交内容**。

### 8.1 白名单（按仓实际跟踪情况取交集）

`aoci.txt`、`aoci.code.txt`、`aoci.meta.txt`、`aoci.database.txt`、`.aoci-scope.json`、`.aoci-baseline`、`.aoci/baseline.json`。

- 只提交**已跟踪且本轮变更**的文件；未跟踪的本地状态不新增入库。
- `runtime/tmp/`、`.aoci/fingerprints.json`、`.aoci/governance/` 等本地状态不入库。
- 版本锁（如 `_version.lock.json`）不是 AOCI 产出物，维护不碰。

### 8.2 提交命令（逐仓、按路径）

```bash
for r in <目标仓...>; do
  files=$(git -C "$r" status --porcelain -- \
            aoci.txt aoci.code.txt aoci.meta.txt aoci.database.txt \
            .aoci-scope.json .aoci-baseline .aoci/baseline.json \
          | grep -v '^??' | awk '{print $2}')
  [ -z "$files" ] && continue
  git -C "$r" add -- $files
  git -C "$r" commit -m "chore(aoci): 刷新认知索引与基线" -- $files
  git -C "$r" show --stat --oneline HEAD | head -10
done
```

- 用 `git commit -- <路径>`：即使索引里有别人暂存的改动，也只提交列出的路径。
- **禁止** `git add -A` / `git add -u` / `git commit -a`。
- 无变更的仓不产生空提交；不推送、不打 tag、不改版本号。

## 9. 阶段 7：切换分支与合并

AOCI 文件是**机器可重算的派生物**，不是手写源码。核心原则：**永远不手工解决 `aoci.*.txt` 冲突，不拼接条目；以合并后的源码 + 机器重新签发为准。**

### 9.1 切分支前

1. 按阶段 6 提交本轮 AOCI 产出物（推荐）；用户不同意提交时，先说明影响，禁止静默丢弃。
2. 维护中间产物（payload / maintain 输出）不入库，不要复制到目标分支复用。
3. 确认没有半批未提交的 `maintain`。

### 9.2 切分支后

1. 每仓 `git status --short`，确认无残留。
2. `aoci --repo <仓> verify`；**stale 属正常**（该分支源码不同），走阶段 3 重新 maintain。
3. Baseline 落后时，用项目提供的 scope 重放脚本（如 `aoci-baseline.sh`）按清单幂等重放，再 `--check`；没有脚本则按 Guide 处理。
4. **不复用另一分支的 payload**（`source_sha256` 会不匹配）。

### 9.3 合并

| 冲突对象 | 处理 |
|---|---|
| `aoci.txt` / `aoci.code.txt` / `aoci.meta.txt` | **丢弃两侧内容**：先取任一侧让文件存在、完成合并，再立即对合并后的源码重新 maintain 生成正本。禁止手工拼条目、禁止 `merge=union` |
| `.aoci/baseline.json` | 本地状态，不做三方合并；以重放结果为准 |
| scope 清单（如 `.aoci-scope.json`） | 按语义合并（并集或以目标分支为准），合并后 `--check`，落后则重放 |
| 跨仓 | 各仓独立，不跨仓复制认知 |

- 可选加固（需仓主确认后加）：在 `.gitattributes` 把 `aoci.*.txt` 标为 `merge=binary`，让冲突显式化。
- 合并完成后必须逐仓 `verify` + 重新取得终态证明；**不得假设“合并即对齐”**。

### 9.4 工作树（worktree）

- 认知属于**分支内容**：只在主工作区当前 checkout 的分支维护，不在工作树里写认知。
- 其他 Agent 在工作树开发时，按阶段 0 处理；其分支合并回主干后，再对主干 verify / 维护。

## 10. 中断、恢复与降级

- 维护被中断：不手工补索引；重新 `aoci_maintain` 领取机器重新签发的当前批次；pending recovery 按 Guide 恢复。
- `repair_required` + `result=authoring_required` 是正常领批状态，不是失败。
- 工具不可用：如实说明「本轮无法维护」，保留盘点与掌握结果，不伪造 aligned。
- 机器 findings 与自检冲突：以 findings 为准，修 `retry_scope` 后重提完整批次。
- 上下文紧张：先按项目的检查点技能写交接（当前仓、批次号、剩余条数、输出文件路径），再换窗。宿主压缩后必须重读合同并重新 Overview。

## 11. 反模式

- 把 `authoring_batch.batch_identity` 当 `code_batch_id`。
- 提交候选子集，或用空 `entries` 试探接口。
- 手抄 `source_sha256` / 手改 `candidate_id`。
- 用 token 估算代替 rune 上限；为压 S 删掉关键约束。
- 没读 Overview 就自称掌握；attestation 失败仍声称完整认知可靠。
- 分块 Overview 中途问用户、用 search/记忆补块。
- 把 MCP 大输出整段读进上下文。
- 维护后又改受管文件却不重新维护（维护结果即失效）。
- 切分支 / 合并后假设认知仍对齐。
- 一次提交夹带非 AOCI 改动。

## 12. 收尾报告骨架

```md
## AOCI 维护结果（<项目名>）

### 掌握情况
已完整读取并校验AOCI：N/N 条、约 N tokens、共 N 块，Challenge N/N、索引覆盖率 N%；系统框架掌握度约 N%。

### 各仓状态
| 仓 | 状态 | Code 条目 | 受管对象 | tokens | 覆盖率 | 掌握度 | 本轮写入 |
|---|---|---|---|---|---|---|---|
| … | aligned | … | … | … | … | … | … |

### 索引身份与证明
layout / mcp_service_version / root_sha256 前 12 位 / terminal_proof 三项

### 当前项目关键认知
- …

### 变更与未做
- 本轮写入：N 条，涉及 …
- 未做：推送 / tag / 版本升级 / 发布（需单独授权）
- 未掌握范围：无 / …
```

## 13. 与其他技能联动

- **上下文**：维护前后需要换窗时用项目的检查点技能；压缩后重读 AOCI 合同并重新 Overview。
- **读取规模**：MCP 大输出落盘解析，遵守项目的上下文预算约定。
- **最小改动**：payload 与脚本不引入新依赖，优先复用现有校验器。
- **自更新**：AOCI 合同、工具名、报告口径变化时更新本文件（规则/检查项 `minor`，流程不兼容 `major`），只写长期方法论。
