<!-- template-meta: stage=01-requirements artifact=project-scope skill=requirement-scope -->

# {{project_name}} - 项目范围文档模板

> 版本：{{version}}
> 创建时间：{{create_time}}
> 来源文档：{{source_doc_path}}

## 1. 愿景陈述

{{vision_statement}}

---

## 2. 系统边界

### 2.1 范围内（In Scope）

| ID | 范围项 | 说明 |
|----|--------|------|
| IS-01 | {{scope_item_1_name}} | {{scope_item_1_desc}} |
| IS-02 | {{scope_item_2_name}} | {{scope_item_2_desc}} |
<!-- 新增行：按实际范围项数量追加 -->

### 2.2 范围外（Out of Scope）

| ID | 范围项 | 说明 |
|----|--------|------|
| OS-01 | {{out_scope_item_1}} | {{out_scope_item_1_desc}} |
<!-- 新增行：按实际范围外项数量追加 -->

---

## 3. 用户角色

| 角色 | 职责描述 | 操作权限（模块级） | 数据权限 |
|------|----------|-------------------|----------|
| {{role_name_1}} | {{role_desc_1}} | {{role_1_permissions}} | {{role_1_data_scope}} |
<!-- 新增行：按实际角色数量追加 -->

> **权限编码规则**：E0X为模块编号（按Epic编号映射），操作权限使用"增/改/删/查"缩写，数据权限标注"全部数据"或"{{data_scope_rule}}"。

---

## 4. 用户故事

### 4.1 Epic -> Feature -> Story 分层结构

```
Epic-E01: {{epic_1_name}}
├── Feature-F01: {{feature_1_1_name}}
│   ├── Story-S01: {{story_1_1_name}}
│   │   └── Acceptance Criteria: {{story_1_1_ac_count}}条
│   └── Story-S04: {{story_1_4_name}}
│       └── Acceptance Criteria: {{story_1_4_ac_count}}条
├── Feature-F02: {{feature_1_2_name}}
│   ├── Story-S02: {{story_1_2_name}}
│   │   └── Acceptance Criteria: {{story_1_2_ac_count}}条
│   └── Story-S05: {{story_1_5_name}}
│       └── Acceptance Criteria: {{story_1_5_ac_count}}条
└── Feature-F03: {{feature_1_3_name}}
    └── Story-S03: {{story_1_3_name}}
        └── Acceptance Criteria: {{story_1_3_ac_count}}条

Epic-E02: {{epic_2_name}}
├── Feature-F04: {{feature_2_1_name}}
│   ├── Story-S06: {{story_2_1_name}}
│   └── Story-S07: {{story_2_2_name}}
...
```

> **Feature数量约束**：不设预定义数量上限，按项目实际规模动态拆分。

### 4.2 用户故事详情

#### Epic-E01: {{epic_1_name}}

#### Story-S01: {{story_1_1_name}}
> **所属 Feature**：Feature-F01: {{feature_1_1_name}}          ← 新增
> **所属 Epic**：Epic-E01: {{epic_1_name}}
> **作为**：**{{user_role}}**，我希望 **{{user_goal}}**，以便 **{{business_value}}**。  
> **验收条件**：
> - {{ac_1}}
> - {{ac_2}}
> - {{ac_n}}
> 
> **INVEST 检查**：
> - Independent: {{independent_status}}
> - Negotiable: {{negotiable_status}}
> - Valuable: {{valuable_status}}
> - Estimable: {{estimable_status}}
> - Small: {{small_status}}
> - Testable: {{testable_status}}  
> **优先级**: {{priority}}

#### Story-S04: {{story_1_4_name}}
> **所属 Feature**：Feature-F01: {{feature_1_1_name}}          ← 新增
> **所属 Epic**：Epic-E01: {{epic_1_name}}
> **作为**：**{{user_role}}**，我希望 **{{user_goal}}**，以便 **{{business_value}}**。  
> **验收条件**：
> - {{ac_4_1}}
> - {{ac_4_2}}
> 
> **INVEST 检查**：
> - Independent: {{independent_status}}
> - Negotiable: {{negotiable_status}}
> - Valuable: {{valuable_status}}
> - Estimable: {{estimable_status}}
> - Small: {{small_status}}
> - Testable: {{testable_status}}  
> **优先级**: {{priority}}

> **说明**：每个 Story 必须标注所属 Feature 和所属 Epic，确保层级可追溯。

<!-- 按实际Story数量追加，每个 Story 独立一行呈现 -->

---

## 5. 非功能性需求

| ID | 需求项 | 说明 | 可量化指标 | 优先级 |
|----|--------|------|------------|--------|
| NFR-01 | {{nfr_name_1}} | {{nfr_desc_1}} | {{nfr_metric_1}} | {{nfr_priority_1}} |
<!-- 按实际NFR数量追加 -->

### 5.1 软硬件环境需求（ENV）

| ID | 需求项 | 说明 | 可量化指标 |
|----|--------|------|------------|
| ENV-01 | {{env_item_1}} | {{env_desc_1}} | {{env_metric_1}} |
<!-- 按实际环境需求追加 -->

### 5.2 用户界面需求（UI）

| ID | 需求项 | 说明 | 可量化指标 |
|----|--------|------|------------|
| UI-01 | {{ui_item_1}} | {{ui_desc_1}} | {{ui_metric_1}} |
<!-- 按实际UI需求追加 -->

### 5.3 产品质量需求（QA）

| ID | 需求项 | 说明 | 可量化指标 |
|----|--------|------|------------|
| QA-01 | {{qa_item_1}} | {{qa_desc_1}} | {{qa_metric_1}} |
<!-- 按实际质量需求追加 -->

---

## 6. 术语候选

| 术语 | 说明 | 来源 |
|------|------|------|
| {{term_1}} | {{term_1_desc}} | {{term_1_source}} |
<!-- 按实际术语追加 -->

---

## 7. 信息缺口

| 编号 | 缺口描述 | 严重性 | 影响模块 |
|------|----------|--------|----------|
| G-01 | {{gap_1_desc}} | {{gap_1_severity}} | {{gap_1_module}} |
<!-- 按实际信息缺口追加 -->

---

## 8. 版本信息

| 版本 | 日期 | 变更说明 | 作者 |
|------|------|----------|------|
| {{version}} | {{date}} | {{change_note}} | {{author}} |

---

> **Agent 使用说明**：
> - 读取路径：本文件
> - 生成目标：`01-requirements/project-scope/{{version}}/project-scope.md`
> - 必填字段：{{vision_statement}}、所有 IS-*/OS-* 条目、所有角色、所有 Story（含 Feature 归属）、所有 NFR
> - 可选字段：术语候选（后续从流程图产出补充）
> - 约束：
>   - Story 数量不限，按项目规模动态调整
>   - Feature 层级为可选补充层
>   - Feature 数量不设预定义约束
>   - 每个 Story 必须标注所属 Feature 和所属 Epic
> - AI 优化提示：每个 Story 为独立条目，便于按 Story 维度提取和关联
