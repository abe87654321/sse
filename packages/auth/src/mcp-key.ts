import crypto from 'crypto';

/**
 * Hashes an MCP API key for at-rest storage and lookup. SHA-256 is sufficient
 * here because keys are high-entropy random tokens, not user-chosen passwords.
 */
export function hashMcpApiKey(key: string): string {
  return crypto.createHash('sha256').update(key, 'utf8').digest('hex');
}
