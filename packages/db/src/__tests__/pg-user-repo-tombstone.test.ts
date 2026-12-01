const mockConnect = jest.fn();

jest.mock('../connection', () => ({
  pool: { connect: (...args: any[]) => mockConnect(...args) },
}));

import { PgUserRepo } from '../repositories/pg-user-repo';

describe('PgUserRepo.tombstoneDelete', () => {
  it('scrubs the user and only removes unprotected drafts', async () => {
    const queries: string[] = [];
    const client = {
      query: jest.fn(async (sql: string) => {
        queries.push(sql);
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    mockConnect.mockResolvedValue(client);

    await new PgUserRepo().tombstoneDelete('user-1');

    const joined = queries.join('\n');

    // Transaction, but never bypasses the delete guard.
    expect(queries[0]).toBe('BEGIN');
    expect(joined).not.toContain('allow_destructive_delete');
    expect(queries).toContain('COMMIT');

    // Draft-only deletion with evidence checks.
    expect(joined).toContain("er.status = 'draft'");
    expect(joined).toContain('NOT EXISTS');
    expect(joined).toMatch(/DELETE FROM invoices/i);
    expect(joined).toMatch(/DELETE FROM expense_items/i);
    expect(joined).toMatch(/DELETE FROM expense_reports/i);

    // PII / operational cleanup.
    expect(joined).toMatch(/DELETE FROM mcp_api_keys/i);
    expect(joined).toMatch(/DELETE FROM identity_mappings/i);
    expect(joined).toMatch(/DELETE FROM department_approvers/i);
    expect(joined).toMatch(/DELETE FROM ai_runs/i);
    expect(joined).toMatch(/DELETE FROM notification_logs/i);

    // Tombstone scrub keeps the row.
    expect(joined).toMatch(/UPDATE users/i);
    expect(joined).toContain('已删除用户');
    expect(joined).toContain("phone = 'deleted:'");
    expect(joined).toContain("password_hash = '!'");
    expect(joined).not.toContain('DELETE FROM users');

    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
