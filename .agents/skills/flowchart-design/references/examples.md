> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# Examples

## Example 1: 用户下单流程

**Input:**
```yaml
epic: "用户下单"
user_stories:
  - "作为顾客，我希望浏览商品并加入购物车"
  - "作为顾客，我希望提交订单并完成支付"
roles: ["顾客", "系统", "支付网关", "库存系统"]
```

**Expected Output (简化):**
```yaml
flowchart:
  id: "FC-001"
  type: "activity_diagram"
  swimlanes: ["顾客", "系统", "支付网关", "库存系统"]
  elements:
    - { id: "start", type: "start", label: "进入商品详情页", role: "顾客" }
    - { id: "add_cart", type: "process", label: "加入购物车", role: "顾客" }
    - { id: "check_stock", type: "decision", label: "库存充足?", role: "库存系统" }
    # ... 更多元素
  edges:
    - { from: "start", to: "add_cart" }
    - { from: "add_cart", to: "check_stock" }
    - { from: "check_stock", to: "submit_order", condition: "库存充足" }
    - { from: "check_stock", to: "out_of_stock", condition: "库存不足" }
missing_info_gaps:
  - area: "超时处理", question: "支付超时后订单如何处理？自动取消还是保留？", suggested_role: "产品经理"
```
