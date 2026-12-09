> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# Examples

## Example 1: 删除商品交互设计

**Input:**
```yaml
element: { id: "EL-005", element_type: "button", label: "删除", page: "商品列表" }
```

**Expected Output:**
```yaml
interaction_specs:
  - element_id: "EL-005"
    interaction_type: "click"
    trigger_condition: "用户点击删除按钮"
    action:
      type: "dialog_open"
      payload: { title: "确认删除", message: "删除后不可恢复，确定要删除此商品吗？", confirm_text: "删除", cancel_text: "取消" }
    feedback:
      timing: "delayed"
      visual: "toast"
      confirmation: true
    prevention:
      double_click_guard: true
      confirmation_dialog: true
      undo_support: true    # 删除后显示 3 秒内可撤销的 toast
state_designs:
  - state_id: "ST-001"
    page_id: "PG-003"
    state_name: "empty"
    elements_override:
      table_region: { display: "hidden" }
      empty_region:
        elements:
          - { type: "image", label: "空状态插画" }
          - { type: "text", label: "暂无商品数据" }
          - { type: "button", label: "去添加商品", action: "navigate", target: "PG-004" }
```
