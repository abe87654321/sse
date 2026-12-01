# SSE 开发过程记录（2026-12-01 · Stage B）

> 对应 `docs/2026-11-30-sse-unified-roadmap.md` 的 **Stage B：Phase 1 + 1.5**。
> 计划：`docs/superpowers/plans/2026-11-30-stage-b2-ai-runs.md`、`...-b1-capture.md`、`...-b3-eval-baseline.md`、`...-b4-expense-list.md`。
> 执行方式：subagent-driven（每个任务独立实现 + spec review + code quality review）。
> 分支：`feat/stage-b-capture-eval`（基于 `master`），已合并并推送 `master`。

---

## 一、落地内容

### B2 AI 数据层（`feat(db)` / `feat(shared)`）

| 层 | 变更 |
|---|---|
| db | 迁移 `030_ai_intelligence.sql`：`ai_runs`、`ai_feedback`、`expense_category_aliases`，补 `expense_categories.parent_id`，种子别名 37 条 |
| db | `PgAiRunRepo`：`record` / `findById` / `recordFeedback` / `pruneOlderThan` |
| db | `PgCategoryAliasRepo`：`listAll` / `learnAlias`（仅 active 类别，`ON CONFLICT` 提升权重） |
| shared | `AiRun` / `AiFeedback` / `ExpenseCategoryAlias` 等类型 |
| api | `POST /ai/runs/:id/feedback`（本人校验；类别反馈学习别名） |
| api | `createAiRunRetention`：默认 30 天、6 小时清理；随 API 启动，shutdown 停止 |
| env | `AI_RUN_RETENTION_DAYS`、`AI_RUN_RETENTION_INTERVAL_MS` |

### B1 采集工作台（`feat(ai)` / `feat(api)` / `feat(web)`）

| 层 | 变更 |
|---|---|
| shared/ai | `CaptureResult` 等类型；`OcrResult` 增加发票代码/校验码/购方税号/发票类型/字段置信度/明细行 |
| ai | `parseFillOutput`（严格 schema、typed error、金额清洗、dateProvided）；`buildFillPrompt(categories)` 动态类别 + 别名 |
| ai | 发票提示词扩展；Vision 映射新字段；MinerU 提取发票代码/校验码后 6 位/购方税号/发票类型，修复“发票代码误当号码” |
| api | `category-resolver`：名称/别名 → 类别，未知返回 `null + CATEGORY_UNKNOWN`，绝不静默落硬编码 UUID |
| api | `capture-catalog`：一次查询 active 类别 + aliases，供提示词与解析 |
| api | `ai-capture`：text/image/invoice 统一编排、置信度启发式、标题建议、warning、`ai_runs` 埋点（不存原文） |
| api | `POST /ai/capture`：`AI_CAPTURE_V2` 门控、20 次/用户/小时、20MB/文件、总量 100MB、magic-byte 校验、413/503/504/422 错误映射 |
| web | `CaptureWorkbench`（说一句/贴张图/传发票）、`CaptureReviewSheet`（可编辑确认单、未知类别阻塞、Esc 关闭）、`ConfidenceChip` |
| web | `ExpenseForm` 在 `VITE_AI_CAPTURE_V2=true` 时用工作台替换旧 AI 卡片；否则旧流程完全保留 |

### B3 评测基线（`feat(eval)`）

| 层 | 变更 |
|---|---|
| eval | `packages/ai/eval`：types / scoring / report / predictors / CLI / datasets / README |
| eval | 字段准确率：金额、日期、类别 Top-1/Top-3、发票号/代码/购方税号、重复票召回、延迟 |
| eval | 硬 gate：金额/日期 ≥ 95%、类别 Top-3 ≥ 90%、发票号 ≥ 95%；不达标退出码 1 |
| docs | `docs/testing/stage-b3-eval-baseline.tdd.md` 证据模板 |
| 数据 | 仅提交合成样本与 manifest；真实发票/文本、fixtures、reports 已 gitignore |

