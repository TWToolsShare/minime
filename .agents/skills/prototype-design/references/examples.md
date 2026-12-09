> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# Examples

## Example 1: 电商管理后台导航设计

**Input:**
```yaml
user_roles:
  - { id: "RL-001", name: "普通消费者" }
  - { id: "RL-002", name: "平台管理员", permissions: ["商品管理", "订单管理", "用户管理"] }
```

**Expected Design Direction Confirmation:**
```
会话内提问:
  页面主要类型：您期望管理后台的页面以什么类型为主？
  - 列表管理型 (大量的表格、筛选、批量操作)
  - 数据仪表盘型 (图表、统计卡片、数据可视化)
  - 表单密集型 (大量录入表单和流程)
  
  设计风格：整体设计风格偏好？
  - 专业严谨 (数据驱动，密集信息展示)
  - 极简高效 (减少视觉噪音，聚焦操作效率)
```

**Expected Output (简化):**
```yaml
prototype:
  design_direction:
    style: "list_heavy"
    tone: "professional"
  information_architecture:
    site_map:
      - { page_id: "PG-001", title: "仪表盘", parent: null, children: [], page_type: "dashboard" }
      - { page_id: "PG-002", title: "商品管理", parent: null, children: ["PG-003", "PG-004"], page_type: "list" }
      - { page_id: "PG-003", title: "商品列表", parent: "PG-002", children: [], page_type: "list" }
      - { page_id: "PG-004", title: "新增商品", parent: "PG-002", children: [], page_type: "form" }
  page_prototypes:
    - page_id: "PG-003"
      page_title: "商品列表"
      layout_type: "list_detail"
      wireframes:
        - region_id: "RG-001", region_name: "content"
          elements:
            - { element_id: "EL-001", element_type: "button", label: "新增商品", w_component: "WButton" }
            - { element_id: "EL-002", element_type: "table", label: "商品数据表格", w_component: "WTable" }
  component_mapping:
    - { prototype_element: "表格", w_component: "WTable", reuse_count: 3 }
    - { prototype_element: "主操作按钮", w_component: "WButton", reuse_count: 5 }
  prototype_statistics:
    total_pages: 6
    unique_components: 4
    component_reuse_rate: 60%
```
