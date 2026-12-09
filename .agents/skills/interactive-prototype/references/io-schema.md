> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# 输入/输出 Schema

## 输入

```yaml
input:
  high_fidelity: object         # 高保真设计（来自 high-fidelity）
  prototype: object             # 低保真原型（来自 prototype-design）
  user_stories: object[]        # 用户故事列表
  flowcharts: object[]          # 流程图列表
  interaction_rules: string[]   # 交互规则
  device_specs: object          # 设备规格（响应式要求）
```

## 输出

```yaml
output:
  interactive_prototype:
    metadata:
      title: string
      version: string
      author: string
      created_date: string
    interaction_specs:
      - element_id: string
        interaction_type: "click" | "hover" | "focus" | "drag" | "scroll" | "swipe" | "gesture"
        trigger_condition: string
        transition:
          type: string            # "fade" | "slide" | "scale" | "none"
          duration: string        # "150ms" | "200ms" | "300ms"
          easing: string          # "ease-in-out" | "linear"
        action:
          type: string            # "navigate" | "dialog_open" | "form_submit" | "filter" | "expand" | "toggle"
          target_page: string     # 目标页面 ID
          target_element: string  # 目标元素 ID
          payload: object         # 传递参数
        feedback:
          timing: string          # "immediate" (<100ms) | "delayed" (>100ms)
          visual: string          # "loading" | "toast" | "badge" | "highlight"
          confirmation: boolean
        prevention:               # 防错设计
          double_click_guard: boolean
          confirmation_dialog: boolean
          undo_support: boolean
    transition_map:
      - from_page: string
        from_element: string
        to_page: string
        to_element: string
        trigger: string
        transition_type: string
    state_designs:
      - state_id: string
        page_id: string
        state_name: string        # "empty" | "loading" | "error" | "normal" | "hover" | "unauthorized"
        elements_override: object
    accessibility:
      keyboard_navigation: boolean        # Tab 键可导航所有交互元素
      aria_labels: boolean                # 所有交互元素有 aria-label
      color_contrast: "AA" | "AAA"        # WCAG 标准
      focus_management: string            # 焦点管理策略
      screen_reader_support: boolean
    prototype_statistics:
      total_interactions: number
      total_transitions: number
      covered_pages: number
      interaction_coverage: number%
```