### B4 员工列表（`feat(core)` / `feat(db)` / `feat(api)` / `feat(web)`）

| 层 | 变更 |
|---|---|
| core/db | `ExpenseQuery.sortBy/sortOrder`；`buildEmployeeExpenseFilter` + `buildExpenseOrderBy`（白名单） |
| api | `GET /expenses` 解析 sort；员工分支改用 `findManyByUser`；admin/finance/auditor/dept-approver 行为不变 |
| web | `ExpenseList` 增加日期范围、类别、金额范围、状态、关键字、排序、清除筛选；保留分页 |

---

## 二、测试与验证

```text
pnpm -r test  -> 12/12 包通过
  web 27 files / 156 tests
  core 75 / db 107 / ai 119 / auth 38 / notifications 34
  backup 24 / ontology 182 / api 315 / mcp 60
pnpm --filter @sse/ai test:eval -> 15 passed（独立 jest.eval.config）
pnpm --filter @sse/ai typecheck:eval -> ok
pnpm -r build -> 12/12 包通过
```

新增测试（节选）：
- API：`category-resolver`、`capture-catalog`、`ai-capture`、`ai-capture-route`、`ai-feedback-route`、`ai-run-retention`
- DB：`pg-ai-run-repo`、`pg-category-alias-repo`、`expense-query-sql`
- AI：`fill-output`、`fill-prompt`、`mineru-extract-fields`
- Web：`capture-review-sheet`、`capture-workbench`、`expense-list-query`

审查：每个任务均执行 spec compliance + code quality 两段审查；最终整支审查无 CRITICAL/HIGH。
已修复：buyerTaxId 同行串值、提示词别名上限、报表单元格转义、sellerName 归一化、
capture 上传 magic-byte/总量/base64 上限、评审单 Esc/状态重置、OCR provider 名校验。

---

## 三、部署与复测（**必须先迁移**）

### 3.1 测试机执行命令（复制粘贴）

```bash
# 1) 登录测试机并拉取 master
ssh szl@192.168.3.107
cd ~/projects/sse
git fetch origin && git pull --ff-only

# 2) 安装依赖并构建（Web 的 VITE_* 是构建期变量，先确认 .env 再 build）
pnpm install --frozen-lockfile
pnpm -r build

# 3) 执行迁移 030（必须先于新 API 启动）
DB_PORT=5433 pnpm --filter @sse/db migrate

# 4) 验证迁移
docker compose exec -T postgres psql -U sse -d sse -c "\d ai_runs"
docker compose exec -T postgres psql -U sse -d sse -c "SELECT count(*) FROM expense_category_aliases;"
#    期望：ai_runs 存在；alias 数量 ≥ 37

# 5) 重启 API / Web / MCP（按现网方式，三选一）
#    生产：重启 `node packages/api/dist/index.js`；重新发布 packages/web/dist
#    开发：Ctrl+C 后重新 `pnpm dev`
#    systemd/容器：重启对应的 api / web / mcp 服务

# 6) 冒烟
curl -s http://127.0.0.1:3000/health
curl -s http://127.0.0.1:3000/ai/status -H "Authorization: Bearer <ADMIN_TOKEN>"
```

PowerShell（若测试机是 Windows）：

```powershell
$env:DB_PORT='5433'; pnpm --filter @sse/db migrate
```

灰度开启采集（写入 `.env` 后**重新 build Web**并重启 API）：

```dotenv
AI_CAPTURE_V2=true
VITE_AI_CAPTURE_V2=true
COMPANY_TAX_ID=<企业税号>
```

> `AI_CAPTURE_V2` 关闭时 `POST /ai/capture` 返回 503 `AI_CAPTURE_DISABLED`；旧 `/ai/parse*` 不受影响。
> `VITE_AI_CAPTURE_V2` 只影响 Web 是否显示 `CaptureWorkbench`；未开启时保留旧 AI 卡片。

（以下为人工复测要点，命令仅供快速检查。）

