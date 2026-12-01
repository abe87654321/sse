# SSE 统一实施路线（体验设计 + P2 加固）

> 日期：2026-11-30 | 状态：已确认 | 决策人：项目负责人
>
> 依据：`docs/2026-11-29-sse-intelligent-experience-design.md`（体验轨道）、
> `docs/2026-11-12-sse-multi-role-analysis.md` §七 P2（加固轨道）、
> `docs/SSE AI Layer Review & Phased Roadmap.md`（能力轨道，9 个月，只做方向约束）。
>
> 结论：**以体验文档为主线推进；把 P2 中与同一界面/服务重叠的项折叠进对应阶段；
> 与体验文档无交集的平台项单独收尾。不做“快赢”式临时改动。**

---

## 0. 进度快照

| 阶段 | 状态 | 说明 |
|---|---|---|
| Stage A（A1/A2a/A2b） | ✅ 已完成，已合并并推送 `master` | 限流/日志/指标 + `GET /ai/status` + 前端状态徽标/引导 + README 修正。过程记录：`docs/2026-11-30-sse-process.md` |
| Stage B（B1–B4） | ✅ 已完成，已合并并推送 `master` | capture / 动态类别 / `ai_runs` / 评测基线 / 员工列表筛选。过程记录：`docs/2026-12-01-sse-process.md`；真实评测数据集待运营补齐 |
| Stage C / D | Stage C 为下一步（P2）；Stage D 待 B3 评测 gate | C1→C5 见下方；D1 助手在 B3 达标前不启动 |

---


## 1. 三条轨道的关系（不可合并为一个大工程）

| 轨道 | 目标 | 时间 | 本路线中的角色 |
|---|---|---|---|
| 体验轨道 | 把已有 AI 接进「记一笔 / 审一单 / 问一句」 | 7–9 周 | **主线**，按 Phase 0→1→1.5→2→3 |
| 加固轨道（P2） | 限流、指标、幂等、版本化、CORS、MFA、出站事件 | 按项 | 重叠项折叠，独立项收尾 |
| 能力轨道 | AI 成熟度 Level 2→4（评测/政策/风险） | 9 个月 | 只约束“不做无审计/无评测的 AI 决策”；不单独排期 |

体验文档 §16.3 已声明：体验轨道可以先交付，但**不得声称达到 Level 4**；助手是 UX 增强，不是成熟度跃迁。

---

## 2. 工程原则（“合理的软件系统”）

1. **TDD**：每个能力先写失败测试，再实现；提交粒度小、可回滚。
2. **Feature flag 灰度**：新路径一律有 flag，默认 off，按角色放量。
3. **迁移只增不改历史**：新表用新编号；不改已发布迁移；破坏性变更走新迁移 + 数据回填。
4. **权限在服务端**：LLM 只做理解与措辞，不决定数据范围、不生成 SQL、不直接写库。
5. **失败有出口**：每个 AI/外部依赖错误都有错误码、用户文案、下一步动作。
6. **可观测优先**：先有日志/指标/错误码，再放量新能力。
7. **审计 append-only**：新增写操作接入 `recordAuditEvent`；不物理删除审计证据。
8. **不加剧单副本风险**：审批/政策/核对只依赖 PostgreSQL；`ONTOLOGY_V2` 不可用不得阻断主流程。

---

## 3. 阶段划分与退出标准

### Stage A：基础层 + Phase 0（信任修复）

| 子项 | 内容 | 对应 |
|---|---|---|
| A1 | 通用限流中间件、结构化日志、`/metrics`（本次详细计划） | P2-16 限流、P2-17 日志/指标 |
| A2 | `GET /ai/status` + 能力注册表 + `AiStatusBadge`/`AiSetupGuide` + 统一 AI 错误码 + Admin「AI 体检」 | 体验 Phase 0 |
| A3 | README 修正：移除/改写「Speak / 说话」未实现宣称；保留“文字/截图/发票”真实能力 | P2-13 |

**退出标准**
- 通用限流可配置且默认开启；`/metrics` 可被 Prometheus 抓取；结构化日志含 requestId，敏感字段脱敏。
- 默认环境无 Ollama 时，任何 AI 入口点击都**不产生 503 后置错误**，而是前置显示“未启用/联系管理员”。
- README 不再宣称未实现的语音能力。
- `cors()` 白名单、幂等键、API 版本化**不在 Stage A**（见 Stage D）。

### Stage B：Phase 1 + 1.5（记一笔 + 评测基线）

