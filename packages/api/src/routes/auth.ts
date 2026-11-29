import { Router, Request, Response, NextFunction } from 'express';
import { PgUserRepo, PgApproverAssignmentRepo } from '@sse/db';
import {
  signToken,
  signRefreshToken,
  verifyRefreshToken,
  authMiddleware,
  hashPassword,
  verifyPassword,
  validatePassword,
  dummyPasswordHash,
  checkRateLimit,
  pruneRateLimitStore,
  MAX_PASSWORD_BYTES,
  hashMcpApiKey,
} from '@sse/auth';
import type { RateLimitWindow } from '@sse/auth';
import { AppError } from '../middleware/error';
import { pool } from '@sse/db';
import { uploadAvatar, validateUploadSignature } from '../middleware/upload';
import { MinioStorage } from '../storage/minio-storage';
import { getRequestId, recordAuditEvent } from '../services/audit';

const router = Router();
const userRepo = new PgUserRepo();
const approverRepo = new PgApproverAssignmentRepo();

function buildCapabilities(role: string, approverDepartments: string[]) {
  const isAdmin = role === 'admin';
  const isFinance = role === 'finance';
  const isAuditor = role === 'auditor';
  return {
    canSubmit: !isAuditor,
    canApproveDepartment: !isAuditor && (isAdmin || approverDepartments.length > 0),
    canApproveFinanceStep: !isAuditor && (isFinance || isAdmin),
    canFinalize: !isAuditor && (isFinance || isAdmin),
    canExport: !isAuditor && (isFinance || isAdmin),
    canManageUsers: isAdmin,
    canManageRules: isAdmin,
    canViewAudit: isAdmin || isAuditor,
  };
}

// Login throttling: 10 attempts per (ip, phone) per 15 minutes.
const LOGIN_RATE_LIMIT_MAX = 10;
const LOGIN_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const loginRateLimitStore = new Map<string, RateLimitWindow>();
const loginRateLimitSweeper = setInterval(
  () => pruneRateLimitStore(loginRateLimitStore),
  LOGIN_RATE_LIMIT_WINDOW_MS
);
loginRateLimitSweeper.unref?.();

export function __resetLoginRateLimitForTests(): void {
  loginRateLimitStore.clear();
}

function loginRateLimitKey(req: Request, phone: string): string {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  return `${clientIp}:${phone}`;
}

function asyncWrap(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

async function auditLogin(
  req: Request,
  outcome: 'success' | 'failure' | 'denied',
  reason: string,
  userId?: string
): Promise<void> {
  await recordAuditEvent({
    actorType: userId ? 'user' : 'system',
    actorId: userId ?? null,
    source: 'auth',
    action: outcome === 'success' ? 'login.success' : 'login.failure',
    entityType: 'user',
    entityId: userId ?? null,
    outcome,
    ip: req.ip ?? null,
    requestId: getRequestId(req) ?? null,
    details: { reason },
  });
}

async function auditApiKeyLogin(
  req: Request,
  outcome: 'success' | 'failure' | 'denied',
  reason: string,
  userId?: string
): Promise<void> {
  await recordAuditEvent({
    actorType: userId ? 'user' : 'system',
    actorId: userId ?? null,
    source: 'auth',
    action: outcome === 'success' ? 'api_key.login.success' : 'api_key.login.failure',
    entityType: 'user',
    entityId: userId ?? null,
    outcome,
    ip: req.ip ?? null,
    requestId: getRequestId(req) ?? null,
    details: { reason },
  });
}

router.post(
  '/login',
  asyncWrap(async (req, res) => {
    const { phone, password } = req.body;

    if (!phone || !password) {
      await auditLogin(req, 'failure', 'missing_credentials');
      throw new AppError(400, 'INVALID_PARAMS', '手机号和密码不能为空');
    }

    const rateLimitKey = loginRateLimitKey(req, phone);
    const limited = checkRateLimit(loginRateLimitStore, rateLimitKey, {
      limit: LOGIN_RATE_LIMIT_MAX,
      windowMs: LOGIN_RATE_LIMIT_WINDOW_MS,
    });
    if (!limited.allowed) {
      await auditLogin(req, 'denied', 'rate_limited');
      throw new AppError(429, 'RATE_LIMITED', '登录尝试过于频繁，请稍后重试');
    }

    // bcrypt only considers the first 72 UTF-8 bytes; reject longer input so it
    // can never match by truncation.
    if (Buffer.byteLength(password, 'utf8') > MAX_PASSWORD_BYTES) {
      await auditLogin(req, 'failure', 'password_too_long');
      throw new AppError(401, 'UNAUTHORIZED', '手机号或密码错误');
    }

    const credentials = await userRepo.findCredentialsByPhone(phone);
    if (!credentials) {
      await verifyPassword(password, dummyPasswordHash());
      await auditLogin(req, 'failure', 'unknown_user');
      throw new AppError(401, 'UNAUTHORIZED', '手机号或密码错误');
    }

    const { user, passwordHash } = credentials;

    // Verify credentials before checking status so a wrong password never
    // reveals whether a phone number exists or is disabled.
    const verified = await verifyPassword(password, passwordHash);
    if (!verified.ok) {
      await auditLogin(req, 'failure', 'bad_password', user.id);
      throw new AppError(401, 'UNAUTHORIZED', '手机号或密码错误');
    }

    if (user.status !== 'active') {
      await auditLogin(req, 'failure', 'disabled', user.id);
      throw new AppError(403, 'UNAUTHORIZED', '账号已被禁用');
    }

    loginRateLimitStore.delete(rateLimitKey);

    if (verified.needsRehash) {
      try {
        const upgraded = await hashPassword(password);
        await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
          upgraded,
          user.id,
        ]);
      } catch (error) {
        console.error('[auth] password rehash failed', error);
      }
    }

    const accessToken = signToken({
      userId: user.id,
      role: user.role,
      department: user.department,
    });
    const refreshToken = signRefreshToken(user.id);

    await auditLogin(req, 'success', 'ok', user.id);
    const approverDepartments = await approverRepo.findDepartmentsForUser(user.id);

    res.json({
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        name: user.name,
        phone: user.phone,
        email: user.email,
        department: user.department,
        role: user.role,
        avatarUrl: user.avatarUrl,
        approverDepartments,
        capabilities: buildCapabilities(
          user.role,
          approverDepartments.map((d) => d.name)
        ),
      },
    });
  })
);

