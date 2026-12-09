> 本文件从 SKILL.md 拆出，属于渐进式加载 Level 3 资源。

# 输入/输出 Schema

## 输入

```yaml
input:
  requirement_docs: object[]      # 需求文档（project_scope + spec_document）
  user_stories: object[]          # 用户故事列表
  flowcharts: object[]            # 流程图
  glossary_candidates: object[]   # 术语候选（来自 requirement-scope）
  existing_terminology: object    # 已有术语库（如有）
```

## 输出

```yaml
output:
  terminology_table:
    metadata:
      version: string
      last_updated: string
      contributors: string[]
    terms:
      - id: string
        term: string              # 术语名称
        definition: string        # 定义
        synonyms: string[]        # 同义词
        related_terms: string[]   # 相关术语
        category: string          # 分类
          - "business"           # 业务术语
          - "technical"          # 技术术语
          - "domain"             # 领域术语
          - "system"             # 系统术语
        source: string            # 来源（用户故事/流程图/调研等）
        examples: string[]        # 使用示例
        status: "proposed" | "approved" | "deprecated"
    cross_reference:
      - source_term: string       # 来源术语
        target_term: string       # 目标术语（映射关系）
        mapping_type: string      # "synonym" | "hypernym" | "related"
    statistics:
      total_terms: number
      by_category:
        business: number
        technical: number
        domain: number
        system: number
      by_status:
        proposed: number
        approved: number
        deprecated: number
```
