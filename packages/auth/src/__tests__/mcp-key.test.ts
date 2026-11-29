import { hashMcpApiKey } from '../mcp-key';

describe('hashMcpApiKey', () => {
  it('returns a stable 64-char hex SHA-256 digest', () => {
    const hash = hashMcpApiKey('mcp_abc123');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashMcpApiKey('mcp_abc123')).toBe(hash);
  });

  it('produces different hashes for different keys and never echoes the input', () => {
    const a = hashMcpApiKey('mcp_one');
    const b = hashMcpApiKey('mcp_two');
    expect(a).not.toBe(b);
    expect(a).not.toContain('mcp_one');
  });
});
