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

| 阶段 | 状态 |
|---|---|
| Stage B（B1–B4） | ✅ 代码完成，分支待合并/部署；B3 真实基线待跑 |
| Stage C（Phase 2） | ⏳ 下一步 |

**Stage B 遗留/待办：**
- **B3 硬 gate 未判定**：需运营补 100+ 脱敏发票 + 200 条口语文本，跑 `pnpm --filter @sse/ai eval` 并把报告填进 `docs/testing/stage-b3-eval-baseline.tdd.md`；未达标不进入 Stage D1。
- 发票采集目前只预填草稿，**不自动附加发票文件**到已保存报销单；沿用现有表单上传路径（Stage C1 自动核对时再接）。
- `ai_feedback` 写入接口已具备，但前端确认单当前只应用编辑，未自动提交反馈；Stage C 的 `category_correct` 埋点再接。
- Web 端 `CaptureResult` 为本地类型镜像（web 包未依赖 `@sse/shared`）；字段与 shared 对齐，后续可统一。
- 列表排序目前支持 `createdAt` / `amount`；按明细日期排序留到后续。
- 既有跟进：`prom-client` 迁移、Stage D6 全量 console→logger、AI per-user 限流（capture 已挂 20/h，assistant 待 D1）。