| 子项 | 内容 | 对应 |
|---|---|---|
| B1 | `POST /ai/capture`（text/image/invoice）+ 动态类别 `category-resolver` + `CaptureWorkbench`/`CaptureReviewSheet` + 置信度/来源 | 体验 Phase 1 |
| B2 | 迁移 `030_ai_intelligence.sql`：`ai_runs`、`ai_feedback`、`expense_category_aliases`；`ai_runs` 30 天保留任务 | 体验 §7.1–7.3、P2-17 保留 |
| B3 | `packages/ai/eval/` 评测基线（100+ 脱敏发票 / 200 条文本，逐字段准确率） | 体验 Phase 1.5 |
| B4（并行） | 员工报销列表前端筛选/排序/分页（后端 `GET /expenses` 已具备） | P2-14 员工列表部分 |

**退出标准**
- 新用户 3 分钟完成首单；未知类别不静默落“其他”。
- 评测基线报告可复现：金额/日期 ≥ 95%、类别 Top-3 ≥ 90%、发票号码 ≥ 95%。**未达标不进入 Stage D 的助手。**

> **执行顺序：** B2（迁移/仓储/保留）→ B1（capture/类别/确认单）→ B3（评测）；B4 可与 B1 并行。

### Stage C：Phase 2（审一单 + 政策 + 闭环）

| 子项 | 内容 | 对应 |
|---|---|---|
| C1 | `runReportVerification` 复用；上传/保存/提交/审批自动核对；`deriveApprovalRisk` + `VerificationDiff` | 体验 Phase 2、P2-15 核对摘要前置 |
| C2 | 审批列表筛选/排序/等待时长/风险徽标 + `POST /approvals/batch` 批量审批（逐条结果） | 体验 §6.4、P2-14 审批列表、P2-15 批量审批 |
| C3 | 迁移 `031_expense_policies.sql` + `evaluatePolicies`（先只读 warning，后开 blocking） | 体验 §6.8 |
| C4 | 通知深链、`POST /expenses/:id/withdraw` 撤回、复制上次报销 | 体验 §6.7 |
| C5 | 审计硬化：迁移 `032_payment_audit_restrict.sql`，解决 `payment_audit_logs ON DELETE CASCADE` 残留 | 体验 §16.1、2026-11-12 报告 P0-2 残留 |

**退出标准**
- 审批中位 ≤ 24h；通用确认率 ≤ 10%；重复票 0 漏过；批量部分失败可展示。
- 政策版本可追溯（`policyId + version`），表为空/评估失败不影响主流程。
- 删除/级联删除路径不再无痕丢失付款审计（见 §6 决策）。

### Stage D：Phase 3 + 独立平台项

| 子项 | 内容 | 对应 |
|---|---|---|
| D1 | `POST /ai/assistant/query` + 6 意图 + 权限过滤 + 引用 + `AssistantDock` | 体验 Phase 3 |
| D2 | 主动智能：异常通知、SLA 提醒、每周摘要 | 体验 §6.6 |
| D3 | 语音输入（可选，Web Speech API）——只在保留“Speak”卖点时做 | P2-13 剩余 |
| D4 | 审批委托/休假代理 | P2-15 剩余（体验文档未覆盖） |
| D5 | 幂等键、API 版本化、CORS 白名单 | P2-16 剩余 |
| D6 | MFA、结构化日志全覆盖（替换剩余 console） | P2-17 剩余 |
| D7 | 出站事件总线 / Webhook（ERP/财务订阅） | P2-18 |

**退出标准**
- 助手回答准确率 ≥ 90%（抽样），越权 0；LLM 不可用时至少 4 个意图规则兜底。
- 出站事件具备签名、重试、去重、投递记录；不阻塞主流程。

---

## 4. P2 项去向对照

| P2 | 去向 | 说明 |
|---|---|---|
| 13 Excel | 已完成（P1-7） | 无需再做 |
| 13 语音/README | README→Stage A3；语音→Stage D3 | 体验文档 §2.2 本期不做语音 |
| 14 列表筛选/排序/分页 | 员工列表→Stage B4；审批列表→Stage C2 | 后端 `GET /expenses` 已具备 |
| 14 批量/复制报销 | Stage C2 / C4 | — |
| 15 核对摘要前置 | Stage C1/C2 | 体验文档核心 |
| 15 批量审批 | Stage C2 | — |
| 15 审批委托 | Stage D4 | 体验文档未覆盖 |
| 16 通用限流 | Stage A1 | 体验 Phase 1/3 的前置 |
| 16 幂等/版本化/CORS | Stage D5 | 与体验文档无交集 |
| 17 备份 | 已完成（P1-7） | — |
| 17 指标/结构化日志 | Stage A1 | — |
| 17 保留策略 | Stage B2（ai_runs 30 天）；审计保留→Stage C5 | — |
| 17 MFA | Stage D6 | — |
| 18 出站事件/Webhook | Stage D7 | 与体验文档无交集 |

