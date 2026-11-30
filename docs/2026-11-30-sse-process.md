# SSE 开发过程记录（2026-11-30 · Stage A）

> 对应 `docs/2026-11-30-sse-unified-roadmap.md` 的 **Stage A：基础层 + Phase 0（信任修复）**。
> 本次会话完成 Stage A 全部子项（A1/A2a/A2b），已合并 `master` 并推送。
>
> 分支堆叠：`master → feat/stage-a1-platform-foundation → feat/stage-a2a-ai-capability-status → feat/stage-a2b-ai-status-ui`（均 fast-forward 合入 master）。

---

## 一、落地内容

### A1 平台基础层

| 层 | 变更 |
|---|---|
| 依赖 | `@sse/api` 新增 `pino`、`prom-client` |
| api | `middleware/rate-limit.ts`：基于 `@sse/auth` 固定窗口的可复用限流器（按 key 分桶、`RateLimit-*`/`Retry-After`、`skip`、可注入时钟、定时清理） |
| api | `services/logger.ts` + `services/request-logger.ts`：pino 结构化日志，含 requestId，脱敏 Authorization/cookie/`x-api-key`/`x-service-token`/`x-mdm-token`/`x-scim-token`、password/token/apiKey/mineruToken |
| api | `services/metrics.ts`：prom-client registry、`sse_http_requests_total`、`sse_http_request_duration_seconds`、`metricsAccessAllowed()` |
| api | `index.ts`：接入 requestLogger / metricsMiddleware / 全局 IP 限流 / `GET /metrics`（生产无 `METRICS_TOKEN` 返回 401） |
| api | `middleware/error.ts`：`console.error` → `logger.error({ err })` |
| 环境 | `.env.example` 新增 `LOG_LEVEL`、`METRICS_TOKEN`、`RATE_LIMIT_ENABLED`、`RATE_LIMIT_GLOBAL_MAX`、`RATE_LIMIT_GLOBAL_WINDOW_MS`，并注明 TRUST_PROXY 与限流的关系 |

### A2a AI 能力状态（后端）

| 层 | 变更 |
|---|---|
| api | `services/ai-status.ts`：纯函数 `buildAiStatus(config, { includeDetails, history, now })`，推导 fill/vision/ocr 的 `ready/degraded/disabled` + `reason`/`action`；不调用模型 |
| api | `routes/ai.ts`：`GET /ai/status`；员工仅得 state/reason/action，管理员额外得 endpoint/model/provider/lastError；**任何角色不返回密钥** |

### A2b AI 状态 UI（前端）+ README

| 层 | 变更 |
|---|---|
| web | `utils/ai-status.ts`：TTL 判断、feature 读取、状态汇总、reason 文案（`AiEngineReason` 联合类型） |
| web | `stores/ai.ts`：Pinia store，`/ai/status` 60s 缓存 + in-flight 去重 + 错误处理 |
| web | `components/AiStatusBadge.vue`、`AiSetupGuide.vue`：状态徽标 + 能力引导（Esc/遮罩关闭） |
| web | `ExpenseForm.vue`：去除 Beta、加入徽标、按 `features.*` 置灰入口、点击只弹引导不发请求、503 时刷新状态并弹引导、发票选择守卫 |
| web | `Admin.vue`：AI 引擎区标题旁展示状态徽标 |
| docs | README 去除未实现的 “Speak/voice” 宣称（改为 Scan/拍照、传票） |

---

## 二、测试与验证

```text
pnpm -r build          -> 12/12 包通过
pnpm --filter @sse/api test -> 40 suites / 291 passed
pnpm --filter @sse/web test -> 24 files / 147 passed
```

新增代码覆盖率：
- `ai-status.ts`（API）：Stmts 98.14% / Branch 93.02% / Funcs 100% / Lines 100%
- A1 模块：Stmts 98.38% / Branch 86.36% / Lines 98.30%
- Web 未安装 `@vitest/coverage-v8`，以显式用例覆盖 util 分支、store 路径、组件状态。

