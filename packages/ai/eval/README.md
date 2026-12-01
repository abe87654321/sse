# AI Evaluation Baseline

Reproducible field-level evaluation for Stage B (Phase 1.5).

## Datasets

- `datasets/text.sample.jsonl` — synthetic, safe to commit.
- `datasets/invoices.example.jsonl` — manifest shape only. Real invoices are **not** committed.
- Real datasets (`datasets/text.jsonl`, `datasets/invoices.jsonl`, `fixtures/`) must live on the operator machine and are gitignored.

Recommended real set for the Stage B gate:

- 200+ spoken-style text cases (multi-item, relative dates, custom categories).
- 100+ anonymized invoices covering VAT special/general, electronic, and taxi receipts.

## Run

Text (OpenAI-compatible endpoint, e.g. Ollama):

```bash
AI_ENDPOINT=http://localhost:11434 AI_MODEL=qwen2.5:7b \
pnpm --filter @sse/ai eval -- \
  --mode text \
  --data eval/datasets/text.sample.jsonl \
  --categories eval/datasets/categories.sample.json \
  --out eval/reports/text-sample.json
```

Invoice (MinerU):

```bash
MINERU_TOKEN=... \
pnpm --filter @sse/ai eval -- \
  --mode invoice \
  --provider mineru \
  --data eval/datasets/invoices.jsonl \
  --fixtures eval/fixtures \
  --out eval/reports/invoices.json
```

Paddle / vision OCR use `--provider paddle` or `--provider vision` plus the same environment variables the API uses (`PADDLE_ENDPOINT`, `AI_VISION_MODEL`, `AI_VISION_ENDPOINT`, `AI_VISION_API_KEY`).

## Gate

`pnpm --filter @sse/ai eval` exits non-zero when:

- amount accuracy < 95%
- date accuracy < 95%
- category Top-3 < 90% (text mode)
- invoice number < 95% (invoice mode)

A failed gate blocks Stage D1 (assistant). Fix prompts/parsing/model before enabling the assistant.
