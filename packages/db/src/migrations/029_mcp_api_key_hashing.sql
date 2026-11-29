-- P1-10: store MCP API keys as SHA-256 hashes instead of plaintext.
--
-- Existing keys are backfilled before the plaintext column is dropped, so
-- already-issued client keys keep working (they are hashed on lookup).
-- Requires the pgcrypto extension for digest(); the deployment DB user is the
-- container superuser so CREATE EXTENSION succeeds.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE mcp_api_keys
  ADD COLUMN IF NOT EXISTS key_hash TEXT,
  ADD COLUMN IF NOT EXISTS name TEXT,
  ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;

UPDATE mcp_api_keys
   SET key_hash = encode(digest(key, 'sha256'), 'hex')
 WHERE key_hash IS NULL;

ALTER TABLE mcp_api_keys ALTER COLUMN key_hash SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_api_keys_key_hash
  ON mcp_api_keys (key_hash);

CREATE INDEX IF NOT EXISTS idx_mcp_api_keys_user
  ON mcp_api_keys (user_id);

ALTER TABLE mcp_api_keys DROP COLUMN IF EXISTS key;
