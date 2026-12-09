> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# Examples

## Example 1: 美学方向声明

**Context:**
电商管理后台高保真设计

**Expected Aesthetic Direction:**
```yaml
aesthetic_direction:
  font_family: "DM Sans (正文) + Space Grotesk (标题) + JetBrains Mono (数据)"
  design_language: "industrial"   # 工业风：硬朗线条，功能优先
  color_strategy: "单色主导"
    primary: "#1A1A2E"          # 深色为主色调
    accent: "#E94560"           # 强调色仅用于关键操作
    surface: "#F5F5F7"          # 浅灰背景
  anti_patterns:
    - "不使用渐变背景（避免 AI 紫色渐变白底套路）"
    - "不使用 8px 大圆角卡片（改用 2px 或直角 + 分隔线）"
    - "不使用 Inter / Roboto 字体"
    - "不使用三位数 8px 阴影（改用 1px 细线边框分隔）"
```

## Example 2: 设计令牌 → 组件样式

```yaml
design_tokens:
  color_palette:
    primary: "#1A1A2E"
    accent: "#E94560"
    semantic:
      success: "#2ECC71"
      warning: "#F39C12"
      error: "#E74C3C"
      info: "#3498DB"
    surface: "#F5F5F7"
    on_surface: "#2D3436"
  typography:
    font_family: "DM Sans"
    font_sizes: ["12px", "14px", "16px", "18px", "20px", "24px"]
    font_weights: ["400", "500", "600", "700"]
  spacing:
    scale: ["4px", "8px", "12px", "16px", "24px", "32px"]
  components:
    - component_name: "WButton"
      variants:
        - { name: "primary", styles: { background: "#E94560", color: "#FFFFFF", border_radius: "2px", padding: "8px 16px" } }
        - { name: "secondary", styles: { background: "transparent", color: "#1A1A2E", border: "1px solid #1A1A2E", border_radius: "2px" } }
        - { name: "disabled", styles: { background: "#B2BEC3", color: "#FFFFFF", cursor: "not-allowed" } }
```
