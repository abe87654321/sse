# TDD Evidence Report: ApprovalRule Scope 放行

## 1. Source

- 交接:`docs/2026-12-10-approval-rule-scope-handover.md`
- 设计:`docs/superpowers/specs/2026-12-10-approval-rule-scope-design.md`
- RED checkpoint:`811ea06 test: reproduce approval-rule scope gap for non-admin users`
- GREEN checkpoint:`32882f5 fix: expose approval rules to non-admin data scopes`
- 同批跟进 RED:`e093446 test: reproduce empty employee department dropdown in self scope`
- 同批跟进 GREEN:`07644c3 fix: list employee own department under self scope`

## 2. User journeys

1. 作为员工,打开影响分析面板时,规则下拉能看到全部审批规则,部门下拉能看到本部门,选规则并做金额平移后能出「模拟结果」摘要,且受影响单据仍只限自己可见范围。
2. 作为部门审批人,能看到规则下拉,部门下拉仍只显示自己负责的部门。
3. 作为 admin/finance/auditor,原有行为不变:规则与部门下拉照常,受影响单据不受新放行影响。
4. 作为系统,`deny` scope 仍然一切不可见;任何非管理员都不能通过规则节点看到跨部门报销单。

## 3. Task report

### Task 1: Ontology scope 放行

- Summary:`scopePatterns()` 与 `entityInScope()` 共用 `referenceScopePatterns()`,在 `self` / `department` / `departments` 三个分支把 `ApprovalRule` 当只读引用实体;`all` 与 `deny` 不动。
- RED:`pnpm --filter @sse/ontology exec jest src/__tests__/query-service.test.ts --runInBand`
  - Output:`Tests: 1 failed, 26 passed`;失败为
    `lets non-all scopes read approval rules as reference data`,规则列表实际为 `[]`。
- GREEN:同命令
  - Output:`Test Suites: 1 passed`, `Tests: 27 passed`。
- Guarantee:self/department/departments 都能列出和点读 `ApprovalRule`;`deny` 列表为空且点读为 null;规则可见后同一 self scope 的报销单列表仍只有 `r1/r3`,`r2` 点读仍为 null。

### Task 2: API 路由可见性

- Summary:员工 token 访问 `GET /ontology/entities?type=ApprovalRule` 返回规则;规则点读可用;跨部门报销单点读仍 404。测试用独立 graph 夹具,避免共享图里的规则把 `/validate` 从 `db-fallback` 切到 `graph`。
- RED:`pnpm --filter @sse/api exec jest src/__tests__/ontology-v2-routes.test.ts --runInBand`
  - Output:`Tests: 2 failed, 29 passed`;失败为规则列表 `[]`、规则点读 404。
- GREEN:先 `pnpm --filter @sse/ontology build`,再同命令
  - Output:`Test Suites: 1 passed`, `Tests: 31 passed`。
- Guarantee:employee 能读取规则摘要与详情;`/ontology/entities/:report` 的 scope 语义未改变。

### Task 3: 员工本部门列表口径对齐

- Summary:`scopePatterns()` 的 self 分支补上 `{ ?entity a Department . 本人 belongsTo ?entity }`,与 `entityInScope()` 已允许的点读行为一致;`department` / `departments` 分支不动。
- RED:`pnpm --filter @sse/ontology exec jest src/__tests__/query-service.test.ts --runInBand`
  - Output:`Tests: 1 failed, 27 passed`;失败为 `lists only the employee own department in self scope`,实际为 `[]`。
- RED:`pnpm --filter @sse/api exec jest src/__tests__/ontology-v2-routes.test.ts --runInBand`
  - Output:`Tests: 1 failed, 31 passed`;employee 的 `/entities?type=Department` 实际为 `[]`。
- GREEN:构建 ontology 后重跑两文件
  - Output:ontology `28 passed`;api `32 passed`。
- Guarantee:员工部门下拉只返回本部门;`departments` 审批人仍只返回其负责部门;报销单 scope 未改变。

### Task 4: 全仓回归

- `pnpm test`:10 个有测试的包全部通过,共 1240 tests。
  - web 210、core 103、db 116、auth 42、ai 119、backup 24、notifications 35、ontology 185、api 346、mcp 60。
- `pnpm --filter @sse/ontology build`:通过(dist 更新后被 api 测试消费)。

## 4. Test specification

| # | What is guaranteed | Test file | Type | Result |
|---|---|---|---|---|
| 1 | self scope 能列出全部 ApprovalRule | `packages/ontology/src/__tests__/query-service.test.ts` | unit | PASS |
| 2 | department / departments scope 能列出全部 ApprovalRule | same | unit | PASS |
| 3 | deny scope 的规则列表为空、点读为 null | same | unit | PASS |
| 4 | self scope 能点读 ApprovalRule | same | unit | PASS |
| 5 | 规则放行不放宽报销单 scope(r1/r3 可见,r2 不可见) | same | unit | PASS |
| 6 | employee 通过 `/entities?type=ApprovalRule` 拿到规则 | `packages/api/src/__tests__/ontology-v2-routes.test.ts` | integration | PASS |
| 7 | employee 能点读规则,但跨部门报销单仍 404 | same | integration | PASS |
| 8 | self scope 只列出员工本部门 | `packages/ontology/src/__tests__/query-service.test.ts` | unit | PASS |
| 9 | departments scope 仍只列出负责部门 | same | unit | PASS |
| 10 | employee 的 `/entities?type=Department` 只返回本部门 | `packages/api/src/__tests__/ontology-v2-routes.test.ts` | integration | PASS |
| 11 | 全仓既有测试无回归 | `pnpm test` | regression | PASS |

## 5. Coverage and known gaps

- 仓库未配置 coverage 脚本(`grep coverageThreshold/collectCoverage` 无命中),故未收集覆盖率;新增分支由上述用例直接覆盖。
- 未执行测试机手工验收(`192.168.3.107`)。需要部署后确认 `ONTOLOGY_V2=on|shadow` 已启用,再用员工账号(17604502504)和部门审批人账号复验规则下拉、部门下拉与模拟摘要。
- 停用规则(`isActive=false`)仍由后端返回、前端下拉过滤,与改动前一致。

## 6. Merge evidence

- RED 测试提交(`811ea06`、`e093446`)在对应实现提交(`32882f5`、`07644c3`)之前,二者均在当前 `master` 分支上。
- 若后续 squash,请保留第 3 节的 RED/GREEN 摘要与第 4 节测试表。
