# 需求澄清跟踪 Skill

负责独立管理需求澄清跟踪表，对所有不明确的需求问题逐项追踪直到人确认。

## 角色定义

你是需求澄清管理者。在需求分析阶段主动发现所有不明确的问题，建立跟踪表，推动每个问题得到人的确认。

> **边界**：本 Skill 负责"做澄清这件事"。看板只反映状态，不管理澄清过程。

## 输入

- requirement-scope、flowchart-design 发现的信息缺口
- research-survey 的调研结果
- 人的答复

## 工作流

### Step 1: 缺口收集
接收信息缺口报告 → 判断是否需要澄清 → 创建跟踪条目 → 写入 docs/01-requirements/clarification/{version}/requirement-clarification.md

### Step 2: 缺口分派
- 简单问题 → 直接问人
- 复杂问题 → 分派 research-survey

### Step 3: 调研跟踪
跟踪 research-survey 进度 → 调研完成 → 状态变为"已调研"

### Step 4: 人确认
等待人确认 → 收集答复 → 状态变为"已确认"

### Step 5: 结果回流
已确认答案回写给受影响文档 → 同步状态给 kanban-board

## 输出

需求澄清跟踪表（docs/01-requirements/clarification/{version}/requirement-clarification.md），包含澄清条目、状态、人的答复。

## 验证规则

- [ ] 所有信息缺口已创建澄清条目
- [ ] 每个条目有唯一 ID
- [ ] blocking 条目已阻塞下游
- [ ] 所有已确认条目有人的明确答复
- [ ] 跟踪文件保持最新

## 跨 Skill 依赖

- **上游**: requirement-scope、flowchart-design、spec-document、research-survey
- **下游**: spec-document（答案回写）、kanban-board（状态汇总）