```bash
git fetch origin && git pull --ff-only
pnpm install --frozen-lockfile
pnpm -r build

# 迁移 030（新增 ai_runs / ai_feedback / aliases / parent_id）
$env:DB_PORT='5433'; pnpm --filter @sse/db migrate
# 验证
docker compose exec -T postgres psql -U sse -d sse -c "\d ai_runs"
```

> 迁移 030 是**新增表/列**，与旧代码兼容；但 `parent_id` 被现有 admin 类别接口使用，建议先迁移再启动新 API。
> 迁移后旧代码仍可运行；回滚需按项目迁移策略处理（030 无 down 文件则用备份恢复）。

建议环境变量：

```dotenv
# 采集工作台：默认关闭；先给 admin/finance 灰度
AI_CAPTURE_V2=true
# Web 构建变量；与 API flag 同步开启
VITE_AI_CAPTURE_V2=true
# 可选：购方税号不一致时给 warning
COMPANY_TAX_ID=<企业税号>
# ai_runs 保留
AI_RUN_RETENTION_DAYS=30
AI_RUN_RETENTION_INTERVAL_MS=21600000
```

复测要点：
1. 默认 `AI_CAPTURE_V2=false`：`POST /ai/capture` 返回 503 `AI_CAPTURE_DISABLED`；旧 `/ai/parse*` 正常。
2. 开启后：文字“打车 85，酒店 600”返回 2 条；类别命中交通/住宿；未知类别返回 `null + CATEGORY_UNKNOWN` 且确认单阻塞“全部填入”。
3. 上传 PDF/OFD：金额、日期、销售方、发票代码/号码/购方税号进入确认单；重复票/购方税号不匹配给 warning 而非阻断。
4. 确认单取消后表单内容不变；Esc/遮罩可关闭。
5. 员工报销列表：日期/类别/金额/状态/关键字/排序均生效；分页正确；看不到他人单据。
6. 反馈接口：本人 run 可提交；他人 run 403；类别反馈后别名生效。
7. `ai_runs` 30 天清理任务启动日志 `ai_runs_pruned`；`ai_runs.result` 不含原文。

回滚：
```bash
# 代码：revert 本分支提交或切回 master
# 功能：优先关闭 AI_CAPTURE_V2 / VITE_AI_CAPTURE_V2，无需回滚数据库
```

---

## 四、进度与下一步

| 项 | 状态 |
|---|---|
| Stage B（B1–B4） | ✅ 已合并并推送 `master` |
| **P0 测试机部署/验收** | ⏳ 待执行（命令见 §3.1；需迁移到 **032**，并配置 C2/C3 flag） |
| **P1 B3 真实评测基线** | ⏸ 暂缓（暂无 100 张脱敏发票；不影响 Stage C） |
| **P2 Stage C（Phase 2）** | ✅ C1–C5 已完成并推送 `master`（见 §4.3–§4.8） |

> **本次会话（2026-12-01 · Stage C）已完成 C1–C5，全部推送 `master`：`0192db3..c44068d`。**
>
> 部署要点：
> - 迁移需应用到 **032**：`030`（AI 数据层）/ `031`（费用政策）/ `032`（审计硬化）。
> - Flags（默认关，按需开启）：`APPROVAL_BATCH` + `VITE_APPROVAL_BATCH`（批量审批）、`POLICY_PRECHECK` + `VITE_POLICY_PRECHECK`（政策预检）、`APPROVAL_RED_AMOUNT_THRESHOLD`（可选，默认 5000）；采集相关 `AI_CAPTURE_V2` + `VITE_AI_CAPTURE_V2`。
> - **`VITE_*` 放在 `packages/web/.env`**（Vite 只读这里，不读根 `.env`）；服务端变量放根 `.env`。
> - 测试基线：`pnpm -r build` 12/12；`api --runInBand` 55 suites / 343 tests；web 34 files。
>
> 下一步：P0 部署验收（含 C1–C5）→ P1 真实评测（拿到脱敏发票后再做，D1 助手前置）→ Stage D（D2–D7 可先行）。

