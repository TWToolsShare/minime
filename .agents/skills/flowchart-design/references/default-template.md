<!-- template-meta: stage=01-requirements artifact=flowchart skill=flowchart-design -->

# {{project_name}} - 业务流程图模板

> 版本：{{version}}
> 创建时间：{{create_time}}
> 基于项目范围文档：`project-scope.md v{{scope_version}}`
> 绘图工具：Mermaid

## 1. 业务流程总览

```mermaid
graph TB
    subgraph Actors["用户角色"]
        A1[{{role_1_name}}]
        A2[{{role_2_name}}]
        A3[{{role_3_name}}]
        A4[{{role_4_name}}]
    end

    subgraph CoreModules["核心模块"]
        M1[Epic-E01<br/>{{epic_1_name}}]
        M2[Epic-E02<br/>{{epic_2_name}}]
        M3[Epic-E03<br/>{{epic_3_name}}]
    end

    subgraph SupportModules["支撑模块"]
        M4[Epic-E04<br/>{{epic_4_name}}]
    end

    A1 --> M1
    A1 --> M2
    A1 --> M3
    A2 --> M1
    A2 --> M2
    A3 --> M2
    A3 --> M3
    A4 --> M4

    M4 -.->|{{support_data_desc}}| M1
    M4 -.->|{{support_data_desc}}| M2
    M4 -.->|{{support_data_desc}}| M3
```

---

## 2. {{epic_1_name}}

### 2.1 Feature-F01: {{feature_1_1_name}}概览流程

> Feature-level概览：该Feature下所有Story的业务流程聚合，关注Feature层面的流程节点和数据流转，不细化到Story操作粒度。

**泳道角色**：{{swimlane_roles}}

```mermaid
flowchart TD
    Start((开始)) --> {{feature_first_step}}
    
    {{feature_first_step}} --> {{feature_decision_node}}
    
    {{feature_decision_node}} -->|{{condition_1}}| {{feature_path_1}}
    {{feature_decision_node}} -->|{{condition_2}}| {{feature_path_2}}
    
    {{feature_path_1}} --> {{feature_path_1_next}}
    {{feature_path_2}} --> {{feature_path_2_next}}
    
    {{feature_path_1_next}} --> {{feature_final_save}}
    {{feature_path_2_next}} --> {{feature_final_save}}
    
    {{feature_final_save}} --> Success[{{feature_success_msg}}]
    Success --> End((结束))
    
    style Start fill:#90EE90
    style End fill:#FFB6C1
    style {{feature_first_step}} fill:#ADD8E6
    style {{feature_final_save}} fill:#FFE4B5
```

**对应Story**：
| Story ID | Story名称 | 关联章节 |
|---------|----------|---------|
| S01 | {{story_1_1_name}} | Section 2.2 |
| S04 | {{story_1_4_name}} | Section 2.3 |
<!-- 按该Feature下的Story数量追加 -->

### 2.2 {{story_1_1_name}}流程（{{story_1_1_id}}）

**所属 Feature**：Feature-F01: {{feature_1_1_name}}
**所属 Epic**：Epic-E01: {{epic_1_name}}
**泳道角色**：{{swimlane_roles}}

```mermaid
flowchart TD
    Start((开始)) --> {{first_step}}
    
    {{first_step}} --> {{decision_node}}
    
    {{decision_node}} -->|{{condition_1}}| {{path_1}}
    {{decision_node}} -->|{{condition_2}}| {{path_2}}
    
    {{path_1}} --> {{path_1_next}}
    {{path_2}} --> {{path_2_next}}
    
    {{path_1_next}} --> {{final_save}}
    {{path_2_next}} --> {{final_save}}
    
    {{final_save}} --> Success[{{success_msg}}]
    Success --> End((结束))
    
    style Start fill:#90EE90
    style End fill:#FFB6C1
    style {{first_step}} fill:#ADD8E6
    style {{final_save}} fill:#FFE4B5
```

> **说明**：Story流程图关注具体操作细节，供开发实现参考；Feature概览流程供业务理解全貌。

<!-- 按Story数量追加更多章节，每个Story独立一行呈现 -->

### 2.3 {{story_1_4_name}}流程（{{story_1_4_id}}）

**所属 Feature**：Feature-F01: {{feature_1_1_name}}
**所属 Epic**：Epic-E01: {{epic_1_name}}
**泳道角色**：{{swimlane_roles}}

```mermaid
flowchart TD
    Start((开始)) --> {{step_4_first}}
    
    {{step_4_first}} --> {{step_4_decision_node}}
    
    {{step_4_decision_node}} -->|{{condition_1}}| {{step_4_path_1}}
    {{step_4_decision_node}} -->|{{condition_2}}| {{step_4_path_2}}
    
    {{step_4_path_1}} --> {{step_4_final_save}}
    {{step_4_path_2}} --> {{step_4_final_save}}
    
    {{step_4_final_save}} --> Success[{{success_msg}}]
    Success --> End((结束))
    
    style Start fill:#90EE90
    style End fill:#FFB6C1
    style {{step_4_first_step}} fill:#ADD8E6
    style {{step_4_final_save}} fill:#FFE4B5
```

<!-- 按实际Story数量追加 -->

---

## 3. 数据流向图

