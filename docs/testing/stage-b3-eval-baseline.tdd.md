# Stage B3 — Evaluation Baseline (TDD Evidence)

> Source plan: `docs/superpowers/plans/2026-11-30-stage-b3-eval-baseline.md`
> Gate: amount/date ≥ 95%, category Top-3 ≥ 90%, invoice number ≥ 95%.

## Unit tests

| Task | Command | Result |
|---|---|---|
| Scoring | `pnpm --filter @sse/ai test:eval -- scoring.test.ts` | TODO |
| Report / gate | `pnpm --filter @sse/ai test:eval -- report.test.ts` | TODO |

## Baseline run

- Dataset version:
- Date / model / endpoint:
- Text cases:
- Invoice cases:

| Field | Correct | Accuracy | Threshold | Pass |
|---|---|---|---|---|
| amount | | | 95% | |
| date | | | 95% | |
| category Top-1 | | | — | |
| category Top-3 | | | 90% | |
| invoice number | | | 95% | |
| invoice code | | | — | |
| buyer tax id | | | — | |
| duplicate recall | | | — | |

## Verdict

- Gate: PASS / FAIL
- If FAIL: which prompt/parser/model change is next?
- Report path: `packages/ai/eval/reports/<file>.md`

## Notes

- Never commit raw invoices or production text.
- Re-run the same dataset after every prompt/model change.
- Stage D1 (assistant) does not start until this gate passes.