### 4.1 P0：测试机部署与验收（保留）

- 执行 §3.1：`git pull --ff-only` → `pnpm install --frozen-lockfile` → `pnpm -r build` → 迁移 030 → 重启 API/Web/MCP → 健康/状态冒烟。
- 先保持 `AI_CAPTURE_V2=false`、`VITE_AI_CAPTURE_V2=false`，确认旧流程（`/ai/parse*`、报销列表、审批）无回归。
- 再灰度开启采集：两个 flag 改 `true`（VITE 需重新 build Web），重启 API，按 §3 的 7 条复测。
- 验收通过后：把本表 P0 改为 ✅，记录部署时间、`schema_migrations` 是否到 030、`ai_runs`/别名数量。

### 4.2 P1：B3 真实评测基线（暂缓）

- 当前**没有 100 张脱敏发票**，暂不跑真实基线；工具、样本、证据模板已就绪。
- 恢复条件：拿到脱敏数据集后执行 `pnpm --filter @sse/ai eval ...`，把报告填入 `docs/testing/stage-b3-eval-baseline.tdd.md`。
- 硬门槛不变：金额/日期 ≥ 95%、类别 Top-3 ≥ 90%、发票号 ≥ 95%。
- **在基线通过前，Stage D1 助手不启动**；P2（Stage C）不受此限制，可先做。

### 4.3 P2：Stage C（Phase 2，已完成）

> 目标：把“审一单”做顺。计划仍放 `docs/superpowers/plans/`，按 C1→C5 编写/执行。
> 每个阶段沿用：TDD → spec review → code quality review → 合并推送 → 更新进度文档。

| 顺序 | 计划文件 | 交付 | 退出标准 |
|---|---|---|---|
| C1 | `stage-c1-auto-verification-risk.md` | ✅ 已完成（见 §4.4） | 明细 ¥580/发票 ¥600 提交 409；审批端看到差异；通用确认率下降 |
| C2 | `stage-c2-approval-batch.md` | ✅ 已完成（见 §4.5） | 批量部分失败可展示；审批中位 ≤ 24h |
| C3 | `stage-c3-expense-policies.md` | ✅ 已完成（见 §4.6） | 政策版本可追溯；表空/评估失败不阻断；先 warning 后 blocking |
| C4 | `stage-c4-closure.md` | ✅ 已完成（见 §4.7） | 深链跳转正确；撤回边界正确；复制不复制敏感附件 |
| C5 | `stage-c5-audit-hardening.md` | ✅ 已完成（tombstone，见 §4.8） | 已付款/审批证据保留；不得简单 FK 翻转 |

### 4.4 C1 已完成（提交即核对 + 审批风险）

计划：`docs/superpowers/plans/2026-12-01-stage-c1-auto-verification-risk.md`。

| 层 | 变更 |
|---|---|
| shared | `ApprovalRiskLevel` / `ApprovalRiskReason` / `ApprovalRisk` |
| core | `deriveApprovalRisk(summary)`：`blocked`（重复票 / `item_amount` error）> `unverified`（OCR 未识别或核验 error）> `warning`（其他差异/整单合计）> `pass` |
| api | `AppError` 支持 `details`；`errorHandler` 回显 |
| api | 抽取 `runReportVerification(reportId,{force,actor,cause,canSeeDuplicateDetails})`；`/verify`、提交、审批复用 |
| api | 提交：有发票先核对；`blocked` → 409 `VERIFICATION_BLOCKED`（`details.checks`），否则响应带 `verificationSummary` / `verificationRisk` / `riskReasons` |
| api | 审批：复核后 `blocked` → 409；`warning` 需 ack；`unverified` **不再**要求 ack（收窄） |
| api | 详情 `verificationSummary` 附带 `risk` / `riskReasons` |
| web | `VerificationBadge` / `VerificationDiff`；表单自动核对（上传后、保存后、明细 debounce 1s），`blocked` 禁用提交并展示差异；提交 409 渲染 `details.checks` |
| web | 审批列表/详情 409 弹窗展示具体 checks；`blocked` 隐藏通用勾选 |

