import { readFileSync } from 'fs';
import { join } from 'path';

const migrations = join(__dirname, '..', 'migrations');
const sql = readFileSync(join(migrations, '029_mcp_api_key_hashing.sql'), 'utf-8');

describe('029_mcp_api_key_hashing', () => {
  it('enables pgcrypto and adds the new key metadata columns', () => {
    expect(sql).toMatch(/CREATE EXTENSION IF NOT EXISTS pgcrypto/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS key_hash TEXT/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS name TEXT/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ/i);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ/i);
  });

  it('backfills existing plaintext keys into SHA-256 hashes', () => {
    expect(sql).toMatch(/encode\(digest\(key, 'sha256'\), 'hex'\)/i);
    expect(sql).toMatch(/WHERE key_hash IS NULL/i);
    expect(sql).toMatch(/ALTER COLUMN key_hash SET NOT NULL/i);
  });

  it('enforces unique hashes and removes the plaintext column', () => {
    expect(sql).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_api_keys_key_hash/i);
    expect(sql).toMatch(/ALTER TABLE mcp_api_keys DROP COLUMN IF EXISTS key;/i);
  });
});
