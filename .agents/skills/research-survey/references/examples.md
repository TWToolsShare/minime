> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# Examples

## Example 1: 支付超时处理的调研设计

**Input:**
```yaml
information_gaps:
  - area: "支付超时处理", question: "支付超时后订单如何处理？自动取消还是保留？", suggested_role: "产品经理"
```

**Expected Output:**
```yaml
questionnaires:
  - type: "interview_guide"
    title: "支付流程异常处理方案调研"
    target_audience: ["产品经理", "运营经理"]
    questions:
      - { id: "Q1", type: "single_choice", question: "支付超时后您期望系统如何处理订单？", options: ["30分钟后自动取消", "保留24小时待用户重新支付", "由客服人工处理"], required: true }
      - { id: "Q2", type: "open_ended", question: "在支付超时场景中，您遇到过哪些让用户困扰的问题？", required: false }
      - { id: "Q3", type: "rating_scale", question: "您认为支付超时自动取消对用户体验的影响程度是？", scale_range: [1, 5], required: true }
findings:
  summary: "80% 的受访者选择 30分钟后自动取消方案，理由是减少用户困惑和客服工作量"
  key_insights: ["自动取消是行业主流做法", "需配套向用户发送超时提醒通知"]
```