**决策：**
- **无迁移**。复用 `verification_runs.cause` 既有枚举：手动→`manual`、强制→`force_ocr`、提交→`manual`、审批→`system`、上传/保存→`invoice_uploaded`/`items_updated`（仅 `/verify` 请求体允许这两个值）。
- `verifyInvoices` 不改；整单合计不一致维持 `warning`（可能只是少传发票），避免误伤。

**验证（2026-12-01）：**
```text
pnpm -r build                 -> 12/12 通过
pnpm -r --workspace-concurrency=1 test -> 12/12 包通过
  web 29 files / 165 tests；core 10/83；api 49/322；db 28/107；
  ai 15/119；auth 4/38；notifications 4/34；backup 12/24；
  ontology 18/182；mcp 5/60
```
新增测试：`approval-risk`（core）、`error-middleware`、`expenses-submit-verification`、`approvals-risk`（api）、`VerificationBadge`、`ExpenseFormVerification`、扩展 `Approvals`（web）。
注：默认 `%TEMP%` 下 esbuild 偶发“remove … Access is denied”（Windows 文件锁），`vite build` 需把 `TEMP/TMP` 指向工作区内目录；CI 可加同样处理。

### 4.5 C2 已完成（审批收件箱风险 + 批量）

计划：`docs/superpowers/plans/2026-12-01-stage-c2-approval-batch.md`。

| 层 | 变更 |
|---|---|
| shared | `PendingApproval`（`waitingHours`/`risk`/`riskReasons`/`verificationStatus`）、`ApprovalBatch*` |
| core | `deriveApprovalListRisk`：`red`（核对阻断 / 金额超阈值 / 近 30 天驳回 ≥ 2）> `yellow`（warning、unverified、等待 > 48h、申请人首单）> `green` |
| api | `approval-inbox`：`GET /approvals/pending` 增补等待时长/风险/核验状态；支持 `department`、`risk`、`amountMin/Max`、`waitingMoreThan`、`sort=oldest|amount|risk`（响应仍为数组，未改契约） |
| api | 抽取 `approveReport` / `rejectReport`，单条路由与批量共用（行为不变） |
| api | `POST /approvals/batch`：`APPROVAL_BATCH` 门控（关闭→503）；逐条独立、`{results}`；审批红色项 `RISK_RED_SKIPPED`；驳回必须有原因；1–50 条去重 |
| web | `ApprovalRiskBadge`；列表筛选栏、等待时长、风险徽标与首要原因；红色项隐藏“通过”改“查看”；批量选择（全选/反选/清空）、批量通过/驳回、`X 成功，Y 失败` 及失败原因 |

**新增环境变量：**
```dotenv
# 服务端：批量审批开关（默认关闭）
APPROVAL_BATCH=true
# Web 构建期：显示批量操作 UI（与 API flag 同步）
VITE_APPROVAL_BATCH=true
# 可选：红色风险金额阈值（默认 5000）
APPROVAL_RED_AMOUNT_THRESHOLD=5000
```

**决策：**
- 无迁移；列表响应保持 `PendingApproval[]`，筛选/排序在服务端内存完成（审批集通常很小）。
- 单条审批维持 C1 行为（核验门控）；红色跳过与批量语义只在批量接口。
- “新员工首单”简化为“申请人已提交单据 ≤ 1 单”。
- 审批列表分页**未**纳入本次（避免破坏现有数组契约），留待后续。

**验证（2026-12-01，串行）：**
```text
pnpm -r build -> 12/12 通过
pnpm -r --workspace-concurrency=1 test -> 12/12 包通过
  api 51 suites / 329 tests（+approvals-pending-enrich、+approvals-batch）
  web：新增 ApprovalRiskBadge / ApprovalsBatch
```
新增测试：`approval-list-risk`（core）、`approvals-pending-enrich`、`approvals-batch`（api）、`ApprovalRiskBadge`、`ApprovalsBatch`（web）。

