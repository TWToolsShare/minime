<!-- template-meta: stage=01-requirements artifact=spec-document skill=spec-document -->

# {{project_name}} - 需求规格说明书模板

> 版本：{{version}}
> 创建时间：{{create_time}}
> 依据：IEEE 830 需求规格书规范

## 1. 引言

### 1.1 目的

{{spec_purpose}}

### 1.2 范围

{{spec_scope}}

### 1.3 定义与缩略语

详见附录A 术语表。

### 1.4 参考文献

- {{reference_1}}
<!-- 按实际参考文献追加 -->

---

## 2. 总体描述

### 2.1 产品介绍

{{product_intro_paragraph}}

- **开发背景**：{{background}}
- **产品定位**：{{positioning}}
- **目标用户**：{{target_users}}

### 2.2 遵循的标准与规范

#### 法律法规与合规要求

| 编号 | 标准名称 | 适用范围 | 约束内容 |
|------|----------|----------|----------|
| LAW-01 | {{law_name_1}} | {{law_scope_1}} | {{law_constraint_1}} |
<!-- 按实际法规追加 -->

#### 国家标准与行业规范

| 编号 | 标准名称 | 适用范围 | 约束内容 |
|------|----------|----------|----------|
| STD-01 | {{std_name_1}} | {{std_scope_1}} | {{std_constraint_1}} |
<!-- 按实际国标/行标追加 -->

#### 技术标准与协议

| 编号 | 标准名称 | 适用范围 | 约束内容 |
|------|----------|----------|----------|
| TECH-01 | {{tech_name_1}} | {{tech_scope_1}} | {{tech_constraint_1}} |
<!-- 按实际技术标准追加 -->

### 2.3 产品功能清单

| 子系统名称 | Epic(史诗) | Feature(特性) | Story(用户故事) | 功能描述 |
|-----------|-----------|--------------|----------------|----------|
| {{subsystem}} | {{epic_ref}} | {{feature_ref}} | {{story_ref}} | {{func_desc}} |
<!-- 按功能清单追加，覆盖Epic->Feature->Story三级 -->

### 2.4 用户角色

| 角色 | 职责 | 操作权限（模块级） | 数据权限 |
|------|------|-------------------|----------|
| {{role_name}} | {{role_desc}} | {{role_permissions}} | {{role_data_scope}} |
<!-- 按实际角色追加 -->

### 2.5 系统架构概述

#### 2.5.1 逻辑架构

{{logical_arch_description}}

> （分层结构：展现层 -> 业务层 -> 数据层）

#### 2.5.2 部署架构

{{deploy_arch_description}}

> 待PM/架构师确认部署拓扑方案

#### 2.5.3 模块划分与职责

| 模块编号 | 模块名称 | 核心职责 | 关联Epic |
|---------|---------|---------|---------|
| {{module_id}} | {{module_name}} | {{module_desc}} | {{epic_ref}} |
<!-- 按实际模块追加 -->

#### 2.5.4 技术栈约束

{{tech_stack_description}}

#### 2.5.5 数据架构概览

{{data_arch_description}}

> 核心实体及关系概览，完整ER图待调研后补充

#### 2.5.6 集成架构

{{integration_arch_description}}

> 与现有系统集成方式，详表待调研后补充

#### 2.5.7 架构约束与决策

{{arch_decisions_description}}

---

## 3. 功能需求

<!-- 每个功能需求按以下模板生成 -->

### 3.1 {{module_name_1}}

#### REQ-001: {{requirement_name_1}}

> 关联用户故事：{{story_ref_1}}  
> 关联业务流程：Section {{chart_section_ref_1}}
> 优先级：{{priority_1}}

**功能描述**：{{func_desc_1}}

**前置条件**：{{prerequisite_1}}

**基本流**：
1. {{step_1_1}}
2. {{step_1_2}}
<!-- 按实际步骤追加 -->

**备选流**：
- {{step_1a}}：{{step_1a_desc}}

**验收标准（GIVEN-WHEN-THEN）**：
```
GIVEN {{condition_1}}
WHEN {{action_1}}
THEN {{expected_1}}

GIVEN {{condition_2}}
WHEN {{action_2}}
AND {{additional_condition}}
THEN {{expected_2}}
```

<!-- 按实际REQ数量追加 -->

---

## 4. 非功能需求

| ID | 需求项 | 说明 | 可量化指标 | 优先级 |
|----|--------|------|------------|--------|
| NFR-01 | {{nfr_name}} | {{nfr_desc}} | {{nfr_metric}} | {{nfr_priority}} |
<!-- 按实际NFR追加（含ENV/UI/QA三类） -->

---

## 5. 数据字典

<!-- 每个数据表按以下模板生成 -->

### 5.1 {{table_name_1}}

| 字段名 | 类型 | 必填 | 说明 |
|--------|------|------|------|
| {{field_1}} | {{type_1}} | {{required_1}} | {{desc_1}} |
<!-- 按实际字段追加 -->

<!-- 按实际数据表追加 -->

---

## 6. 外部接口

### 6.1 {{interface_name_1}}

- **输入**：{{input_desc_1}}
- **输出**：{{output_desc_1}}
- **约束**：{{constraint_desc_1}}

<!-- 按实际接口追加 -->

---

## 7. 附录

### 附录A 术语表

详见 `terminology.md`

### 附录B 用户故事列表

详见 `project-scope.md`

### 附录C 业务流程图

详见 `flowchart.md`

### 附录D 需求澄清跟踪

详见 `requirement-clarification.md`

### 附录E 调研问卷

详见 `research-survey.md`

---

## 8. 版本信息

| 版本 | 日期 | 变更说明 | 作者 |
|------|------|----------|------|
| {{version}} | {{date}} | {{change_note}} | {{author}} |

---

> **Agent 使用说明**：
> - 读取路径：本文件
> - 生成目标：`01-requirements/spec-document/{{version}}/spec-document.md`
> - 必填字段：产品介绍段落、合规标准表（三层）、功能清单（Epic->Feature->Story三级关联）、所有功能需求（含GIVEN-WHEN-THEN验收标准）、所有数据字典、所有外部接口
> - 必填字段：架构概述7个模块（全部出初版，标注待调研部分）
> - 必填字段：功能需求需关联业务流程编号
> - 约束：非功能需求含ENV/UI/QA三类；所有待调研模块需标注"待PM/架构师确认"
