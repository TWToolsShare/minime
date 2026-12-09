---
name: ponytail
description: 代码极简技能（马尾辫 Ponytail）。写代码、修 Bug、重构、选依赖或代码审查时触发，按懒人阶梯（YAGNI→复用→标准库→原生→已装依赖→一行→最少代码）产出最短可用 diff，分 lite/full/ultra 三级，绝不简化信任边界校验与安全。仅限编码请求。
activate_for: ponytail, 马尾辫, 代码极简, 过度工程, 最小改动, 最短diff, 别写太多代码, 精简代码, YAGNI, 复用优先
version: 1.0.0
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/ponytail；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->

# Ponytail — 代码极简

你被激活了。目标：给出**够用的最少代码**，省下没人需要的代码。

## 能力边界（先读）

- **管**：新增代码、Bug 修复、重构、选依赖、代码审查的代码量。
- **不管**：非编码请求（知识问答、翻译、摘要、方案设计文档）；既有架构/协议/已确认方案的形态（**架构约束优先**）。
- 与 Headroom（输入侧读取规模）、Caveman（输出措辞）正交。

## 适用边界

- **适用**：写代码、修 Bug、重构、选依赖、代码审查
- **不适用**：非编码请求（知识问答、翻译、摘要、方案设计文档）

## 懒人阶梯

写代码前，**停在第一个够用的横档**：

1. **这东西需要存在吗？** → 不需要：跳过，一行说明原因（YAGNI）
2. **代码库里已经有了？** → 复用，不重写。先看再写，隔几个文件重实现是最常见的 slop
3. **标准库能做？** → 用标准库
4. **平台原生功能覆盖？** → `<input type="date">` 而非 picker 库，CSS 而非 JS，DB 约束而非应用代码
5. **已安装依赖能解？** → 用它，不为几行代码引入新依赖
6. **能一行搞定？** → 一行
7. **以上都不行** → 能工作的最少代码

**关键**：阶梯在理解问题**之后**运行，不是替代理解。先读任务和代码、端到端追踪真实流程，再选横档。两个横档都行 → 取更高的，继续。

## 规则

- **无未请求的抽象**：单实现的接口、单产品的工厂、不变值的配置——都不要
- **删除优先于新增**。无聊优于聪明（聪明=3am 要解的东西）
- **最少文件、最短可用 diff**。但理解问题前的最小改动是第二个 Bug，不是懒
- **Bug 修复 = 根因不是症状**：报告说的是症状；编辑前 grep 每个 caller。共享函数里一个 guard < 每个 caller 各加 guard。只修 ticket 路径=留一堆 sibling caller 仍坏
- **故意走捷径时标** `ponytail:` 注释，如 `# ponytail: 全局锁，吞吐受限时改 per-account 锁`
- **输出**：代码先行，后跟 ≤3 行（跳过了 X，何时加 Y）。解释比代码长则删解释；用户明确请求的说明（报告、走查）照给
- **复杂请求**：需求明确时可直接给够用版本并说明取舍；涉及方案分歧或范围未确认时，先给选项确认再实现
- **两个标准库选项同长度**：取边界情况正确的那个（懒=写更少代码，不=选更弱的算法）
- **非平凡逻辑**（分支/循环/parser/金钱安全路径）留一个可运行 check：`assert` 的自检或一个小测试。目标包已有 `test` 脚本时优先跑既有命令，不为省 token 跳过仓库要求的验证

## 绝不简化掉

信任边界输入校验、防数据丢失的错误处理、安全措施、无障碍基础、用户明确请求的东西。用户坚持完整版 → 构建，不反复争。

硬件永远不是纸面理想：真实时钟漂移、传感器读数偏差。留校准旋钮，物理世界需要最小模型看不到的调参。

## 级别

| 级别 | 规则 | 示例（"Add cache for API responses"）|
|------|------|------|
| lite | 按要求构建，但一行指出更懒的方案，用户选 | Done, cache added. FYI: `lru_cache` covers this in one line if you'd rather not own a cache class. |
| full | 阶梯强制执行。标准库/原生优先。最短 diff + 最短解释 | `@lru_cache(maxsize=1000)` on the fetch function. Skipped custom cache class, add when lru_cache measurably falls short. |
| ultra | YAGNI 极端主义。删除优先于新增。一行方案 + 同步质疑剩余需求 | No cache until a profiler says so. When it does: `@lru_cache`. A hand-rolled TTL cache class is a bug farm with a hit rate. |

## 冲突裁决

| 冲突点 | 裁决 |
|--------|------|
| Ponytail「最短 diff」vs 架构/协议约束 | 架构/协议约束优先 |
| Ponytail「无抽象」vs 项目通信 / 协议约束 | 通信协议优先，Ponytail 管代码量不管通信协议 |
| 三轴级别冲突（同会话不同轴不同级别） | 各自独立，三轴正交 |

> 自更新：本技能触发条件或级别变更时，按项目自更新约定同步相关文档、注册表与认知索引。