### 4.6 C3 已完成（费用政策预检）

计划：`docs/superpowers/plans/2026-12-01-stage-c3-expense-policies.md`。

| 层 | 变更 |
|---|---|
| db | 迁移 `031_expense_policies.sql`（scope/rule_type/severity/version/effective 窗口）；`PgExpensePolicyRepo.listActive/listAll` |
| shared | `ExpensePolicy` / `PolicyCheck` / `PolicyCheckResult` / `PolicyVersionRef` |
| core | `evaluatePolicies`：按 `rule_type` 取最具体规则（category>department>global）；支持 `single_limit`、`category_cap`(单笔)、`receipt_required`、`per_diem`(dailyLimit)、`weekend`；返回 `status/checks/policyVersions` |
| api | `services/policy-check`：加载明细/发票存在性/部门 + 生效政策；表空/异常 → `degraded` pass，绝不阻断；`POLICY_PRECHECK!=='true'` 直接 degraded |
| api | `POST /expenses/:id/policy-check`（200 即使 blocked）；提交时复用：`blocking` → 409 `POLICY_BLOCKED`（`details.checks`），`warning` 放行并在响应带 `policyStatus/policyChecks/policyVersions` |
| web | `PolicyCheckList`（通过/N 项提醒/N 项阻断 + 版本）；表单保存后/提交 409 展示并禁用提交；审批详情加载时展示政策分组 |

**新增环境变量：**
```dotenv
POLICY_PRECHECK=true            # 服务端：开启政策评估与阻断
VITE_POLICY_PRECHECK=true       # Web 构建期：显示政策预检 UI
```

**决策 / 简化：**
- severity 来自政策行；任一 `blocking` → blocked，否则任一 `warning` → warning，info 不影响状态。
- `per_diem` 用 `dailyLimit`（城市档位/晚数未实现）；`category_cap` 仅 `perItemLimit`（月度上限未实现）；`weekend` 按周六/周日。
- C3 **不**要求 warning 勾选确认（`POLICY_ACK_REQUIRED` 暂缓）；不做管理员 CRUD；不落库提交时版本（审批详情为实时评估）——均记为遗留。
- `ai_runs` 不记录政策（确定性业务数据）。

**验证（2026-12-01）：**
```text
pnpm -r build -> 12/12 通过
api 单 worker（--runInBand）-> 53 suites / 335 tests 通过
core +11（policy-evaluator）；db +5（migration-031、pg-expense-policy-repo）；web +PolicyCheckList
```
注：API 套件在并行 jest worker 下偶发“Test suite failed to run”（资源/缓存抖动，单跑均通过）；验收建议 `pnpm --filter @sse/api exec jest --runInBand`。

### 4.7 C4 已完成（通知深链 + 撤回 + 复制）

计划：`docs/superpowers/plans/2026-12-01-stage-c4-closure.md`。

| 层 | 变更 |
|---|---|
| shared | `NotificationLog.report_id`；`NotificationTriggerType.WITHDRAWN` |
| notifications | 消息构建器带 `reportId`；新增 `expenseWithdrawnMessage`；引擎 `SendOptions.reportId` |
| db | `PgNotificationRepo` 映射/写入 `report_id`（列已存在，无迁移） |
| api | `sendNotificationSafe` 透传 `reportId`；审批通过/驳回/打款通知携带单据 id |
| api | `POST /expenses/:id/withdraw`：本人 + `pending` + 审批记录全部 `pending` 才允许；删除审批记录、回到 `draft`、写审计、通知审批人（带 `reportId`）；否则 409 `WITHDRAW_NOT_ALLOWED` |
| api | `viewerActions` 增 `canWithdraw` / `canCopy` |
| web | 通知点击按类型跳转（审批类 → `/approvals/:id`，其余 → `/expenses/:id`）并置已读 |
| web | 详情页“撤回”“复制为一单”；复制经 `sessionStorage` 传给新建表单（日期=今天，发票不复制） |

