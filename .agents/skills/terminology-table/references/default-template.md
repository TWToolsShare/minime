<!-- template-meta: stage=01-requirements artifact=terminology skill=terminology-table -->

# {{project_name}} - 术语表模板

> 版本：{{version}}
> 创建时间：{{create_time}}
> 基于：项目范围文档 v{{scope_version}}、业务流程图 v{{flowchart_version}}

## 1. 术语表

| ID | 术语 | 定义 | 同义词/近义词 | 分类 | 来源 |
|----|------|------|---------------|------|------|
| T-01 | {{term_1}} | {{definition_1}} | {{synonym_1}} | {{category_1}} | {{source_1}} |
<!-- 按实际术语追加，ID自增 -->

---

## 2. 术语分类统计

| 分类 | 数量 | 术语ID范围 |
|------|------|------------|
| {{category_1}} | {{category_1_count}} | T-01 ~ T-{{end_id_1}} |
<!-- 按实际分类追加 -->

**总计：{{total_terms}} 个术语，{{total_categories}} 个分类**

---

## 3. 版本信息

| 版本 | 日期 | 变更说明 | 作者 |
|------|------|----------|------|
| {{version}} | {{date}} | {{change_note}} | {{author}} |

---

> **Agent 使用说明**：
> - 读取路径：本文件
> - 生成目标：`01-requirements/terminology/{{version}}/terminology.md`
> - 必填字段：所有术语条目（ID、术语、定义、同义词、分类、来源）
> - 必填字段：分类统计表（分类、数量、ID范围）
