# 交接:ApprovalRule 实体 scope 放行(影响分析规则下拉对非管理员为空)

> 日期:2026-12-10 | 状态:**已完成(代码与自动化回归通过;测试机手工复验待做)** | 优先级:产品级(阻塞影响分析面板对目标用户可用)
> 完成记录:设计 `docs/superpowers/specs/2026-12-10-approval-rule-scope-design.md`,
> 证据 `docs/testing/approval-rule-scope.tdd.md`;RED `811ea06`,GREEN `32882f5`;
> 同批补修员工本部门下拉(`e093446`/`07644c3`)。
> 采用方案 A,并修正交接定位:`scopePatterns()` 与 `entityInScope()` 两处都已放行。
> 来源:2026-12-10 影响分析面板升级(`365622e`)终审由独立审查者挖出;该轮按计划验收标准(「优雅降级」)接受,留作本跟进项。

## 背景

影响分析面板(`packages/web/src/components/ontology/ImpactPanel.vue`,2026-12-10 升级,
spec: `docs/superpowers/specs/2026-12-10-impact-panel-affordance-design.md`)的规则下拉
数据源是 `GET /ontology/entities?type=ApprovalRule`。该端点走 `toScope(req)` +
`OntologyQueryService.entityInScope` 过滤。

## 问题(根因已定位)

`packages/ontology/src/query/query-service.ts` 的 `entityInScope`
(约 795-852 行,三个 scope 分支 self/departments/department)的放行模式只有:

- 实体是本人(Person)
- 实体是本(些)部门(Department)
- 实体是本人(本(些)部门人员)提交的单据(`submittedBy`)
- 上述单据的子实体(`childScopePatterns`:明细/发票/审批记录等)

**没有任何 ApprovalRule 放行模式**。结果:

| 角色 | scope | 规则下拉 | 部门下拉 |
|---|---|---|---|
| admin / finance / auditor | `all` | 正常(全部规则) | 正常 |
| dept_approver | `departments` | **恒为空** | 仅本部门 |
| employee | `self` | **恒为空** | 仅本部门 |

即:面板 spec 的目标用户(业务/管理人员做 what-if 模拟)打开面板,规则下拉只有占位项;
规则模拟实际上只有 admin/finance/auditor 能用。面板不崩溃、其余过滤(类别/部门/金额区间)
照常可用,但「模拟规则阈值变化」这一核心场景对普通用户不可达。

同类影响面(同一根因):任何经 `/ontology/entities` 或 `/ontology/entities/:uri`
读取 ApprovalRule 实体的路径,对非管理员同样为空。

## 候选方案(二选一,实施时定)

**方案 A:`entityInScope` 把 ApprovalRule 视为只读引用实体放行**(推荐,前端零改动)
- 在三个 scope 分支各加一条 UNION 模式:`{ ${subject} a <${sse('ApprovalRule')}> }`
- 代价:**所有**已登录用户都能看到规则(名称、金额阈值、审批链角色)。需确认这是可接受的:
  规则属于审批政策而非个人数据;影响分析面板的设计意图就要求业务用户能看到规则。
- 注意同步检查 `entity()` / `network()` 路径(都过 `entityInScope`,自动受益,无需单独改)。

**方案 B:新增专用摘要端点(如 `GET /ontology/rules`)**
- 返回规则摘要(id/name/min/max/approval 步数),显式授权规则读取,不放开通用实体查询
- 前端小改:`ImpactPanel.loadRules()` 从 `ontologyApi.entities({type:'ApprovalRule'})`
  换成新端点(mock 与 3 个相关测试同步调整)
- 适用场景:若产品决策是「规则可见性要单独管控」或「不想让通用实体查询路径暴露规则详情」

## 验收标准

- [ ] 员工账号(测试机 17604502504,王泽昊)登录,本体工作台 → 影响分析,规则下拉可见全部生效规则;选规则 + 金额平移 → 分析,结果顶部出现「模拟结果:…」摘要,且受影响单据仅限其可见范围(`/impact` 的 `isInScope` 语义**不得改变**)
- [ ] 部门审批人账号:规则下拉可见;部门下拉仍仅本部门
- [ ] admin/finance/auditor 行为不变(回归)
- [ ] 新增/调整测试:`query-service` scope 单测(非 all scope 下 ApprovalRule 可见/不可见,按所选方案)、`/ontology/entities?type=ApprovalRule` 路由级测试、ImpactPanel 前端测试(方案 B 时)
- [ ] 全仓回归:`pnpm test` 全绿

## 约束与注意

- **不要动 `/impact` 的 scope 语义**(`impact.ts:157` 的 per-report `isInScope` 是越权防线,终审已确认无泄露)。
- 方案 A 改动点在 `packages/ontology`(经 dist 被 `@sse/api` 消费):改完必须 `pnpm --filter @sse/ontology build` 再跑 api 测试。
- 面板依赖 `ONTOLOGY_V2=on|shadow`;测试机未启用时端点 503,验证前先确认。
- 停用规则(`isActive=false`)在 `loadRules`(impact.ts)里不过滤,但前端下拉已过滤;方案选型时注意两者一致性。
- 相关未决小事(上轮终审 deferred,可顺手):
  1. `ImpactPanel.runImpact` 开头缺 `if (loading.value) return`(Enter 键可重复提交,只读端点无数据风险);
  2. `displayReason` 遍历全部类别做子串替换,应只替换当前选中的 `categoryId.value`(UUID id 下目前安全,自增 id 会破坏 `类别 1`/`类别 10`);
  3. 金额下限/上限输入缺 `min="0"`(校验面板的金额输入有,风格对齐)。

## 相关文件

| 文件 | 作用 |
|---|---|
| `packages/ontology/src/query/query-service.ts` (`entityInScope`) | 方案 A 改动点 |
| `packages/ontology/src/reasoning/impact.ts` (`loadRules`/`findRule`/`isInScope` 调用) | 后端契约参照,勿改语义 |
| `packages/api/src/routes/ontology-v2.ts` (`/entities` 412-441、`/impact` 533-548) | 路由层 |
| `packages/web/src/components/ontology/ImpactPanel.vue` + `__tests__/ImpactPanel.test.ts` | 前端(方案 B 时小改) |
| `docs/superpowers/specs/2026-12-10-impact-panel-affordance-design.md` | 面板设计(方案背景) |

## 验证环境

测试机 `192.168.3.107`(ssh 用户 `szl`,仓库 `~/projects/sse`,PostgreSQL :5433 库 sse);
部署流程 `git pull --ff-only && pnpm install --frozen-lockfile && pnpm build && DB_PORT=5433 pnpm migrate` + 重启 API。
