# Stage A2a: AI Capability Status Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add a read-only `GET /ai/status` endpoint that reports each AI engine as `ready | degraded | disabled` with a reason and action, so the Web can show “AI 未启用 / 联系管理员” before a user clicks a dead entry. No model network calls on page load.

**Architecture:** A pure `buildAiStatus(config, options)` service in `packages/api/src/services/ai-status.ts` derives state from `AiConfig` plus the existing on-disk AI test history (`types: fill | ocr | connection`). A thin `GET /ai/status` route in `routes/ai.ts` loads config/history and sanitizes detail by role (employees get state/reason/action only; admins also get endpoint/model/provider/lastError, never secrets).

**Tech Stack:** TypeScript, Express, Jest + ts-jest, existing `loadAiConfig`, `visionEngineIssue`, `loadTestHistory`.

**Scope boundary:** This slice does NOT change frontend or README (Stage A2b), and does NOT change existing AI error codes (kept for compatibility; unified `reason` values are introduced here).

---

## File Structure

- Create: `packages/api/src/services/ai-status.ts`
- Modify: `packages/api/src/routes/ai.ts` (add `GET /status`)
- Test: `packages/api/src/__tests__/ai-status.test.ts` (service)
- Test: `packages/api/src/__tests__/ai-status-route.test.ts` (route + role sanitization)

---

### Task 1: `buildAiStatus` service

**Files:**
- Create: `packages/api/src/services/ai-status.ts`
- Test: `packages/api/src/__tests__/ai-status.test.ts`

- [ ] **Step 1: Write failing tests** covering:
  - fill disabled → `disabled/AI_DISABLED`, `features.captureText=false`
  - fill missing model → `disabled/AI_NOT_CONFIGURED`
  - fill ready (complete config, no history) → `ready`, `captureText=true`
  - fill latest `fill` history failed → `degraded/AI_LAST_CALL_FAILED`
  - vision disabled (default) → `disabled/VISION_DISABLED`
  - vision incomplete → `disabled/VISION_NOT_CONFIGURED`
  - vision ready
  - ocr disabled → `disabled/OCR_DISABLED`
  - ocr mineru without token → `disabled/OCR_NOT_CONFIGURED`
  - ocr ready with token
  - `includeDetails=false` omits `endpoint/model/provider/lastError`; `true` includes them
  - `assistant` always false; `checkedAt` from injected clock

- [ ] **Step 2: Run to confirm RED**

Run: `pnpm --filter @sse/api test -- ai-status.test.ts` → FAIL `Cannot find module`.

- [ ] **Step 3: Implement** (exact code in the implementation commit). Public API:

```ts
export type AiEngineState = 'ready' | 'degraded' | 'disabled';
export type AiEngineName = 'fill' | 'vision' | 'ocr';
export interface AiEngineStatus { state; label; reason; action; endpoint?; model?; provider?; lastError?; }
export interface AiStatus { checkedAt: string; engines: Record<AiEngineName, AiEngineStatus>; features: {...} }
export function buildAiStatus(config: AiConfig, opts?: { includeDetails?: boolean; history?: EngineTestHistoryEntry[]; now?: () => Date }): AiStatus
```

Status rules:
- fill: `!enabled` → AI_DISABLED; `!endpoint || !model` → AI_NOT_CONFIGURED; latest `fill`/`connection` history for endpoint failed → AI_LAST_CALL_FAILED; else ready.
- vision: `visionEngineIssue()` → VISION_DISABLED / VISION_NOT_CONFIGURED; matching failed `connection` history → degraded; else ready.
- ocr: `!enabled` → OCR_DISABLED; provider-specific missing config (mineru token / paddle endpoint / vision endpoint+model) → OCR_NOT_CONFIGURED; latest `ocr` failure → degraded; else ready.
- `action: 'admin'` for every non-ready engine.
- `features = { captureText: fill!=='disabled', captureImage: vision!=='disabled', captureInvoice: ocr!=='disabled', assistant:false }`.

- [ ] **Step 4: GREEN**

Run: `pnpm --filter @sse/api test -- ai-status.test.ts` → PASS.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/services/ai-status.ts packages/api/src/__tests__/ai-status.test.ts
git commit -m "feat(api): add AI capability status service"
```

---

### Task 2: `GET /ai/status` route

**Files:**
- Modify: `packages/api/src/routes/ai.ts`
- Test: `packages/api/src/__tests__/ai-status-route.test.ts`

- [ ] **Step 1: Write failing route test**

Mock `../services/ai-engines` (`loadAiConfig`) and `../services/ai-test-history` (`loadTestHistory`). Build two tokens (`employee`, `admin`). Assert:
- employee response has `engines.fill.state` and `features`, but no `endpoint`, `model`, `provider`, `lastError`.
- admin response includes `endpoint`/`model` and calls `loadTestHistory`; employee does not.

- [ ] **Step 2: RED** `pnpm --filter @sse/api test -- ai-status-route.test.ts`.

- [ ] **Step 3: Implement route** in `routes/ai.ts`:

```ts
router.get('/status', asyncWrap(async (req, res) => {
  const isAdmin = req.user?.role === 'admin';
  res.json(buildAiStatus(loadAiConfig(), {
    includeDetails: isAdmin,
    history: isAdmin ? loadTestHistory() : [],
  }));
}));
```

- [ ] **Step 4: GREEN** and full suite/build.

- [ ] **Step 5: Commit**

```bash
git add packages/api/src/routes/ai.ts packages/api/src/__tests__/ai-status-route.test.ts
git commit -m "feat(api): expose GET /ai/status"
```

---

### Task 3: Evidence + docs

- [ ] Write `docs/testing/stage-a2a-ai-capability-status.tdd.md`.
- [ ] Update `docs/2026-11-30-sse-unified-roadmap.md` index.
- [ ] Commit docs.

---

## Self-Review

- No secrets returned: keys never included; `lastError` admin-only.
- No model calls: state is config + history only (documented limitation: a freshly configured but unreachable endpoint shows `ready` until the first failed call; A2b will refresh status after a 503 and surface the setup guide).
- Existing error codes unchanged; new `reason` strings are additive.