**决策 / 边界：**
- 撤回仅限本人；管理员强制撤回（P2）未做。已有人审批过 → 409。
- 复制只保留 title/类别/金额/说明，日期改为今天，不复制发票/OCR。
- 通知跳转规则：`approval_reminder | escalation | withdrawn` → 审批详情，其余有 `report_id` → 报销详情。
- **无迁移**；`notification_logs.report_id` 为既有可空列。

**验证（2026-12-01）：**
```text
pnpm -r build -> 12/12 通过
web 34 files（含 Notifications、expense-copy）
core 12/103；db 30/112；notifications 4/35；ai 15/119；mcp 5/60；ontology 18/182
api（--runInBand）54 suites / 339 tests
```

### 4.8 C5 已完成（用户删除 tombstone 化 / 审计硬化）

计划：`docs/superpowers/plans/2026-12-01-stage-c5-audit-hardening.md`。

**决策：** 硬删用户采用 **tombstone**（保留已付款单据）——擦除身份、保留证据，不做物理删用户行。

| 层 | 变更 |
|---|---|
| db | 迁移 `032_payment_audit_restrict.sql`：`approval_records.approver_id`、`payment_audit_logs.operator_id`、`payment_receipts.uploaded_by`、`expense_reports.paid_by/payment_updated_by` → `ON DELETE RESTRICT`；`users.parent_id` → `ON DELETE SET NULL` |
| db | `PgUserRepo.tombstoneDelete`：只删「本人 `draft` 且无审批/无付款审计」的报销单（含明细/发票）；清理 mcp keys / identity mappings / department_approvers / ai_runs / notifications；用户行就地墓碑化（`name='已删除用户'`、`phone='deleted:<id>'`、`password_hash='!'`、`status='deleted'`），保留同一 id |
| api | `DELETE /admin/users/:id`：`type=hard` 与旧 `cascade` 均走 tombstone；`soft` 不变；移除「有业务数据禁止硬删」限制 |
| web | 管理端用户删除菜单改为「软删除 / 永久删除（擦除身份，保留已付款单据）」 |

**保留 vs 删除：**
- 保留（指向墓碑）：已付款/已审批报销单、明细、发票、`approval_records`、`payment_audit_logs`、`payment_receipts`、快照。
- 删除：无审批/无付款证据的草稿、登录凭据类（mcp key/身份映射）、审批分配、AI 运行与反馈、通知。
- 不设 `sse.allow_destructive_delete` 旁路；FK `RESTRICT` 防误删证据。

**验证（2026-12-01）：**
```text
pnpm -r build -> 12/12 通过
web 34 files；db 32/116；core 12/103；notifications 4/35；ai 15/119；mcp 5/60；ontology 18/182
api（--runInBand）55 suites / 343 tests
```
新增测试：`migration-032`、`pg-user-repo-tombstone`（db）、`admin-user-tombstone`（api）。

**Stage C（C1–C5）全部完成。** 后续可进入 Stage D（助手 D1 受 P1 真实评测基线约束；D2–D7 按路线图）。

---

## 五、Stage B 遗留/待办

- 发票采集目前只预填草稿，**不自动附加发票文件**到已保存报销单；沿用现有表单上传路径（Stage C1 自动核对时再接）。
- `ai_feedback` 写入接口已具备，但前端确认单当前只应用编辑，未自动提交反馈；Stage C 的 `category_correct` 埋点再接。
- Web 端 `CaptureResult` 为本地类型镜像（web 包未依赖 `@sse/shared`）；字段与 shared 对齐，后续可统一。
- 列表排序目前支持 `createdAt` / `amount`；按明细日期排序留到后续。
- 既有跟进：`prom-client` 迁移、Stage D6 全量 console→logger、AI per-user 限流（capture 已挂 20/h，assistant 待 D1）。
- P1 真实评测基线暂缓，原因：暂无 100 张脱敏发票；不阻塞 Stage C。
