> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# Examples

## Example 1: 设计令牌融合

**Input (spec_document 原始章节):**
```yaml
sections:
  - section_id: "SEC-005"
    title: "设计规范"
    content: "界面设计遵循公司统一设计规范"
```

**Input (high_fidelity 产出):**
```yaml
design_tokens:
  color_palette: { primary: "#1A1A2E", accent: "#E94560" }
  typography: { font_family: "DM Sans" }
  spacing: { scale: ["4px", "8px", "12px", "16px", "24px"] }
```

**Expected Output (refined):**
```yaml
sections:
  - section_id: "SEC-005"
    title: "设计规范"
    content: "界面设计遵循以下设计令牌规范"
    additions: |
      色彩方案：
        - 主色: #1A1A2E（深色背景、标题）
        - 强调色: #E94560（关键操作按钮、重要提示）
        - 语义色: 成功 #2ECC71 / 警告 #F39C12 / 错误 #E74C3C
      字体方案：主字体 DM Sans，标题使用 Space Grotesk
      间距系统：基于 4px 栅格，标尺 [4, 8, 12, 16, 24, 32]px
    modifications: "将原 '统一设计规范' 条目替换为高保真设计令牌"
```
