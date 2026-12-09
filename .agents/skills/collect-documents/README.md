# collect-documents

PM member 的文档收集 Skill。负责收集用户提供的原始项目文档，统一存储并建立索引；编写分派单时在 context_files 清单中列明文档路径，供 captain 分派时传递。

## 解决的问题

下游 member（requirements、demand-design 等）不应各自向用户索取文档。PM member 作为唯一入口，收集所有原始文档后以分派单 context_files 清单统一传递给下游。

## 存储位置

```
docs/00-project-management/original-docs/
├── README.md   ← 自动维护的文档索引
└── *.md        ← 用户提供的原始文档
```
