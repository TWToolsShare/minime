> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# Examples

## Example 1: 验收标准 GIVEN-WHEN-THEN

**Raw Requirement:**
```
用户可以搜索商品
```

**Expected Output:**
```yaml
- req_id: "REQ-003"
  type: "functional"
  description: "用户可通过关键词搜索商品"
  priority: "P0"
  acceptance_criteria:
    - id: "AC-003-1"
      given: "用户已在商品列表页面"
      when: "用户输入关键词并点击搜索"
      then: "系统返回匹配的商品列表，每页最多 20 条"
    - id: "AC-003-2"
      given: "用户输入了空搜索词"
      when: "用户点击搜索"
      then: "系统返回全部商品并提示 '请输入搜索关键词' 的 toast 提示"
    - id: "AC-003-3"
      given: "搜索关键词无匹配结果"
      when: "用户点击搜索"
      then: "系统显示 '未找到相关商品' 空状态，并推荐热门商品"
  covered_by: ["US-001", "US-002"]
```

## Example 2: 非功能性需求量化

**Expected Output:**
```yaml
- req_id: "REQ-050"
  type: "non_functional"
  description: "商品列表页面性能"
  priority: "P0"
  acceptance_criteria:
    - { id: "AC-050-1", given: "并发用户 ≤ 500", when: "用户访问商品列表页", then: "页面首屏加载时间 ≤ 1 秒" }
    - { id: "AC-050-2", given: "并发用户 ≤ 500", when: "用户执行关键词搜索", then: "搜索结果返回时间 ≤ 500 毫秒" }
```