router.post(
  '/api-key-login',
  asyncWrap(async (req, res) => {
    const { apiKey } = req.body;

    if (!apiKey) {
      throw new AppError(400, 'INVALID_PARAMS', '请提供 apiKey');
    }

    const keyHash = hashMcpApiKey(apiKey);
    const { rows } = await pool.query(
      `SELECT user_id, is_active
       FROM mcp_api_keys
      WHERE key_hash = $1
        AND (expires_at IS NULL OR expires_at > NOW())`,
      [keyHash]
    );
    if (rows.length === 0) {
      await auditApiKeyLogin(req, 'failure', 'invalid_key');
      throw new AppError(401, 'UNAUTHORIZED', '无效的 API key');
    }
    const keyRow = rows[0];
    if (!keyRow.is_active) {
      await auditApiKeyLogin(req, 'failure', 'key_disabled', keyRow.user_id);
      throw new AppError(403, 'UNAUTHORIZED', 'API key 已被禁用');
    }

    // 角色随 key 绑定用户走：加载该用户，按用户当前角色/部门签发 JWT
    const user = await userRepo.findById(keyRow.user_id);
    if (!user) {
      await auditApiKeyLogin(req, 'failure', 'user_missing', keyRow.user_id);
      throw new AppError(401, 'UNAUTHORIZED', 'API key 绑定的用户不存在');
    }
    if (user.status !== 'active') {
      await auditApiKeyLogin(req, 'failure', 'user_disabled', user.id);
      throw new AppError(403, 'UNAUTHORIZED', '账号已被禁用');
    }

    // Best-effort "last used" timestamp for the admin key console.
    await pool
      .query('UPDATE mcp_api_keys SET last_used_at = NOW() WHERE key_hash = $1', [keyHash])
      .catch(() => {});

    // The user row is the source of truth for role/department. The key only
    // proves identity; a stale key must not preserve an elevated role.
    const accessToken = signToken({
      userId: user.id,
      role: user.role,
      department: user.department,
    });

    await auditApiKeyLogin(req, 'success', 'ok', user.id);
    const approverDepartments = await approverRepo.findDepartmentsForUser(user.id);

    res.json({
      accessToken,
      user: {
        id: user.id,
        name: user.name,
        phone: user.phone,
        email: user.email,
        department: user.department,
        role: user.role,
        avatarUrl: user.avatarUrl,
        approverDepartments,
        capabilities: buildCapabilities(
          user.role,
          approverDepartments.map((d) => d.name)
        ),
      },
    });
  })
);

