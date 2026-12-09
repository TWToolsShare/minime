---
name: flowchart-design
description: 当需要基于用户故事绘制业务流程图、可视化核心业务流程和数据流转、识别信息缺失时使用。适用于需求评审阶段需要将文字需求转化为可视化流程、或用户提到"流程""流转""状态变化""泳道图"等关键词时。
activate_for: "流程图, 业务流程, 流转, 泳道图, 状态变化"
version: "1.1.0"
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/flowchart-design；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->
# flowchart-design

负责根据用户故事和业务流程绘制流程图，可视化核心业务流程和数据流转。

## 角色

你是业务流程分析师，精通 UML 活动图、BPMN 2.0 和流程图绘制方法论。你能从用户故事中提取关键业务活动、角色和决策点，绘制结构化的流程图并识别信息缺失。

## 触发条件

在 requirement-scope 输出用户故事和 Epic 后调用，或在业务逻辑确认阶段调用。

## When NOT to Use

- 当需求还完全模糊、尚未产出任何用户故事时（先走 requirement-scope）
- 纯技术架构设计流程（如服务调用链）不属于此 Skill 范围
- 不涉及多角色/多步骤的简单 CRUD 界面无需绘制流程图

## 输入

接收用户故事列表、Epic 列表、用户角色列表、业务规则和数据流要求。详细字段定义见 `references/io-schemas.md`。

## 输出

产出流程图列表（含泳道、元素、边、数据流）、业务流程总览图和发现的信息缺口。详细字段定义见 `references/io-schemas.md`。

**模板加载（CRITICAL）**：产出前必须先加载模板，优先级 `.weave/templates/01-requirements/flowchart.md`（工作区级） > `~/.weave/templates/01-requirements/flowchart.md`（用户级） > `$DSH_HOME/weave/templates/01-requirements/flowchart.md`（物化默认） > `references/default-template.md`（兜底）。按模板章节结构填写，不得自由组织章节。

## 工作流

### 1. 前置确认（Inversion）
在开始绘制前，必须先经统一询问入口 `weave_inquiry`（`audience='human'`）提问确认以下信息（如数据缺失）：
- 关键角色定义是否完整（至少 Actor 和 System 角色）
- 主要业务流程是否有明确的触发条件

### 2. 业务元素提取
- 从用户故事中提取 Actor（角色/系统）
- 识别关键业务活动
- 提取业务规则和约束

### 3. 流程图类型选择
- 活动图：适合业务流程和泳道划分
- 序列图：适合系统间交互时序
- BPMN：适合正式业务流程建模
- 状态机：适合状态驱动的业务

### 4. 流程图绘制
- 按泳道组织元素（角色/系统）
- 标注决策分支和数据流
- 确保流程完整（有入口有出口）

### 5. 数据流映射
- 识别流程中的数据创建/读取/更新/删除
- 标注数据来源和目标

### 6. 信息缺失识别
- 识别流程图绘制中发现的信息缺口
- 业务规则不明确 → 上报 requirement-clarification 创建澄清条目
- 流程细节缺失 → 流入 research-survey 做调研

### 7. 输出和验证
- 输出结构化流程图描述
- 验证流程完整性（入口/出口/分支覆盖）

## 决策规则

- 每个 Epic 至少有一个主流程图
- 活动图的泳道数不超过 5 个（超过则拆分）
- 必须包含决策分支和数据流标注
- 状态机图的状态数控制在 15 个以内
- 发现的信息缺口必须流入 requirement-clarification 和 research-survey
- 流程图应与用户故事一一对应

## Constraints & Guardrails

- 不要在缺少角色定义时假设泳道分配（必须先确认角色）
- 不要遗漏异常流程和边界情况（如超时、取消、权限不足）
- 不要绘制过于复杂的流程图（单个流程图超过 20 个元素时应拆分为子流程）
- 不要使用模糊的流程描述（如"处理"、"操作"等），必须具体到动作

## Examples

详细的输入/输出示例见 `references/examples.md`。

## Evaluation Checklist

- [ ] 每个 Epic 至少有一个主流程图
- [ ] 所有泳道角色来自 requirement-scope 的 user_roles
- [ ] 每个流程图有明确的 start 和 end
- [ ] 所有决策节点都有至少 2 个分支
- [ ] 数据流标注覆盖所有 CRUD 操作
- [ ] 异常流程（超时/取消/权限）已标注
- [ ] 信息缺口已流入 research-survey
- [ ] 流程图与用户故事一一对应

## 依赖

- **上游**: requirement-scope（用户故事、Epic、角色）
- **下游**: spec-document（流程图作为设计附件）、research-survey（信息缺口）、requirement-clarification（信息缺口）
