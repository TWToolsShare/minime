> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# 输入/输出 Schema

## 输入

```yaml
input:
  prototype: object             # 低保真原型（来自 prototype-design）
  spec_document: object         # 需求规格说明书
  design_system: object         # 设计系统（品牌色、字体、间距等）
  tdesign_tokens: object        # TDesign 设计令牌
  responsive_breakpoints: string[] # 响应式断点
```

## 输出

```yaml
output:
  high_fidelity:
    metadata:
      title: string
      version: string
      author: string
      created_date: string
    aesthetic_direction:        # 美学方向声明（避免 AI 趋同）
      font_family: string
      design_language: string   # "minimal" | "editorial" | "organic" | "industrial" | "soft"
      anti_patterns: string[]   # 明确避免的 AI 视觉趋同模式
    design_tokens:
      color_palette:
        primary: string
        secondary: string
        accent: string[]
        semantic:
          success: string
          warning: string
          error: string
          info: string
        surface: string
        on_surface: string
      typography:
        font_family: string
        font_sizes: string[]    # "12px" | "14px" | "16px" | "18px" | "20px" | "24px"
        font_weights: string[]
        line_heights: string[]
      spacing:
        scale: string[]          # "4px" | "8px" | "12px" | "16px" | "24px" | "32px"
      shadows: string[]
      border_radius: string[]
      components:
        - component_name: string
          variants:
            - name: string
              styles: object
    page_high_fidelity:
      - page_id: string
        page_title: string
        viewport: string          # "desktop-1920" | "desktop-1440" | "tablet-768" | "mobile-375"
        elements:
          - element_id: string
            component_type: string
            w_component: string
            styles:
              position:
                x: number
                y: number
                width: number
                height: number
              typography: object
              color: string
              background: string
              border: string
              shadow: string
              opacity: number
              border_radius: string
            states:
              default: object
              hover: object
              active: object
              disabled: object
              error: object
            data_binding:
              source: string      # 数据来源
              format: string      # 格式化规则
              validation: object  # 校验规则
    component_library:            # 高保真组件库
      - component_name: string
        w_prefix: string
        variants: string[]
        usage_context: string
        accessibility: string
    responsive_specs:
      - breakpoint: string
        page_id: string
        layout_changes: string
        element_adaptations:
          - element_id: string
            adaptation: string
    design_handoff:
      export_assets: string[]     # 需要导出的资源
      dev_notes: string[]         # 开发注意事项
      interaction_details: object # 交互细节说明
```
