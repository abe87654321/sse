# Stage A2b — AI Status UI (TDD Evidence)

> Roadmap: `docs/2026-11-30-sse-unified-roadmap.md` (Stage A2)
> Backend consumed: `GET /ai/status` (Stage A2a, `packages/api/src/services/ai-status.ts`)
> Scope: Web-only. No DB/API changes.

## User journeys

- As an employee, I see a live “AI 可用 / 部分不可用 / 未启用” badge on the AI card and system management, so I know before clicking.
- As an employee, clicking an unavailable AI entry opens a setup guide instead of firing a request that 503s.
- As a user, a 503 during recognition refreshes the status and opens the guide.
- As a reader, the README no longer claims unsupported voice input.

## Task report

| Task | Validation | Result |
|---|---|---|
| Pure status util | `pnpm --filter @sse/web test -- ai-status.test.ts` → 11 tests | PASS |
| Pinia store | RED (`Cannot resolve @/stores/ai`) → GREEN, `ai-store.test.ts` 3 tests | PASS |
| Components | `ai-components.test.ts` 3 tests | PASS |
| ExpenseForm/Admin wiring | existing `ExpenseFormAI.test.ts` 16 tests after harness update | PASS |
| Full web suite / build | `pnpm --filter @sse/web test` + `build` | PASS (147 tests, 24 files) |

## Test specification

| # | Guarantee | Test | Result |
|---|---|---|---|
| 1 | TTL refresh logic (null/invalid/within/at TTL) | `ai-status.test.ts` | PASS |
| 2 | Feature flag read; null status → false | `ai-status.test.ts` | PASS |
| 3 | Summary tones: unknown/off/partial/ready | `ai-status.test.ts` | PASS |
| 4 | Reason → human text incl. lastError | `ai-status.test.ts` | PASS |
| 5 | Store loads once + caches within TTL | `ai-store.test.ts` | PASS |
| 6 | Store force-refresh bypasses cache | `ai-store.test.ts` | PASS |
| 7 | Store records error, leaves status null | `ai-store.test.ts` | PASS |
| 8 | Badge shows partial summary and opens guide | `ai-components.test.ts` | PASS |
| 9 | Guide lists engines, shows reason, emits close | `ai-components.test.ts` | PASS |
| 10 | Guide renders nothing when closed | `ai-components.test.ts` | PASS |
| 11 | Existing ExpenseForm AI flows still work with status gating | `ExpenseFormAI.test.ts` (16) | PASS |

> Note: `@vitest/coverage-v8` is not installed in `@sse/web`, so a formal coverage report was not generated. All new util branches, store paths and component states have explicit tests.

## Behavior

- Badge summarizes the three engines and opens `AiSetupGuide` (Escape or backdrop closes it).
- Tabs/entries are marked disabled when `features.*` is false; clicking opens the guide and **does not** call the API.
- Before the first status response, entries stay usable; a real 503 refreshes status (`force`) and opens the guide.
- Invoice-picker entry is guarded by `captureInvoice`.
- README: “Speak. Scan. Submit.” → “Scan. Submit.”; employee row “text/voice” → “text/screenshot/invoice”.

## Review resolution

| Finding | Severity | Resolution |
|---|---|---|
| Frontend `reason` typed as `string` | MEDIUM | **Fixed.** Added `AiEngineReason` union matching the backend. |
| `defineEmits` not in tuple form | MEDIUM | **Fixed.** `defineEmits<{ close: [] }>()`. |
| Modal lacks Escape handler | LOW | **Fixed.** Document keydown listener closes on Escape. |
| Invoice dropdown click-outside | MEDIUM | Pre-existing behavior, out of A2b scope; left unchanged. |
| `aiFeatureOn` not memoized | LOW | Accepted; 3 cheap boolean reads per render. |
| Badge fragment root / teleport | LOW | Accepted; guide is position:fixed with high z-index. |

**Security review verdict: APPROVE** — no storage/console of status, no `v-html`, non-admins never receive or render endpoint/model/provider/`lastError` (backend-gated), 503 fallback exposes no URLs/stacks.

## Known gaps / next

- A freshly configured but unreachable endpoint reports `ready` until a failed test/call is recorded; the 503 fallback updates status.
- Stage A3 (README only) is folded into this slice.
- Next: Stage B (Phase 1 capture) per roadmap.
