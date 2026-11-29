export {
  signToken,
  signRefreshToken,
  verifyToken,
  verifyRefreshToken,
  generateMcpApiKey,
} from './jwt';

export { hashMcpApiKey } from './mcp-key';

export {
  getPermissions,
  canViewReport,
  canWriteReport,
  resolveDataScope,
  ROLE_PERMISSIONS,
} from './rbac';

export type { Permission, DataScope } from './rbac';

export { checkRateLimit, pruneRateLimitStore } from './rate-limit';
export type { RateLimitOptions, RateLimitResult, RateLimitWindow } from './rate-limit';

export { authMiddleware, setPrincipalLoader } from './middleware';
export type { PrincipalExtra } from './middleware';

export {
  BCRYPT_ROUNDS,
  MAX_PASSWORD_BYTES,
  isBcryptHash,
  hashPassword,
  dummyPasswordHash,
  verifyPassword,
  validatePassword,
} from './password';
