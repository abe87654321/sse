# P1-12 只读审计员角色与审计查询页面 — 设计

> 对应 `docs/2026-11-12-sse-multi-role-analysis.md` P1 第 12 项。
> 范围：新增 `auditor` 只读角色、审计日志查询 API 与页面、全站访问控制对齐。

## 1. 目标

- 新增 `auditor`（审计员）角色：可读取全部业务数据与审计事件，**不能执行任何写操作**。
- 提供审计日志查询页面 `/audit`，支持按来源、动作、操作人、对象、结果、时间筛选与分页。
- 审计员不接触回单、发票重复票等敏感明细（与现有财务/管理员口径一致）。

## 2. 已确认决策

| # | 决策 |
|---|---|
| D1 | 审计员数据范围 = 全量只读业务数据（报销/统计/本体）+ 审计日志；不含回单/发票敏感明细 |
| D2 | 仅管理员可在用户管理分配 `auditor`；SCIM/MDM 默认不可 provision `auditor` |
| D3 | 新增 `GET /audit/events`（admin + auditor）；保留 `GET /admin/audit-events`（仅 admin） |
| D4 | Web 新增顶层 `/audit` 路由与导航，角色组 `AUDITOR_ROLES=[auditor,admin]`；审计员登录后落到 `/audit` |
| D5 | `role` 列为自由 TEXT，无需数据库迁移 |

## 3. 访问控制矩阵

| 能力 | employee | dept_approver | finance | admin | auditor |
|---|---|---|---|---|---|
| 查看本人报销 | ✓ | ✓ | ✓ | ✓ | ✓(全部) |
| 查看全部报销 | — | 本部门 | ✓ | ✓ | ✓ |
| 统计（范围） | 本人 | 本部门 | 全量 | 全量 | 全量 |
| 统计导出 | — | — | ✓ | ✓ | — |
| 审批 / 付款 | — | 本部门 | 财务步 | ✓ | — |
| 提交/编辑/删除报销 | 本人 | 本人 | ✓ | ✓ | — |
| 本体读写 | 读(scope) | 读(scope) | 读+管理 | 读+管理 | 只读(全量) |
| 审计日志 | — | — | — | ✓ | ✓ |
| 用户/规则管理 | — | — | — | ✓ | — |

## 4. 实现要点

### 4.1 角色与权限（shared / auth）
- `UserRole.AUDITOR='auditor'`。
- `ROLE_PERMISSIONS` 审计员全部 `false`。
- `canViewReport` 审计员返回 `true`（全量只读）；`canWriteReport` 审计员返回 `false`。
- `resolveDataScope` 审计员返回 `{ kind: 'all' }`。

### 4.2 写保护（api）
- 新增 `requireWritable()` 中间件：当角色为 `auditor` 且方法不是 `GET/HEAD/OPTIONS` 时返回 `403 READ_ONLY`。
- 挂载到 `expenses`、`approvals` 路由；`ontology` 仅挂在无既有角色校验的 `POST /submit-from-text`。
- `ontology-v2` 的写接口已 `requireRole('admin')`，读接口（POST /query 等）不受影响。
- `statistics/export` 维持 `finance/admin`，审计员不可导出。

### 4.3 敏感明细
- 报销详情：发票重复票、付款回单、付款审计日志仅 finance/admin 可见；审计员走既有脱敏分支。
- 核对历史：审计员只取发票类，重复票脱敏，回单类 403。

### 4.4 审计查询
- 新增 `routes/audit.ts`：`queryAuditEvents(req)` 供 `/audit/events` 与 `/admin/audit-events` 复用。
- 守卫：`authMiddleware` + `requireRole(ADMIN, AUDITOR)`；分页上限 200，时间参数校验。

### 4.5 前端
- `permissions.ts`：`AUDITOR_ROLES`、`READ_ALL_ROLES`、`/audit` 导航、标签“审计员”。
- 路由：`/audit` 仅 `AUDITOR_ROLES`；`/dashboard`、写表单路径用 `ALL_ROLES`（不含审计员）；报销列表/详情、统计、本体用 `READ_ALL_ROLES`。
- `Login.vue`：审计员登录跳转 `/audit`。
- `AuditLog.vue`：筛选 + 分页 + 详情展开。
- `AdminUsers.vue`：角色下拉新增“审计员”。

### 4.6 身份同步
- `identity-role-policy`：`auditor` 纳入 KNOWN_ROLES 与 PRIVILEGED_ROLES；默认白名单仅 `employee`，外部同步不可创建 `auditor`，也不能把既有审计员降级。

## 5. 已知边界

- 审计日志接口暂无专用限流；通用 REST 限流属 P2-16。
- 审计员通过 API Key 走 MCP 时同样获得全量读范围；MCP 写工具受 REST 写保护约束。
- 审计员不可导出（`statistics/export` 保持 finance/admin）。
