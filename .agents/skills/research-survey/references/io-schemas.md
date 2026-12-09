> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# 输入/输出 Schema

## 输入

```yaml
input:
  information_gaps: object[]      # 信息缺口列表（来自 flowchart-design 或其他 Skill）
  existing_requirements: object   # 已有需求文档（project_scope + spec_document）
  target_interviewees: string[]   # 受访对象角色列表
  research_goals: string[]        # 调研目标
```

## 输出

```yaml
output:
  research_plan:
    metadata:
      plan_id: string
      version: string
      created_date: string
    questionnaires:
      - type: "online_survey" | "interview_guide"
        title: string
        description: string
        target_audience: string[]
        questions:
          - id: string
            type: "single_choice" | "multiple_choice" | "open_ended" | "rating_scale" | "boolean"
            question: string
            options: string[]       # 选项（选择题）
            scale_range: [min, max] # 量表范围
            required: boolean
            skip_logic: object      # 跳转逻辑
        estimated_duration: string  # 预计完成时长
    analysis_plan:
      methods: string[]           # 分析方法
      expected_outcomes: string[] # 预期产出
    delivery:
      survey_links: string[]      # 调研链接/工具
      interview_schedules: object[] # 访谈计划
      expected_completion: string # 预期完成日期
  findings:
    summary: string               # 调研结果摘要
    key_insights: string[]        # 关键洞察
    updated_requirements: object[] # 更新的需求项
    new_gaps: object[]            # 新发现的信息缺口（回流到 information_gaps）
```
