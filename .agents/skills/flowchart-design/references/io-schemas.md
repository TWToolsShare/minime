> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# 输入/输出 Schema

## 输入

```yaml
input:
  user_stories: object[]            # 用户故事列表（来自 requirement-scope）
  epics: object[]                   # Epic 列表
  user_roles: object[]              # 用户角色列表
  business_rules: string[]          # 业务规则
  data_flow_requirements: string[]  # 数据流要求
```

## 输出

```yaml
output:
  flowcharts:
    - id: string
      title: string
      type: "activity_diagram" | "sequence_diagram" | "bpmn" | "state_machine"
      swimlanes: string[]           # 泳道（角色/系统组件）
      elements:
        - id: string
          type: "start" | "end" | "process" | "decision" | "subprocess" | "data_store" | "external_system"
          label: string
          role: string              # 所属泳道
      edges:
        - from: string
          to: string
          condition: string         # 分支条件
      data_flows:
        - name: string
          source: string
          target: string
          format: string
  process_map:                    # 业务流程总览
    - epic_id: string
      flowchart_ids: string[]
      entry_point: string
      exit_point: string
  missing_info_gaps:              # 发现的信息缺失（流入 research-survey）
    - area: string
      question: string
      suggested_role: string
```
