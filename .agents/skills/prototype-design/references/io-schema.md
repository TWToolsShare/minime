> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# 输入/输出 Schema

## 输入

```yaml
input:
  spec_document: object           # 需求规格说明书（来自 spec-document）
  user_stories: object[]          # 用户故事列表
  flowcharts: object[]            # 流程图列表
  user_roles: object[]            # 用户角色列表
  existing_prototypes: object[]   # 已有原型（如有）
  design_constraints: string[]    # 设计约束
```

## 输出

```yaml
output:
  prototype:
    metadata:
      title: string
      version: string
      author: string
      created_date: string
    design_direction:             # 设计方向选择（来自用户确认）
      style: string               # "dashboard" | "list_heavy" | "content_focused" | "form_dense"
      tone: string                # "professional" | "friendly" | "minimal" | "data_driven"
    information_architecture:
      site_map:
        - page_id: string
          title: string
          parent_page_id: string
          children: string[]
          page_type: string       # "dashboard" | "list" | "detail" | "form" | "dialog"
      navigation_structure:
        - level: string
          items: string[]
    page_prototypes:
      - page_id: string
        page_title: string
        layout_type: string       # "list_detail" | "form_centered" | "card_grid" | "sidebar_main"
        wireframes:
          - region_id: string
            region_name: string   # "header" | "navigation" | "sidebar" | "content" | "footer"
            elements:
              - element_id: string
                element_type: string # "text" | "button" | "table" | "form" | "chart" | "image" | "divider"
                label: string
                placeholder: string
                min_content: string
                w_component: string   # WButton / WTable / WInput 等原子组件
            layout_grid:          # 网格布局
              row: number
              col: number
              row_span: number
              col_span: number
        mock_content: string      # 模拟文本内容
        notes: string             # 设计说明
    component_mapping:            # 原型元素 → 组件映射
      - prototype_element: string
        w_component: string       # W-prefix 原子组件
        reuse_count: number
    prototype_statistics:
      total_pages: number
      unique_components: number
      estimated_page_types: number
```
