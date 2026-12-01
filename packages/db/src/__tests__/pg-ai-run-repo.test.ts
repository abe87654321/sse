import { PgAiRunRepo } from '../repositories/pg-ai-run-repo';
import type { Queryable } from '../transaction';

function fakeDb(result: any): { db: Queryable; query: jest.Mock } {
  const query = jest.fn().mockResolvedValue(result);
  return { db: { query } as unknown as Queryable, query };
}

describe('PgAiRunRepo', () => {
  it('records a run and maps the returned row', async () => {
    const row = {
      id: 'run-1',
      user_id: 'user-1',
      report_id: null,
      kind: 'capture_text',
      status: 'success',
      engine: 'fill',
      model: 'qwen2.5:7b',
      latency_ms: 820,
      input_hash: 'abc',
      error_code: null,
      result: { itemCount: 2 },
      created_at: new Date('2026-11-30T10:00:00Z'),
    };
    const { db, query } = fakeDb({ rows: [row] });
    const repo = new PgAiRunRepo();

    const run = await repo.record(
      {
        userId: 'user-1',
        kind: 'capture_text',
        status: 'success',
        engine: 'fill',
        model: 'qwen2.5:7b',
        latencyMs: 820,
        inputHash: 'abc',
        result: { itemCount: 2 },
      },
      db,
    );

    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0][0])).toContain('INSERT INTO ai_runs');
    expect(run).toMatchObject({
      id: 'run-1',
      userId: 'user-1',
      kind: 'capture_text',
      status: 'success',
      latencyMs: 820,
      inputHash: 'abc',
      result: { itemCount: 2 },
    });
  });

  it('finds a run by id', async () => {
    const { db, query } = fakeDb({ rows: [] });
    const repo = new PgAiRunRepo();
    await expect(repo.findById('missing', db)).resolves.toBeNull();
    expect(String(query.mock.calls[0][0])).toContain('WHERE id = $1');
  });

  it('deletes runs older than the retention window and returns the count', async () => {
    const { db, query } = fakeDb({ rows: [], rowCount: 4 });
    const repo = new PgAiRunRepo();
    await expect(repo.pruneOlderThan(30, db)).resolves.toBe(4);
    expect(String(query.mock.calls[0][0])).toContain("interval '1 day'");
    expect(query.mock.calls[0][1]).toEqual([30]);
  });
});
