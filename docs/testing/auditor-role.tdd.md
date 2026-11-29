# P1-12 只读审计员 — TDD 证据

> 设计：`docs/superpowers/specs/2026-11-29-p1-12-auditor-role-design.md`

## 1. 验收场景

1. 审计员读取任意报销单成功，但 `canWriteReport=false`，`viewerActions` 全为 false。
2. 审计员对 `POST/PUT/DELETE` 报销/审批/本体写接口返回 `403 READ_ONLY`。
3. 审计员 `GET /statistics` 返回 `scope=all`；`GET /statistics/export` 返回 403。
4. 审计员 `GET /audit/events` 返回 200；employee 403；匿名 401；非法时间 400。
5. 管理员 `GET /admin/audit-events` 仍为 200；employee 403。
6. SCIM/MDM 无法 provision `auditor`（`ROLE_NOT_ALLOWED`）；既有审计员不被降级。
7. 前端：`navItemsForRole('auditor') = ['/expenses','/statistics','/ontology','/audit']`；
   `/dashboard` 与 `/admin/**` 对审计员 forbidden，`/audit` 允许。
8. 审计员可分配：管理端角色下拉含“审计员”；服务端 `assertKnownRole` 拒绝未知角色。
9. 报销详情对审计员脱敏发票重复票、回单与付款审计。

## 2. 覆盖用例

| 包 | 文件 | 用例 |
|---|---|---|
| shared | 编译 | `UserRole.AUDITOR` 纳入枚举与 `Record<UserRole,...>` |
| auth | `src/__tests__/rbac.test.ts` | 审计员读全部、不可写；scope=all；无写权限 |
| api | `src/__tests__/audit-route.test.ts` | `/audit/events` admin/auditor 200，employee 403，匿名 401，非法时间 400；`/admin/audit-events` 仍仅 admin |
| api | `src/__tests__/statistics.test.ts` | 审计员 scope=all；导出 403；未知角色 `ghost` 403 |
| api | `src/services/__tests__/identity-role-policy.test.ts` | 不 provision auditor；不降级既有 auditor |
| api | `src/__tests__/expenses-detail-redaction.test.ts`（既有） | 非财务/管理员脱敏 |
| mcp | `src/__tests__/get-statistics.test.ts` | 审计员 scope=all；未知角色 FORBIDDEN |
| web | `src/__tests__/permissions.test.ts` | 审计员导航/守卫矩阵、标签 |
| web | `src/pages/__tests__/AuditLog.test.ts` | 加载、筛选、空态 |
| web | `src/router/__tests__/routes.test.ts` | 导航目标存在且路由允许对应角色 |

## 3. 验证结果

```text
pnpm -r test
  web           122 passed
  core           75 passed
  auth           36 passed
  db             91 passed
  ai            109 passed
  notifications  34 passed
  ontology      182 passed
  api           243 passed
  mcp            60 passed
  合计          952 passed

pnpm -r build   11/11 个包完成
```

## 4. 已知缺口

- 审计日志接口无专用限流（通用 REST 限流为 P2-16）。
- 审计员不可导出，符合“只读但不批量导出”的合规取向。
- 审计员通过 API Key/MCP 时获得全量读范围；写操作仍受 REST `requireWritable` 约束。
