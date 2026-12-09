---
name: "security-review"
description: "Security review conventions for the scaffolded project: check authentication/authorization, input validation, sensitive-data handling, secrets and configuration, dependency/supply-chain risk, and log leakage. Invoke before merging security-sensitive changes (auth, permissions, file upload, SQL/dynamic query, external integration), when reviewing a PR touching those areas, or when the user mentions 安全, 权限, 越权, 鉴权, security, 漏洞, 敏感数据."
---

<!-- GENERATED FROM weave-ai-dsh-agents/skills/security-review；请勿手改，改源仓后重跑 maintain/scripts/sync-skills.mjs -->

# 安全评审技能 (Security Review)

> **定位**：面向**变更**的安全评审清单，聚焦「认证/授权/输入/敏感数据/供应链/配置」六类高风险面。
> **产出**：结论（通过 / 需修改）+ 逐条依据（文件位置）+ 修复建议；**只评审，不擅自改业务**。

---

## 触发条件

- 变更涉及：认证、授权/权限、会话与令牌、文件上传下载、SQL/动态查询、外部集成、加解密。
- 审查一个触及上述区域的 PR。
- 用户提到「安全 / 权限 / 越权 / 鉴权 / 漏洞 / 敏感数据 / security」。

## 检查维度

| 维度 | 关注点 |
|---|---|
| 认证（Authentication） | 令牌签发/校验/过期/刷新；重复登录策略；密码存储（不可逆哈希 + 盐） |
| 授权（Authorization） | **每个**受保护端点都有权限判据；防**水平越权**（用户只能访问自己的数据）与**垂直越权**（提权）；默认拒绝 |
| 输入校验 | 边界处校验（长度/类型/范围/枚举）；防注入（SQL/命令/路径/模板）；文件类型与大小限制 |
| 敏感数据 | 传输加密（HTTPS）；存储最小化；日志与错误响应**不得回显**密钥/令牌/密码/身份证等 |
| 配置与密钥 | 凭据经环境变量/secrets 注入；**不入仓库、不入镜像、不进日志**；默认口令必须改 |
| 供应链 | 依赖版本锁定；关注 SCA 告警（Dependabot / 漏洞扫描）；慎引入未维护依赖 |

## 输出格式

1. **结论**：通过 / 需修改。
2. **问题清单**（按严重度）：`[高/中/低] <维度> — <问题> @ <文件:行>` + 依据 + 修复建议。
3. **已核对无问题**的维度（简述），避免评审不可见。

## 硬红线

- 不得把「用户输入」直接拼进 SQL / 命令 / 文件路径。
- 不得在日志、异常消息、接口响应中泄露凭据或敏感字段。
- 受保护端点**不得**默认放行；权限判据缺失即视为高危。
- 不得把凭据硬编码进代码/配置并提交。

## 与其他技能的关系

- 架构分层与依赖方向：见 `architecture-review` 与 `server-*-dev`。
- 发布期凭据/镜像安全：见 `release-deploy`。
