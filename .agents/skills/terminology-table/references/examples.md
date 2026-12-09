> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# Examples

## Example 1: 业务术语去重

**Input:**
用户故事中出现了 "会员等级"、"用户级别"、"VIP层级" 三个表述

**Expected Output:**
```yaml
terms:
  - id: TERM-001
    term: "会员等级"
    definition: "根据用户消费行为或权益授予的分级标签，决定用户享有的差异化权益"
    synonyms: ["用户级别", "VIP层级"]
    category: "business"
    status: "approved"
```

## Example 2: 同义词冲突

**Input:**
需求中 "订单" 在普通购买语境和仓库拣货语境下同时出现

**Expected Output:**
需要向用户确认：
> 发现 "订单" 在两种场景下含义不同：
> 1. 客户购买订单（Sales Order）
> 2. 仓库拣货单（Pick Order）
> 请确认是否为两个独立术语？建议分别定义为 "销售订单" 和 "拣货单"
