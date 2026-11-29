# SSE 开发过程记录（2026-11-29 · P1-12）

> 对应 `docs/2026-11-12-sse-multi-role-analysis.md` P1 第 12 项：
> “增加只读审计员角色与审计查询页面。”
>
> 设计：`docs/superpowers/specs/2026-11-29-p1-12-auditor-role-design.md`
> TDD 证据：`docs/testing/auditor-role.tdd.md`

---

## 一、落地内容

| 层 | 变更 |
|---|---|
| shared | `UserRole.AUDITOR = 'auditor'` |
| auth | `ROLE_PERMISSIONS` 审计员全 `false`；`canViewReport=true`、`canWriteReport=false`、`resolveDataScope='all'` |
| api middleware | 新增 `requireWritable()`：审计员非 `GET/HEAD/OPTIONS` 一律 `403 READ_ONLY` |
| api | 新增 `routes/audit.ts`（`GET /audit/events`，admin+auditor）；`admin.ts` 复用 `queryAuditEvents` 保留 `GET /admin/audit-events`（仅 admin） |
| api | `expenses`/`approvals` 挂 `requireWritable`；列表全量；`viewerActions` 对审计员全 false；回单/发票/重复票沿用 finance/admin 脱敏口径 |
| api | `ontology` 仅对无角色校验的 `POST /submit-from-text` 挂 `requireWritable`；`ontology-v2` 写接口已限 admin |
| api | `auth.buildCapabilities`：审计员 `canSubmit=false`、新增 `canViewAudit` |
| api | `admin`：`/users/validate` 增加 auditor 计数；用户创建/更新新增 `assertKnownRole` 服务端校验 |
| api | `identity-role-policy`：auditor 入 KNOWN/PRIVILEGED；默认白名单仅 employee，外部不可 provision，既有审计员不被降级 |
| ontology | `graph-scope` 将审计员纳入全量读 |
| web | `permissions`：`AUDITOR_ROLES`、`READ_ALL_ROLES`、`/audit` 导航与“审计员”标签 |
| web | 路由：`/audit` 仅 admin+auditor；`/dashboard`、报销表单用 `ALL_ROLES`（不含审计员）；报销列表/详情、统计、本体用 `READ_ALL_ROLES` |
| web | `Login` 审计员登录跳 `/audit`；新增 `AuditLog.vue`（筛选/分页/详情）；`AdminUsers` 角色下拉含“审计员” |

## 二、权限与脱敏口径

- 审计员：全量只读（报销列表/详情、统计、本体、审计日志）；无提交/审批/付款/编辑/删除/导出/管理。
- 报销详情：付款回单、付款审计日志、发票重复票对审计员隐藏。
- 核对历史：审计员仅发票类，回单类 403，重复票脱敏。
- `statistics/export` 保持 finance/admin。

## 三、验证

```text
pnpm -r test    -> 952 passed（web 122 / core 75 / auth 36 / db 91 / ai 109 /
                              notifications 34 / ontology 182 / api 243 / mcp 60）
pnpm -r build   -> 11/11 个包完成
```

审查（typescript-reviewer / security-reviewer）结论：写路径均被 `requireWritable` 或既有角色校验覆盖；
敏感明细脱敏正确；审计接口守卫、分页上限、日期校验正确；角色分配服务端校验到位。唯一提及项
“审计接口限流”属 P2-16 通用 REST 限流，本项不处理。

## 四、部署与复测

无数据库迁移。仅需重新构建并重启 API / Web：

```bash
pnpm install --frozen-lockfile
pnpm -r build
# 重启 API + Web 静态站点
```

复测要点：

1. 管理员在用户管理把某账号角色改为“审计员”。
2. 该账号登录后进入 `/audit`；侧栏仅见报销列表、统计分析、本体可视化、审计日志。
3. 打开任意报销单可查看，但无编辑/审批/付款按钮；直接访问 `/dashboard`、`/admin/**`、`/expenses/new` 进入无权限页。
4. 调 `POST /expenses`、审批、导出等写接口返回 `403 READ_ONLY` / `权限不足`。
5. 审计日志按来源/动作/结果/时间筛选与分页正常；详情可展开。
6. 报销详情中回单、发票重复票对审计员不可见。

## 五、P1 清单进度

| 优先级 | 项 | 状态 |
|---|---|---|
| P1-5 | 报销单内容快照 | ✅ |
| P1-6 | 发票核对历史版本 | ✅ |
| P1-7 | 导出补齐 + XLSX + 备份恢复 | ✅（已合并 master，见 P1-7 集成段） |
| P1-8 | 统计口径一致性 | ✅ |
| P1-9 | 真实部门 CRUD | ✅ |
| P1-10 | MCP Key 管理界面 + 哈希存储 | ✅（本会话 P1-10 段） |
| P1-11 | 导航按角色过滤 | ✅ |
| P1-12 | 只读审计员角色 + 审计查询页面 | ✅ |

**剩余：** 无（P1 全部完成）。

---

# P1-10：MCP 密钥哈希与管理

> 设计：`docs/superpowers/specs/2026-11-29-p1-10-mcp-key-management-design.md`
> TDD 证据：`docs/testing/mcp-key-management.tdd.md`

## 一、落地内容