审查：
- `code-reviewer` / `security-reviewer` 对 A1、A2a、A2b 均执行；无 CRITICAL。
- 已修复：request 日志用 `originalUrl`、`/metrics` 生产鉴权、pino 额外敏感头脱敏、OCR 历史跨 provider 误判、前端 `reason` 联合类型、`defineEmits` 元组、引导 Esc 关闭。
- 驳回误报：metrics 的 `route` 不会恒为 `unmatched`（在 `res.on('finish')` 内取值，测试已证明）。
- 记录跟进：`prom-client` 已 deprecated（无 CVE），后续迁移 `@prometheus-io/client`。

TDD 证据：
- `docs/testing/stage-a1-platform-foundation.tdd.md`
- `docs/testing/stage-a2a-ai-capability-status.tdd.md`
- `docs/testing/stage-a2b-ai-status-ui.tdd.md`

---

## 三、部署与复测

**本阶段无数据库迁移**，但新增了依赖，必须重新安装并构建：

```bash
git pull --ff-only
pnpm install --frozen-lockfile     # 接入 pino / prom-client
pnpm -r build
# 重启 API；重新构建/部署 Web 静态文件
```

建议环境变量（上线决策）：
```dotenv
# 全局限流：默认开启；若先观察可临时关闭，或在可信反代后开启
RATE_LIMIT_ENABLED=false
# 生产抓取 /metrics 需要；未设置时 NODE_ENV=production 下返回 401
METRICS_TOKEN=<random>
LOG_LEVEL=info
```

复测要点：
1. 新建报销 → AI 卡片显示状态徽标；点击弹“AI 能力状态”。
2. 系统管理 → “智能填单引擎”标题旁徽标一致。
3. 关闭截图引擎/清空 MinerU Token 保存 → 徽标“部分不可用”；对应入口置灰“未启用”，点击只弹引导，Network 无 `/ai/parse*`。
4. 停掉 Ollama 后识别 → 503 同时弹引导，并再次请求 `/ai/status`。
5. `curl /ai/status`（admin）含 endpoint/model；普通员工不含；均不含密钥。
6. `curl /metrics`；生产未配 token 应 401。
7. 滚动/重启：日志为 JSON，含 requestId；错误响应体不变。

回滚：
```bash
# 已推送，用 revert 保留历史
git revert --no-commit <A2b..A1 range>   # 或针对具体提交
# 未推送前可 git reset --hard origin/master
```

---

## 四、进度与下一步

| 阶段 | 状态 |
|---|---|
| Stage A（A1/A2a/A2b） | ✅ 完成，已合并并推送 master |
| Stage B（Phase 1 + 1.5） | ⏳ 待开始 |

**Stage B 顺序（见 roadmap）：**
1. B1 `POST /ai/capture` + 动态类别 `category-resolver` + `CaptureWorkbench`/`CaptureReviewSheet`
2. B2 迁移 `030_ai_intelligence.sql`（`ai_runs`/`ai_feedback`/`expense_category_aliases`）+ `ai_runs` 30 天保留
3. B3 `packages/ai/eval/` 评测基线（Phase 1.5 硬门槛：金额/日期 ≥95%、类别 Top-3 ≥90%、票号 ≥95% 才进入 Stage D 助手）
4. B4（可并行）员工报销列表前端筛选/排序/分页（后端 `GET /expenses` 已具备）

**待决/延续项：**
- `payment_audit_logs ON DELETE CASCADE` 硬化放到 Stage C5，需先定“硬删用户是否保留已付款单据/匿名化或 tombstone”。
- 语音输入：README 已修正宣称；是否实现放 Stage D3（可选）。
- `prom-client` → `@prometheus-io/client` 迁移。
- AI 端点 per-user 限流（capture 20/h、assistant 60/h）随 B1/D1 挂载 `createRateLimiter`。

**工作区遗留（本会话之前就存在、未纳入提交）：**
- `docs/2026-11-29-sse-intelligent-experience-design.md`
- `docs/SSE AI Layer Review & Phased Roadmap.md`
- `packages/api/data/`
