> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# Examples

## Example 1: 电商系统需求范围

**Input:**
```
业务需求：希望做一个B2C电商平台，支持用户浏览商品、下单购买、查看订单。
目标用户：普通消费者、平台管理员
约束：两周内先上线MVP
```

**Expected Output (片段):**
```yaml
project_scope:
  vision_statement: "打造一个简单高效的B2C电商平台，让消费者轻松完成从浏览到购买的完整流程"
  system_boundaries:
    in_scope:
      - "商品浏览和搜索"
      - "购物车管理"
      - "订单创建和支付"
      - "用户注册和登录"
      - "订单状态查询"
    out_of_scope:
      - "售后/退款流程（二期）"
      - "商家后台管理（二期）"
      - "推荐算法和个性化"
  user_roles:
    - { id: "RL-001", name: "普通消费者", description: "浏览商品、下单购买的用户", permissions: ["浏览商品", "购物车", "下单", "查看订单"] }
    - { id: "RL-002", name: "平台管理员", description: "管理平台运营的用户", permissions: ["商品管理", "订单管理", "用户管理"] }
  user_stories:
    - id: "US-001"
      title: "商品浏览"
      as: "普通消费者"
      i_want: "浏览商品列表并查看商品详情"
      so_that: "找到我想购买的商品"
      priority: "P0"
      acceptance_criteria: ["用户可看到分页商品列表", "用户可点击查看商品详细信息", "用户可按分类筛选商品"]
      INVEST_check: { independent: true, negotiable: true, valuable: true, estimable: true, small: true, testable: true }
  non_functional_requirements:
    - { category: "performance", description: "商品列表页加载时间", metric: "页面加载 ≤ 1秒", priority: "P0" }
    - { category: "security", description: "用户密码存储", metric: "使用 bcrypt 加密，传输层使用 HTTPS", priority: "P0" }
```