### 3.1 数据流总览

```mermaid
graph LR
    subgraph DataSources["数据源"]
        DS1[{{data_source_1_desc}}]
        DS2[{{data_source_2_desc}}]
    end

    subgraph DataStores["数据存储"]
        DB1[{{db_1_name}}]
        DB2[{{db_2_name}}]
        DB3[{{db_3_name}}]
        DB4[{{db_4_name}}]
    end

    subgraph Processes["处理流程"]
        P1[{{process_1_desc}}]
        P2[{{process_2_desc}}]
        P3[{{process_3_desc}}]
        P4[{{process_4_desc}}]
    end

    DS1 -->|{{flow_desc_1}}| P1
    DS2 -->|{{flow_desc_2}}| P2
    
    P1 --> DB1
    P2 --> DB2
    P3 --> DB3
    P4 --> DB4
    
    DB1 -.->|{{db_flow_1}}| P1
    DB2 -.->|{{db_flow_2}}| P2
    DB4 -.->|{{db_flow_4}}| P1
    DB4 -.->|{{db_flow_4}}| P2
```

### 3.2 {{epic_1_name}}数据流

```mermaid
graph LR
    {{data_source}} -->|{{flow_type}}| {{process}}
    {{process}} --> {{data_store}}
    {{data_store}} -.->|{{read_type}}| {{process}}
```

<!-- 按Epic数量追加3.3、3.4... -->

### 3.3 Feature-F01: {{feature_1_1_name}}数据流概览

> Feature-level数据流：该Feature下所有Story的数据处理聚合，关注Feature层面的数据输入/处理/存储，不细化到Story操作粒度。

```mermaid
graph LR
    {{feature_data_source}} -->|{{feature_flow_type}}| {{feature_process}}
    {{feature_process}} --> {{feature_data_store}}
    {{feature_data_store}} -.->|{{feature_read_type}}| {{feature_process}}
```

**对应Story**：
| Story ID | Story名称 | 关联章节 |
|---------|----------|---------|
| S01 | {{story_1_1_name}} | Section 2.2 |
| S04 | {{story_1_4_name}} | Section 2.3 |
<!-- 按该Feature下的Story数量追加 -->

<!-- 按Feature数量追加3.4、3.5... -->

### 3.4 支撑模块数据流说明

> 支撑模块（E04）不直接产生核心数据流，而是作为数据源支撑其他模块。
> 
> **支撑关系**：{{support_data_desc}} -> E01/E02/E03

---

## 4. 信息缺口

> 以下信息缺口在绘制流程图/数据流图时发现，需同步到需求澄清跟踪表。

| 编号 | 缺口描述 | 影响流程（Section X.X） | 严重性 | 关联澄清条目 |
|------|----------|------------------------|--------|-------------|
| FC-01 | {{gap_desc_1}} | {{section_ref_1}} | {{severity_1}} | {{related_clarify_id}} |
<!-- 按实际信息缺口追加 -->

---

## 5. 流程图说明

### 5.1 图例

| 图形 | 含义 |
|------|------|
| 圆角矩形（绿色） | 流程开始 |
| 圆角矩形（粉色） | 流程结束 |
| 矩形（蓝色） | 用户操作/活动 |
| 矩形（黄色） | 系统处理 |
| 菱形 | 决策/判断 |
| 平行四边形 | 数据输入/输出 |

### 5.2 泳道角色说明

| 角色 | 参与模块 | 主要操作 |
|------|----------|----------|
| {{role_name}} | {{module_ref}} | {{role_action}} |
<!-- 按实际角色追加 -->

### 5.3 流程图覆盖关系

| 层级 | Epic | Feature | 流程图编号 | 对应用户故事 | 对应数据流章节 |
|------|------|---------|-----------|-------------|---------------|
| 业务流(Epic) | {{epic_ref}} | - | {{epic_chart_section}} | - | - |
| 业务流(Feature) | {{epic_ref}} | {{feature_ref}} | {{feature_chart_section}} | {{story_ref}} | - |
| 数据流(Epic) | {{epic_ref}} | - | {{epic_data_section}} | - | - |
| 数据流(Feature) | {{epic_ref}} | {{feature_ref}} | {{feature_data_section}} | {{story_ref}} | - |
<!-- 按覆盖关系追加，Feature层级需同时标注关联Story -->

---

## 6. 版本信息

| 版本 | 日期 | 变更说明 | 作者 |
|------|------|----------|------|
| {{version}} | {{date}} | {{change_note}} | {{author}} |

---

> **Agent 使用说明**：
> - 读取路径：本文件
> - 生成目标：`01-requirements/flowchart/{{version}}/flowchart.md`
> - 必填字段：
>   - Epic级业务流程图（总览+各Epic子流程）
>   - **Feature级业务流程图（概览流程+各Story明细流程）**
>   - Epic级数据流图（总览+各Epic子数据流）
>   - **Feature级数据流图（概览数据流）**
>   - 信息缺口表
> - 结构层级：Epic->Feature->Story，每一层都有对应的业务流程图和/或数据流图
> - Feature概览流程：聚合该Feature下所有Story的业务/数据流转，关注Feature层面节点，不细化到Story操作粒度
> - AI优化提示：所有流程图均为独立章节，便于按Epic/Feature维度提取