---

## 5. Feature flags（默认全部关闭，按角色灰度）

| Flag | 阶段 | 说明 |
|---|---|---|
| `RATE_LIMIT_ENABLED` | A1 | 通用限流开关（默认开，可用 false 关闭） |
| `AI_CAPTURE_V2` | B1 | 新采集入口 |
| `AI_AUTO_VERIFY` | C1 | 自动核对；先 shadow 记录不阻断 |
| `POLICY_PRECHECK` | C3 | 政策预检；先只读 warning，再开 blocking |
| `APPROVAL_BATCH` | C2 | 批量审批 |
| `AI_ASSISTANT` | D1 | 助手；先 admin/finance |
| `AI_PROACTIVE` | D2 | 异常/SLA/周报 |
| `OUTBOUND_EVENTS` | D7 | 出站事件总线 |

---

## 6. 迁移编号与待决决策

**仓库最新迁移：`030_ai_intelligence.sql`（Stage B2 新增，部署时需执行）。**

| 迁移 | 阶段 | 内容 | 状态 |
|---|---|---|---|
| `030_ai_intelligence.sql` | B2 | `ai_runs` / `ai_feedback` / `expense_category_aliases` / `expense_categories.parent_id` | ✅ 已新增，待部署执行 |
| `031_expense_policies.sql` | C3 | `expense_policies` | 待编写 |
| `032_payment_audit_restrict.sql` | C5 | 付款审计删除硬化 | 待编写 |

> 编号以合并时最新为准；不得修改已应用的迁移文件。

**待决决策（Stage C5 前必须定稿）**
- `payment_audit_logs.report_id` 现为 `ON DELETE CASCADE`。直接改 `RESTRICT` 会阻断 `PgUserRepo.cascadeDelete`（其先删审批再删报销）。必须先决定：
  1. 管理员“硬删除用户”是否仍允许删除其已付款单据？
  2. 若不允许，改为“停用/匿名化 + 保留单据与审计”，`cascadeDelete` 只清 PII 不做物理删；
  3. 若允许，`cascadeDelete` 必须在删报销前显式写一条墓碑审计（tombstone）并说明原因。
- 该决策与 2026-11-12 报告 P0-2「用户删除改为停用/匿名化」一致，**不得用简单 FK 翻转草率收尾**。

**评测门槛（Stage B→D 的硬 gate）**
- Stage B3 基线未达标（金额/日期 < 95%、类别 Top-3 < 90%、发票号码 < 95%）时，**Stage D1 助手不启动**，先修解析/提示词/模型。
- **当前暂缓**：暂无 100 张脱敏发票，P1 真实基线暂不执行；不阻断 Stage C，但 Stage D1 仍保持 blocked。

---

## 7. 详细计划索引

详细 TDD 计划放在 `docs/superpowers/plans/`，每个计划自包含、可独立交付：

| 计划 | 状态 |
|---|---|
| `2026-11-30-stage-a1-platform-foundation.md` | ✅ 已实现并合并 master（API 291 tests） |
| `2026-11-30-stage-a2a-ai-capability-status.md` | ✅ A2a 后端 + A2b 前端 + README，已合并 master（API 291 / Web 147 tests） |
| `2026-11-30-stage-b2-ai-runs.md` | ✅ 已实现并合并 master：迁移 030 + 仓储 + 反馈 + 保留任务 |
| `2026-11-30-stage-b1-capture.md` | ✅ 已实现并合并 master：capture API + 动态类别 + 确认单 UI（flag 默认 off） |
| `2026-11-30-stage-b3-eval-baseline.md` | ✅ 工具已实现并合并 master；⏳ 真实数据集基线待跑（硬 gate 未判定） |
| `2026-11-30-stage-b4-expense-list.md` | ✅ 已实现并合并 master：员工列表筛选/排序/分页 |
| `stage-c1-auto-verification-risk.md` | 待编写 |
| `stage-c2-approval-batch.md` | 待编写 |
| `stage-c3-expense-policies.md` | 待编写 |
| `stage-c4-closure.md` | 待编写 |
| `stage-c5-audit-hardening.md` | 待编写 |
| `stage-d1-assistant.md` | 待编写 |
| `stage-d2-proactive.md` | 待编写 |
| `stage-d4-d7-platform-hardening.md` | 待编写 |

> 每个子计划完成并验证通过后，更新本表状态；阶段退出标准全部满足才进入下一阶段。
