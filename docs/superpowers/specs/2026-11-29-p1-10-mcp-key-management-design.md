# P1-10 MCP 密钥管理 — 设计

> 对应 `docs/2026-11-12-sse-multi-role-analysis.md` P1 第 10 项：
> “MCP Key 管理界面 + 哈希存储 + 过期/吊销/最后使用时间。”

## 1. 目标

- MCP API key 只以 SHA-256 哈希落库，任何列表/日志都不暴露明文或哈希。
- 管理员可在 Web 管理密钥：创建（一次性显示明文）、吊销、轮换、设置过期、查看最近使用。
- 存量明文 key 平滑迁移：已有客户端持有的 key 继续可用。

## 2. 存储与迁移

- 迁移 `029_mcp_api_key_hashing.sql`：
  - `CREATE EXTENSION IF NOT EXISTS pgcrypto`；
  - 新增 `key_hash`、`name`、`last_used_at`、`revoked_at`；
  - `UPDATE ... encode(digest(key,'sha256'),'hex')` 回填存量；
  - `key_hash` 设 `NOT NULL`，建唯一索引；
  - 删除明文列 `key`。
- 哈希：应用侧 `hashMcpApiKey()` 使用 Node `crypto` SHA-256 hex，与 SQL `digest(...,'sha256')` 一致。
- 部署用户为容器超级用户，`CREATE EXTENSION` 可执行。

## 3. 账号与校验

- `/auth/api-key-login`：对入参 key 哈希后 `WHERE key_hash=$1`，校验 `expires_at`、`is_active`、用户 `status`；成功后 best-effort 更新 `last_used_at`。
- MCP 服务 `refreshApiKeys`：查询 `key_hash`，`dbKeys` 以哈希为键；`validateApiKey` 先查 env/manual（明文内存），再哈希查 DB；命中 DB 时按 60s 节流 best-effort 更新 `last_used_at`。
- 角色/部门始终取用户行，key 只证明身份。

## 4. 管理接口（仅 admin）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/admin/mcp-keys` | 列表：名称、绑定用户、状态、过期、最近使用、创建时间；不含 key/hash |
| POST | `/admin/mcp-keys` | 创建：`{ userId, name?, expiresAt? }`，返回明文一次 |
| POST | `/admin/mcp-keys/:id/revoke` | 吊销：`is_active=false, revoked_at=NOW()` |
| POST | `/admin/mcp-keys/:id/rotate` | 轮换：事务内吊销旧 key 并签发新 key，返回明文一次 |
| PATCH | `/admin/mcp-keys/:id` | 修改 `name`/`expiresAt`（传 `null` 清空过期） |

- 状态派生：`revoked`（!is_active 或 revoked_at）> `expired`（expires_at ≤ now）> `active`。
- 所有写操作由 `auditMutations` 记录到 `audit_events`（分类 `mcp_key`）。
- 绑定用户必须存在且 `active`。

## 5. 前端

- 新 `/admin/mcp-keys` 页面与 admin 导航「MCP 密钥」。
- 列表 + 新建弹窗 + 一次性明文展示（复制）+ 吊销/轮换确认。
- 创建/轮换成功后仅在弹窗展示明文，关闭后不持久化。

## 6. 安全边界

- 明文只在创建/轮换响应返回一次；列表与日志不含 key/hash。
- 参数化查询；PATCH 字段名来自固定集合，值全部参数化。
- 轮换使用 `withTransaction`，避免“旧已废、新未生”的悬空窗口。
- 吊销在 MCP 侧受 `MCP_KEY_REFRESH_MS`（默认 60s）缓存影响，最长 60s 内旧 key 仍可用；REST `/auth/api-key-login` 立即生效。
- 通用 REST 限流、CSRF、安全响应头属既有全局 P2 项，不在本项范围。

## 7. 已知边界

- 若部署环境禁止 `CREATE EXTENSION pgcrypto`，迁移会失败；需 DBA 预装扩展。
- HTTP 直连 MCP 的 last_used 由节流写入，最细粒度 60s。