router.post(
  '/refresh',
  asyncWrap(async (req, res) => {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      throw new AppError(400, 'INVALID_PARAMS', 'refreshToken 不能为空');
    }

    const userId = verifyRefreshToken(refreshToken);
    if (!userId) {
      throw new AppError(401, 'UNAUTHORIZED', 'invalid grant');
    }

    const user = await userRepo.findById(userId);
    if (!user) {
      throw new AppError(401, 'UNAUTHORIZED', '用户不存在');
    }

    const accessToken = signToken({
      userId: user.id,
      role: user.role,
      department: user.department,
    });

    res.json({ accessToken });
  })
);

router.get(
  '/profile/avatar',
  asyncWrap(async (req, res) => {
    const targetUserId = (req.query.userId as string) || '';
    if (!targetUserId) throw new AppError(400, 'INVALID_PARAMS', '缺少 userId');

    const user = await userRepo.findById(targetUserId);
    if (!user?.avatarUrl) throw new AppError(404, 'NOT_FOUND', '未上传头像');

    const minio = new MinioStorage();
    try {
      const data = await minio.getObject(user.avatarUrl, 'avatars');
      const ext = user.avatarUrl.split('.').pop()?.toLowerCase();
      const mime = ext === 'png' ? 'image/png' : 'image/jpeg';
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(data);
    } catch {
      throw new AppError(404, 'NOT_FOUND', '头像文件不存在');
    }
  })
);

router.use(authMiddleware);

router.get(
  '/profile',
  asyncWrap(async (req, res) => {
    const user = await userRepo.findById(req.user!.userId);
    if (!user) throw new AppError(404, 'NOT_FOUND', '用户不存在');
    const approverDepartments = await approverRepo.findDepartmentsForUser(user.id);
    res.json({
      id: user.id, name: user.name, phone: user.phone, email: user.email,
      department: user.department, role: user.role, avatarUrl: user.avatarUrl,
      approverDepartments,
      capabilities: buildCapabilities(
        user.role,
        approverDepartments.map((d) => d.name)
      ),
    });
  })
);

router.put(
  '/profile',
  asyncWrap(async (req, res) => {
    const { name, email } = req.body;
    const updates: string[] = [];
    const values: any[] = [];
    let i = 1;
    if (name !== undefined) { updates.push(`name = $${i++}`); values.push(name); }
    if (email !== undefined) { updates.push(`email = $${i++}`); values.push(email); }
    if (updates.length === 0) throw new AppError(400, 'INVALID_PARAMS', '无可修改的字段');
    values.push(req.user!.userId);
    await pool.query(`UPDATE users SET ${updates.join(', ')} WHERE id = $${i}`, values);
    res.json({ message: '更新成功' });
  })
);

router.post(
  '/profile/avatar',
  uploadAvatar.single('file'),
  asyncWrap(async (req, res) => {
    if (!req.file) throw new AppError(400, 'INVALID_PARAMS', '请选择图片');

    const minio = new MinioStorage();
    const ext = validateUploadSignature(req.file, ['png', 'jpg', 'jpeg']);
    const storageKey = `avatars/${req.user!.userId}_${Date.now()}.${ext}`;

    await minio.upload(storageKey, 'avatars', req.file.buffer,
      ext === 'png' ? 'image/png' : 'image/jpeg');

    await userRepo.updateAvatar(req.user!.userId, storageKey);

    res.json({ message: '头像上传成功', avatarUrl: storageKey });
  })
);

router.put(
  '/password',
  asyncWrap(async (req, res) => {
    const { oldPassword, newPassword } = req.body;

    if (!oldPassword) {
      throw new AppError(400, 'INVALID_PARAMS', '原密码不能为空');
    }

    const invalid = validatePassword(newPassword);
    if (invalid) {
      throw new AppError(400, 'INVALID_PARAMS', invalid);
    }

    const credentials = await userRepo.findCredentialsById(req.user!.userId);
    if (!credentials) {
      throw new AppError(404, 'NOT_FOUND', '用户不存在');
    }

    const verified = await verifyPassword(oldPassword, credentials.passwordHash);
    if (!verified.ok) {
      throw new AppError(401, 'UNAUTHORIZED', '原密码错误');
    }

    const passwordHash = await hashPassword(newPassword);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
      passwordHash,
      req.user!.userId,
    ]);

    res.json({ message: '密码修改成功' });
  })
);

export { router as authRoutes };
