# Stage A2a — AI Capability Status (TDD Evidence)

> Source plan: `docs/superpowers/plans/2026-11-30-stage-a2a-ai-capability-status.md`
> Roadmap: `docs/2026-11-30-sse-unified-roadmap.md` (Stage A2)
> Scope: backend `GET /ai/status` capability registry. No model network calls; no DB migrations.

## User journeys

- As an employee, I want to know before clicking whether each AI input (text / screenshot / invoice) is available, so I don't hit a 503 dead end.
- As an admin, I want each engine's endpoint/model/provider and last failure visible (never secrets), so I can fix configuration.
- As the system, state must be derived without calling the model on page load.

## Task report

| Task | Validation | Result |
|---|---|---|
| A2a-1 `buildAiStatus` service | RED `pnpm --filter @sse/api test -- ai-status.test.ts` → module missing; GREEN → 15 tests | PASS |
| A2a-2 `GET /ai/status` route | RED route test → 404; GREEN → 2 tests | PASS |
| Full suite / build | `pnpm --filter @sse/api build` + `test` | PASS (291 tests, 40 suites) |

## Test specification

| # | Guarantee | Test | Result |
|---|---|---|---|
| 1 | fill disabled → `disabled/AI_DISABLED`, text capture off | `ai-status.test.ts:marks a disabled fill engine…` | PASS |
| 2 | fill missing model → `disabled/AI_NOT_CONFIGURED` | `ai-status.test.ts:marks fill as not configured…` | PASS |
| 3 | fill complete, no history → `ready`, text capture on | `ai-status.test.ts:marks fill ready…` | PASS |
| 4 | latest failed fill test → `degraded/AI_LAST_CALL_FAILED` + lastError (admin) | `ai-status.test.ts:degrades fill…` | PASS |
| 5 | vision default → `disabled/VISION_DISABLED`, image capture off | `ai-status.test.ts:marks vision disabled…` | PASS |
| 6 | vision missing model → `disabled/VISION_NOT_CONFIGURED` | `ai-status.test.ts:marks vision as not configured…` | PASS |
| 7 | vision ready; matching failed connection → degraded | `ai-status.test.ts:marks vision ready…` | PASS |
| 8 | ocr disabled → `OCR_DISABLED`; mineru no token → `OCR_NOT_CONFIGURED` | `ai-status.test.ts:marks ocr disabled…` | PASS |
| 9 | ocr ready with token; matching failed ocr test → degraded | `ai-status.test.ts:marks ocr ready…` | PASS |
| 10 | Paddle/vision-provider config checks | `ai-status.test.ts:checks paddle…`, `checks vision-provider…` | PASS |
| 11 | Non-admin omits endpoint/model/provider/lastError for all engines | `ai-status.test.ts:omits endpoint…` | PASS |
| 12 | `assistant` always false | `ai-status.test.ts:always reports the assistant…` | PASS |
| 13 | Employee response has states/features but no details; no secrets | `ai-status-route.test.ts:returns state and features…` | PASS |
| 14 | Admin response includes endpoint/model/provider and loads history; no secrets | `ai-status-route.test.ts:includes endpoint/model/provider…` | PASS |

## Coverage

```bash
pnpm --filter @sse/api exec jest ai-status.test.ts ai-status-route.test.ts \
  --coverage --collectCoverageFrom="src/services/ai-status.ts"
```
Result: **Stmts 98.14% / Branch 93.02% / Funcs 100% / Lines 100%** — meets the ≥80% gate.

Full API suite: **291 passed / 40 suites**; `tsc` build OK.

## Review resolution

| Finding | Severity | Resolution |
|---|---|---|
| OCR history fallback could degrade a different provider | MEDIUM | **Fixed.** Removed `?? findHistory(history,'ocr')`; OCR degraded only matches the configured provider endpoint. |
| `normalizeEndpoint` `value || ''` called dead code | MEDIUM | **Clarified.** `String(undefined)` is `"undefined"`, so the guard is required; rewritten as `(value ?? '')` for clarity. |
| Sanitization test only covered fill | MEDIUM | **Fixed.** Now asserts vision/ocr also omit endpoint/model/provider. |
| Missing "ocr disabled with complete config" test | MEDIUM | Already covered by the existing disabled test (base config has a token). |
| Base-object pattern / detailFields verbosity | LOW | Kept; style only. |
| lastError could contain internal hostnames | LOW | Admin-only and history is sanitized; accepted. |
| Reason codes allow minor capability enumeration | LOW | Accepted — parse endpoints already reveal 200/503 capability. |

**Security review verdict: APPROVE.** No secrets serialized; endpoint is behind `authMiddleware`; `lastError` admin-only and sanitized; no outbound calls.

## Known gaps / next

- **A2b (frontend):** `useAiStore`, `AiStatusBadge`, `AiSetupGuide`, disable AI entries when `features.*` is false, Admin AI badge, and README “Speak” correction.
- A freshly configured but unreachable endpoint reports `ready` until the first failed call is recorded; A2b will refresh `/ai/status` after a 503 and surface the setup guide.