| 层 | 变更 |
|---|---|
| auth | 新增 `hashMcpApiKey()`（SHA-256 hex），`generateMcpApiKey()` 不变 |
| db | 迁移 `029_mcp_api_key_hashing.sql`：pgcrypto、`key_hash/name/last_used_at/revoked_at`、回填、唯一索引、**删除明文 `key` 列** |
| api/auth | `/auth/api-key-login` 改为哈希查询，成功后 best-effort 更新 `last_used_at` |
| mcp | `refreshApiKeys` 读取 `key_hash`，`dbKeys` 以哈希为键；`validateApiKey` 哈希校验；命中 DB 时 60s 节流更新 last_used |
| api/admin | 新增 `GET/POST /admin/mcp-keys`、`POST /:id/revoke`、`POST /:id/rotate`（事务）、`PATCH /:id`；创建/轮换一次性返回明文 |
| web | 新增 `/admin/mcp-keys` 页面与导航：列表、创建、吊销、轮换、一次性明文展示 |

## 二、行为与安全

- 库中仅存 SHA-256 哈希；列表/日志不含 key/hash；明文只在创建/轮换响应出现一次。
- key 只证明身份，角色/部门始终取用户行；绑定用户须存在且启用。
- 轮换在 `withTransaction` 内吊销旧 key 并签发新 key。
- 所有管理写操作经 `auditMutations` 写入 `audit_events`（分类 `mcp_key`）。
- MCP 进程吊销生效受 `MCP_KEY_REFRESH_MS`（默认 60s）缓存影响；REST 登录即时生效。

## 三、验证

```text
pnpm -r test    -> 969 passed（web 125 / core 75 / db 94 / auth 38 / ai 109 /
                              notifications 34 / ontology 182 / mcp 60 / api 252）
pnpm -r build   -> 11/11 个包完成
```

审查：哈希/迁移/参数化/事务均正确；JWT 兜底、限流、CSRF、安全响应头为既有全局 P2 项，不在本项范围。

## 四、部署与复测（**必须先迁移**）

```bash
ssh szl@192.168.3.107
cd ~/projects/sse
git fetch origin && git pull --ff-only
pnpm install --frozen-lockfile
pnpm -r build
DB_PORT=5433 pnpm --filter @sse/db migrate     # 029：回填哈希并删除明文 key 列

# 验证列结构
docker compose exec -T postgres psql -U sse -d sse -c "\d mcp_api_keys"
# 确认无 key 列、有 key_hash 唯一索引
```

> 迁移后旧代码（仍读明文 `key`）不可继续运行，需与 API/MCP 同步重启。
> 存量客户端持有的明文 key 不受影响（登录/校验时哈希匹配）。

复测要点：

1. 管理端「MCP 密钥」创建 → 弹出一次性明文；列表不显示 key/hash。
2. 用该 key 调 `POST /auth/api-key-login` 成功；`last_used_at` 更新。
3. 吊销后 REST 登录立即 401/403；MCP 直连在 60s 内失效。
4. 轮换后旧 key 失效、新 key 可用。
5. 过期时间设置为过去 → 状态“已过期”，登录拒绝。

---

# P1-7 集成：导出 + 备份恢复并入 master

> 分支 `feat/p1-7-export-backup-restore` 已合并 master（merge commit + 适配修复）。
> 自包含新包 `@sse/backup`、导出服务与页面按分支原样并入；本项**无新增数据库迁移**。

## 一、冲突与修复

| 位置 | 处理 |
|---|---|
| `api/src/index.ts` | 同时挂载 `/admin/backups` 与 `/audit` |
| `api/src/routes/statistics.ts` | 保留 P1-7 导出实现（CSV/JSON/XLSX + 审计），移除旧查询分支 |
| `web/layouts/DefaultLayout.vue` | 采用 master 的 `permissions.ts` 导航 |
| `services/report-export.ts` | 改用 `buildStatisticsPredicate(filter)` + `JOIN departments`，适配 P1-9（`users.department` 已删除） |
| `web/permissions.ts` / 测试 | 新增「备份与恢复」`/admin/backups`（`ADMIN_ROLES`） |
| `web/router` | `/admin/backups` 改用 `allowedRoles: ADMIN_ROLES` |

## 二、行为

- `/statistics/export?format=csv|json|xlsx`：导出当前筛选范围内全部状态，含明细/发票/审批链/付款；仅 finance/admin（审计员 403）。
- `/admin/backups`（admin-only）：创建/列表/下载/校验/上传/恢复/演练清理；`BACKUP_RESTORE_ENABLED=true` 才允许恢复/清理。
- 备份/恢复使用表结构自省，兼容 025–029 迁移后的列（含哈希化 `mcp_api_keys`）。

## 三、验证

```text
pnpm -r test    -> 1009 passed（web 130 / api 262 / ontology 182 / ai 109 / db 95 /
                              core 75 / mcp 60 / auth 38 / notifications 34 / backup 24）
pnpm -r build   -> 12/12（含新包 @sse/backup）
```

## 四、部署

```bash
git pull --ff-only
pnpm install --frozen-lockfile   # 接入 @sse/backup / exceljs
pnpm -r build
# 无新迁移；重启 API / Web
# 若启用备份恢复：BACKUP_RESTORE_ENABLED=true，并配置 BACKUP_DIR / MinIO 备份桶
```

