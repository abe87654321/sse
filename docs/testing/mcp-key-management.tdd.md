# P1-10 MCP 密钥管理 — TDD 证据

> 设计：`docs/superpowers/specs/2026-11-29-p1-10-mcp-key-management-design.md`

## 1. 验收场景

1. `hashMcpApiKey` 输出稳定 64 位 hex，不同 key 不同哈希，不回显输入。
2. 迁移 029：pgcrypto、新增列、SHA-256 回填、`key_hash` NOT NULL、唯一索引、删除明文 `key`。
3. 管理端创建密钥：入库参数为哈希（64 hex），响应返回一次 `mcp_[0-9a-f]{48}` 明文；列表不含 `key_hash`/明文。
4. 吊销：`is_active=false, revoked_at=NOW()`；缺失 id 返回 404。
5. 轮换：事务内吊销旧 key + 插入新 key，返回新明文。
6. PATCH：更新 name、清空 expiresAt；无可改字段 400。
7. 管理端接口仅 admin（employee 403）。
8. `/auth/api-key-login` 以哈希查询并更新 last_used（构建/集成保证）。
9. 前端：加载列表、创建后展示明文、吊销调用正确接口。

## 2. 覆盖用例

| 包 | 文件 | 用例 |
|---|---|---|
| auth | `src/__tests__/mcp-key.test.ts` | 哈希稳定性/长度/差异性 |
| db | `src/__tests__/migration-029.test.ts` | 迁移结构与回填/删列 |
| api | `src/__tests__/admin-mcp-keys.test.ts` | list/create(hash)/unknown user/admin-only/revoke/rotate(transaction)/PATCH |
| web | `src/pages/__tests__/AdminMcpKeys.test.ts` | 列表、创建展示明文、吊销 |
| web | `src/__tests__/permissions.test.ts` | admin 导航含 `/admin/mcp-keys` |

## 3. 验证结果

```text
pnpm -r test
  web           125 passed（20 files）
  core           75 passed
  db             94 passed
  auth           38 passed
  ai            109 passed
  notifications  34 passed
  ontology      182 passed
  mcp            60 passed
  api           252 passed
  合计          969 passed

pnpm -r build   11/11 个包完成
```

## 4. 审查结论

- 哈希/迁移/参数化查询与轮换事务正确；列表不泄露 key/hash；管理接口仅 admin。
- 审查提出的 JWT 秘密兜底、限流、CSRF、安全响应头为既有全局问题（P2 范围）；JWT 走 Authorization Header，CSRF 不适用。
- 已补 PATCH 端测试、rotate 事务断言、前端明文可选链加固。

## 5. 已知缺口

- 吊销在 MCP 进程内最长 `MCP_KEY_REFRESH_MS`（默认 60s）生效；REST 登录即时生效。
- 迁移依赖 `pgcrypto`；若数据库禁止安装扩展需 DBA 预装。
