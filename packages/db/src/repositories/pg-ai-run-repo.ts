import type {
  AiFeedback,
  AiRun,
  RecordAiFeedbackInput,
  RecordAiRunInput,
} from '@sse/shared';
import { pool } from '../connection';
import type { Queryable } from '../transaction';

const RUN_COLUMNS = `id, user_id, report_id, kind, status, engine, model,
  latency_ms, input_hash, error_code, result, created_at`;
const FEEDBACK_COLUMNS = `id, run_id, user_id, item_index, field, suggested,
  accepted, created_at`;

function mapRun(row: any): AiRun {
  return {
    id: row.id,
    userId: row.user_id,
    reportId: row.report_id ?? undefined,
    kind: row.kind,
    status: row.status,
    engine: row.engine ?? undefined,
    model: row.model ?? undefined,
    latencyMs: row.latency_ms ?? undefined,
    inputHash: row.input_hash ?? undefined,
    errorCode: row.error_code ?? undefined,
    result: row.result ?? undefined,
    createdAt: row.created_at,
  };
}

function mapFeedback(row: any): AiFeedback {
  return {
    id: row.id,
    runId: row.run_id,
    userId: row.user_id,
    itemIndex: row.item_index,
    field: row.field,
    suggested: row.suggested ?? undefined,
    accepted: row.accepted ?? undefined,
    createdAt: row.created_at,
  };
}

export class PgAiRunRepo {
  async record(input: RecordAiRunInput, db: Queryable = pool): Promise<AiRun> {
    const { rows } = await db.query(
      `INSERT INTO ai_runs (
         user_id, report_id, kind, status, engine, model, latency_ms,
         input_hash, error_code, result
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING ${RUN_COLUMNS}`,
      [
        input.userId,
        input.reportId ?? null,
        input.kind,
        input.status,
        input.engine ?? null,
        input.model ?? null,
        input.latencyMs ?? null,
        input.inputHash ?? null,
        input.errorCode ?? null,
        input.result == null ? null : JSON.stringify(input.result),
      ],
    );
    if (!rows[0]) {
      throw new Error('ai_runs INSERT RETURNING returned no row');
    }
    return mapRun(rows[0]);
  }

  async findById(id: string, db: Queryable = pool): Promise<AiRun | null> {
    const { rows } = await db.query(
      `SELECT ${RUN_COLUMNS} FROM ai_runs WHERE id = $1`,
      [id],
    );
    return rows.length === 0 ? null : mapRun(rows[0]);
  }

  async recordFeedback(
    input: RecordAiFeedbackInput,
    db: Queryable = pool,
  ): Promise<AiFeedback> {
    const { rows } = await db.query(
      `INSERT INTO ai_feedback (
         run_id, user_id, item_index, field, suggested, accepted
       ) VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING ${FEEDBACK_COLUMNS}`,
      [
        input.runId,
        input.userId,
        input.itemIndex,
        input.field,
        input.suggested ?? null,
        input.accepted ?? null,
      ],
    );
    return mapFeedback(rows[0]);
  }

  async pruneOlderThan(days: number, db: Queryable = pool): Promise<number> {
    const result: { rows: any[]; rowCount?: number | null } = await db.query(
      `DELETE FROM ai_runs WHERE created_at < now() - ($1::int * interval '1 day')`,
      [days],
    );
    return result.rowCount ?? 0;
  }
}
