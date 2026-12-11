# ApprovalRule 实体 scope 放行 设计文档

日期:2026-12-10 · 状态:待批准
来源:`docs/2026-12-10-approval-rule-scope-handover.md`(影响分析面板终审跟进攻坚项)

## 意图与为什么

影响分析面板(`ImpactPanel.vue`)让业务/管理人员做「规则阈值变化会影响哪些报销单」的
what-if 模拟,但规则下拉的数据源 `GET /ontology/entities?type=ApprovalRule` 对非 `all`
scope 的用户恒为空。员工和部门审批人打开面板只能看到占位项,「模拟规则阈值变化」这一
核心场景对目标用户不可达。本项把"审批规则属于全员可读的审批政策"这一既有事实补齐到
实体查询路径上。

## 现状核实(修正交接中的定位)

- 规则下拉走 `GET /ontology/entities?type=ApprovalRule` → `listEntities()`(经
  `listAllEntities` 翻页),scope 过滤在 **`scopePatterns()`**
  (`packages/ontology/src/query/query-service.ts:194-240`)。
- `entityInScope()`(同文件 `:795-852`)用于点读 `/entities/:uri`、`/network` 以及
  `/impact` 内的单据 scope。
- **两个函数都没有 ApprovalRule 放行模式**,因此只改 `entityInScope` 下拉仍为空。
  本项两处都改,否则只修一半。
- `POST /ontology/validate` 对任何已登录用户已经返回命中规则的名称、金额区间和完整
  审批链(`validate.ts:62-73`),所以本项不新增一类敏感数据,只是统一可见性口径。

## 目标

- `ApprovalRule` 对 `self` / `department` / `departments` scope 可见(只读)。
- `deny` scope 保持全拒;`all` scope 行为不变(回归)。
- 影响分析面板:员工、部门审批人打开后规则下拉可见全部规则;选规则 + 金额平移能出
  「模拟结果」摘要。
- `/impact` 的受影响单据仍严格按调用者 scope 过滤,语义不得改变。

## 非目标

- 不改 `/impact` 的 per-report `isInScope` 防线(`impact.ts:157`)。
- 不放开其他类型实体的可见性。
- 不新增端点、不改前端数据源、不改迁移。
- ~~不修 `scopePatterns` self 分支缺部门放行的相邻不一致(员工部门下拉为空);该问题
  独立于本项,单独跟进,避免混入同一变更。~~ 已按用户确认在同批补修(`07644c3`),
  使 `scopePatterns` self 分支与 `entityInScope` 一致;单据 scope 语义仍不变。

## 约束

- 改动落在 `packages/ontology`;`@sse/api` 经 dist 消费,验 api 测试前必须先
  `pnpm --filter @sse/ontology build`。
- 新增 UNION 只匹配 `ApprovalRule` 类型,不会放宽单据/明细/审批记录的 scope。
- `/network` 逐节点过 `entityInScope`,规则做根节点时邻居仍逐个过滤,不泄露跨部门单据。
- 面板依赖 `ONTOLOGY_V2=on|shadow`;未启用时端点 503 行为不变。

## 方案(已选)

| 方案 | 说明 | 结论 |
|---|---|---|
| **A 把 ApprovalRule 当全员可读引用实体** | 在 `scopePatterns` 与 `entityInScope` 的 self/department(s) 分支各加一条 `{ ?entity a <ApprovalRule> }`;`deny` 不动 | **选定**:与 `/validate` 现有可见性一致,前端零改动,改动最小 |
| B 新增 `GET /ontology/rules` 摘要端点 | 显式授权、不放开通用查询;前端/mock/3 个测试要改 | 否决:只修下拉、点读路径仍不可用,且规则本已通过 `/validate` 暴露 |

## 实施要点

1. `query-service.ts` 增加单一来源的规则放行片段(如
   `const REFERENCE_SCOPE_PATTERNS = (entity) => ...` 或直接内联),供两个函数复用,
   避免再次漂移。
2. `scopePatterns()`:在 `self` / `department` / `departments` 三个分支的 UNION 中加入
   该片段。`deny` 分支保持 `FILTER(false)`。
3. `entityInScope()`:在对应三个分支的 UNION 中加入同一片段。
4. `all` 分支不动(已返回 true)。

## 测试计划

- `packages/ontology/src/__tests__/query-service.test.ts`
  - 测试数据补一条 `ApprovalRule`(含 name/min/max/isActive)。
  - `listEntities({type:'ApprovalRule', scope:self})` 返回规则;
    `scope:departments` 返回规则;`scope:deny` 返回空。
  - 回归:`self` scope 下另一部门的报销单仍不可见;`department` scope 下规则可见但
    跨部门单据不可见。
  - `getEntity(ruleUri, self)` 返回规则;`getEntity(其他部门 report, self)` 仍为 null。
- `packages/api/src/__tests__/ontology-v2-routes.test.ts`
  - 测试图数据补一条规则。
  - `GET /ontology/entities?type=ApprovalRule` 用 `employeeToken` 返回规则;
    用 admin 行为不变。
  - 可选:`GET /ontology/entities/:ruleUri` 对 employee 可用。
- 全仓回归:`pnpm test` 全绿;api 测试前先构建 ontology dist。

## 验收映射

| 交接验收项 | 覆盖方式 |
|---|---|
| 员工规则下拉可见 + 模拟出摘要 | ontology scope 单测 + 路由测试;手工环境复验 |
| 部门审批人规则可见、部门下拉仅本部门 | `departments` scope 单测;手工复验 |
| admin/finance/auditor 不变 | `all` scope 现有测试 + 路由 admin 用例 |
| `/impact` 单据 scope 语义不变 | `impact.ts` 不改;现有 impact 测试 |
| `pnpm test` 全绿 | 全仓回归 |

## 留给实施者的决定

- 放行片段用 helper 还是内联:以"两个函数引用同一常量"为准,减少未来漂移。
- 是否顺带过滤 `isActive=false`:后端不筛,保持返回全部(与现状一致);前端已过滤。
- 测试数据放在现有 `NQ` / `CROSS_DEPT_NQ` 还是新增常量:避免影响既有断言,优先新增。
- 验证环境:`192.168.3.107`(ssh `szl`,`~/projects/sse`,PostgreSQL :5433);
  `git pull --ff-only && pnpm install --frozen-lockfile && pnpm build && DB_PORT=5433 pnpm migrate`
  后重启 API,确认 `ONTOLOGY_V2=on|shadow` 已启用。
