import { Router, Request, Response, NextFunction } from 'express';
import {
  PgUserRepo,
  PgApprovalRuleRepo,
  PgDepartmentRepo,
  PgApproverAssignmentRepo,
  ApproverConflictError,
  pool,
  withTransaction,
} from '@sse/db';
import { authMiddleware, hashPassword, validatePassword, generateMcpApiKey, hashMcpApiKey } from '@sse/auth';
import { requireRole } from '../middleware/rbac';
import { UserRole } from '@sse/shared';
import { welcomeMessage } from '@sse/notifications';
import { AppError } from '../middleware/error';
import { sendNotificationSafe } from '../services/notifications';
import { syncDepartmentChange } from '../services/department-ontology';
import { queryAuditEvents } from './audit';

import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import {
  applyAiConfigPatch,
  classifyEngineError,
  mergeCatalog,
  normalizeServiceBase,
  resolveSecretForEndpoint,
  sanitizeEndpoint,
  toPublicAiConfig,
  type AiConfig,
} from '@sse/ai';
import {
  createOCREngine,
  getSmartFillEngine,
  getSmartFillVisionEngine,
  loadAiConfig,
  saveAiConfig,
  visionEngineIssue,
} from '../services/ai-engines';
import {
  addTestHistory,
  clearTestHistory,
  loadTestHistory,
  newHistoryEntry,
} from '../services/ai-test-history';
import { fetchModelList, testConnection } from '../services/ai-engine-probe';
import { uploadEngineSample, uploadErrorHandler, hasValidSampleSignature } from '../middleware/upload';
import { resetEngine } from './ontology-helpers';

const router = Router();
const userRepo = new PgUserRepo();
const ruleRepo = new PgApprovalRuleRepo();
const departmentRepo = new PgDepartmentRepo();
const approverRepo = new PgApproverAssignmentRepo();

const USER_COLUMNS = `u.id, u.name, u.phone, u.email, u.department_id, u.role, u.parent_id,
  u.status, u.deleted_at, u.created_at, u.updated_at, d.name AS department,
  COALESCE((
    SELECT json_agg(json_build_object('id', d2.id, 'name', d2.name) ORDER BY d2.name)
      FROM department_approvers da
      JOIN departments d2 ON d2.id = da.department_id
     WHERE da.user_id = u.id
  ), '[]'::json) AS approver_departments`;
const USER_FROM = 'FROM users u LEFT JOIN departments d ON d.id = u.department_id';

const SAMPLE_INVOICE_PATH = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'docs',
  'dzfp_25362000000115126055_深圳市数恒纪元信息技术咨询企业（个人独资）_20251106105357.pdf',
);

// Built-in sample used to verify the screenshot-recognition vision model.
const SAMPLE_VISION_PATH = join(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'docs',
  'vision-fill-sample.png',
);

// ========== 简易内存限流 ==========
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 30;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    return false;
  }
  entry.count++;
  return true;
}

const rateLimitSweeper = setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateLimitMap) {
    if (now > entry.resetAt) {
      rateLimitMap.delete(ip);
    }
  }
}, RATE_LIMIT_WINDOW_MS);
rateLimitSweeper.unref?.();

function asyncWrap(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function enforceRateLimit(req: Request, _res: Response, next: NextFunction) {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!checkRateLimit(clientIp)) {
    next(new AppError(429, 'RATE_LIMITED', '请求过于频繁，请稍后重试'));
    return;
  }
  next();
}

router.use(authMiddleware);
router.use(requireRole(UserRole.ADMIN));

async function resolveDepartment(
  body: any
): Promise<{ id: string; name: string }> {
  const rawId = body?.departmentId;
  if (typeof rawId === 'string' && rawId.trim()) {
    const dept = await departmentRepo.findById(rawId.trim());
    if (!dept) throw new AppError(400, 'UNKNOWN_DEPARTMENT', '部门不存在');
    return { id: dept.id, name: dept.name };
  }
  const rawName = body?.department;
  if (typeof rawName === 'string' && rawName.trim()) {
    const dept = await departmentRepo.findByName(rawName.trim());
    if (!dept) throw new AppError(400, 'UNKNOWN_DEPARTMENT', '部门不存在');
    return { id: dept.id, name: dept.name };
  }
  throw new AppError(400, 'INVALID_PARAMS', '部门不能为空');
}

const ASSIGNABLE_APPROVER_ROLES = new Set<string>([UserRole.DEPT_APPROVER, UserRole.ADMIN]);
const KNOWN_ROLES = new Set<string>([
  UserRole.EMPLOYEE,
  UserRole.DEPT_APPROVER,
  UserRole.FINANCE,
  UserRole.ADMIN,
  UserRole.AUDITOR,
]);

function assertKnownRole(role: unknown): void {
  if (typeof role !== 'string' || !KNOWN_ROLES.has(role)) {
    throw new AppError(400, 'INVALID_ROLE', '无效的角色类型');
  }
}

function readApproverDepartmentIds(body: any): string[] | undefined {
  const raw = body?.approverDepartmentIds;
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    throw new AppError(400, 'INVALID_PARAMS', '审批部门格式无效');
  }
  return [
    ...new Set(
      raw
        .filter((id: unknown) => typeof id === 'string' && id.trim())
        .map((id: string) => id.trim())
    ),
  ];
}

function assertAssignableApproverRole(role: string): void {
  if (!ASSIGNABLE_APPROVER_ROLES.has(role)) {
    throw new AppError(
      400,
      'ROLE_NOT_ASSIGNABLE',
      '只有部门审批人或管理员可以担任部门审批人'
    );
  }
}

function mapApproverConflict(error: unknown): void {
  if (error instanceof ApproverConflictError) {
    throw new AppError(
      409,
      'APPROVER_ALREADY_ASSIGNED',
      `部门已被其他审批人占用：${error.departmentIds.join(', ')}`
    );
  }
}

router.get(
  '/audit-events',
  asyncWrap(async (req, res) => {
    res.json(await queryAuditEvents(req));
  })
);

// ========== 用户管理 ==========

router.get(
  '/users',
  asyncWrap(async (req, res) => {
    const include = req.query.include as string | undefined;
    if (include === 'deleted') {
      const { rows } = await pool.query(
        `SELECT ${USER_COLUMNS} ${USER_FROM} WHERE u.status = 'deleted' ORDER BY u.name`
      );
      res.json(rows.map(mapUserRow));
      return;
    }
    const { rows } = await pool.query(
      `SELECT ${USER_COLUMNS} ${USER_FROM} WHERE u.status != 'deleted' ORDER BY u.name`
    );
    res.json(rows.map(mapUserRow));
  })
);

router.post(
  '/users',
  asyncWrap(async (req, res) => {
    const { name, phone, email, role, password } = req.body;

    if (!name || !phone || !role) {
      throw new AppError(400, 'INVALID_PARAMS', '名称、手机号、部门、角色不能为空');
    }

    assertKnownRole(role);

    if (!password) {
      throw new AppError(400, 'INVALID_PARAMS', '密码不能为空');
    }

    const invalidPassword = validatePassword(password);
    if (invalidPassword) {
      throw new AppError(400, 'INVALID_PARAMS', invalidPassword);
    }

    const department = await resolveDepartment(req.body);

    const existing = await userRepo.findByPhone(phone);
    if (existing) {
      throw new AppError(400, 'INVALID_PARAMS', '手机号已存在');
    }

    const passwordHash = await hashPassword(password);
    const approverDepartmentIds = readApproverDepartmentIds(req.body);
    if (approverDepartmentIds && approverDepartmentIds.length > 0) {
      assertAssignableApproverRole(role);
    }

    const { rows } = await pool.query(
      `INSERT INTO users (name, phone, email, department_id, role, password_hash, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'active')
       RETURNING id, name, phone, email, department_id, role, parent_id, status,
         deleted_at, created_at, updated_at`,
      [name, phone, email || null, department.id, role, passwordHash]
    );

    const created = mapUserRow({ ...rows[0], department: department.name });

    if (approverDepartmentIds && approverDepartmentIds.length > 0) {
      try {
        await approverRepo.replaceForUser(
          created.id,
          approverDepartmentIds,
          req.user!.userId
        );
      } catch (error) {
        await pool.query('DELETE FROM users WHERE id = $1', [created.id]).catch(() => {});
        mapApproverConflict(error);
        throw error;
      }
    }

    const approverDepartments = await approverRepo.findDepartmentsForUser(created.id);
    void sendNotificationSafe(created.id, welcomeMessage({ name: created.name }));
    res.status(201).json({ ...created, approverDepartments });
  })
);

// ========== 角色校验 ==========

router.get(
  '/users/validate',
  asyncWrap(async (_req, res) => {
    const { rows } = await pool.query(
      "SELECT role, COUNT(*)::int as count FROM users WHERE status = 'active' GROUP BY role"
    );
    const result: Record<string, number> = {
      employee: 0,
      dept_approver: 0,
      finance: 0,
      admin: 0,
      auditor: 0,
    };
    for (const row of rows) {
      if (result.hasOwnProperty(row.role)) {
        result[row.role] = row.count;
      }
    }
    res.json(result);
  })
);

router.get(
  '/users/:id',
  asyncWrap(async (req, res) => {
    const user = await userRepo.findById(req.params.id);
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', '用户不存在');
    }
    const approverDepartments = await approverRepo.findDepartmentsForUser(req.params.id);
    res.json({ ...user, approverDepartments });
  })
);

router.put(
  '/users/:id',
  asyncWrap(async (req, res) => {
    const { id } = req.params;
    const { name, phone, email, role, status, password } = req.body;
    const departmentChanged =
      req.body.departmentId !== undefined || req.body.department !== undefined;

    if (role !== undefined) {
      assertKnownRole(role);
    }

    const user = await userRepo.findById(id);
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', '用户不存在');
    }

    if (status !== undefined && user.status === 'deleted') {
      throw new AppError(400, 'INVALID_PARAMS', '已删除的用户不可修改状态');
    }

    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;

    if (name !== undefined) { fields.push(`name = $${idx++}`); values.push(name); }
    if (phone !== undefined) { fields.push(`phone = $${idx++}`); values.push(phone); }
    if (email !== undefined) { fields.push(`email = $${idx++}`); values.push(email); }
    if (departmentChanged) {
      const department = await resolveDepartment(req.body);
      fields.push(`department_id = $${idx++}`);
      values.push(department.id);
    }
    if (role !== undefined) { fields.push(`role = $${idx++}`); values.push(role); }
    if (status !== undefined) { fields.push(`status = $${idx++}`); values.push(status); }

    if (password !== undefined && password !== '') {
      const invalidPassword = validatePassword(password);
      if (invalidPassword) {
        throw new AppError(400, 'INVALID_PARAMS', invalidPassword);
      }
      const passwordHash = await hashPassword(password);
      fields.push(`password_hash = $${idx++}`);
      values.push(passwordHash);
    }

    const approverDepartmentIds = readApproverDepartmentIds(req.body);
    const effectiveRole = (role ?? user.role) as string;

    let updated = user;
    if (fields.length > 0) {
      fields.push('updated_at = NOW()');
      values.push(id);

      const { rows } = await pool.query(
        `UPDATE users SET ${fields.join(', ')} WHERE id = $${idx} RETURNING id`,
        values
      );

      const reloaded = await userRepo.findById(rows[0].id);
      if (!reloaded) {
        throw new AppError(404, 'NOT_FOUND', '用户不存在');
      }
      updated = reloaded;
    }

    if (approverDepartmentIds !== undefined) {
      if (approverDepartmentIds.length > 0) {
        assertAssignableApproverRole(effectiveRole);
      }
      try {
        await approverRepo.replaceForUser(id, approverDepartmentIds, req.user!.userId);
      } catch (error) {
        mapApproverConflict(error);
        throw error;
      }
    } else if (role !== undefined && !ASSIGNABLE_APPROVER_ROLES.has(role)) {
      // A user who is no longer an approver/admin must not keep assignments.
      await approverRepo.replaceForUser(id, [], req.user!.userId);
    }

    const approverDepartments = await approverRepo.findDepartmentsForUser(id);
    res.json({ ...updated, approverDepartments });

    // async: sync name/department change to ontology
    if (name !== undefined || departmentChanged) {
      syncUserToOntology({
        id: updated.id,
        name: updated.name,
        phone: updated.phone,
        department: updated.department,
      }).catch(() => {});
    }
  })
);

router.delete(
  '/users/:id',
  asyncWrap(async (req, res) => {
    const { id } = req.params;
    const deleteType = (req.query.type as string) || 'soft';

    const user = await userRepo.findById(id);
    if (!user) {
      throw new AppError(404, 'NOT_FOUND', '用户不存在');
    }

    if (deleteType === 'hard') {
      const relatedCount = await userRepo.getRelatedDataCount(id);
      if (relatedCount > 0) {
        throw new AppError(409, 'HAS_RELATED_DATA',
          `该用户存在 ${relatedCount} 条业务数据（报销单/审批记录/通知日志），请使用软删除或级联删除`);
      }
      await userRepo.hardDelete(id);
      res.json({ message: '用户已永久删除' });
    } else if (deleteType === 'cascade') {
      await userRepo.cascadeDelete(id);
      res.json({ message: '用户及所有关联数据已永久删除' });
    } else {
      await userRepo.softDelete(id);
      res.json({ message: '用户已删除', deletedAt: new Date().toISOString() });
    }
  })
);

// ========== 费用类别管理 ==========

router.get(
  '/categories',
  asyncWrap(async (_req, res) => {
    const { rows } = await pool.query(
      'SELECT id, name, parent_id, sort_order, is_active, created_at FROM expense_categories ORDER BY name'
    );
    res.json(
      rows.map((r: any) => ({
        id: r.id,
        name: r.name,
        parentId: r.parent_id ?? undefined,
        isActive: r.is_active,
        createdAt: r.created_at,
      }))
    );
  })
);

router.post(
  '/categories',
  asyncWrap(async (req, res) => {
    const { name, parentId } = req.body;

    if (!name) {
      throw new AppError(400, 'INVALID_PARAMS', '类别名称不能为空');
    }

    const { rows } = await pool.query(
      `INSERT INTO expense_categories (name, parent_id, is_active)
       VALUES ($1, $2, true)
       RETURNING *`,
      [name, parentId || null]
    );

    res.status(201).json({
      id: rows[0].id,
      name: rows[0].name,
      parentId: rows[0].parent_id ?? undefined,
      isActive: rows[0].is_active,
      createdAt: rows[0].created_at,
    });
  })
);

// ========== 审批规则管理 ==========

router.get(
  '/rules',
  asyncWrap(async (_req, res) => {
    const rules = await ruleRepo.findAll();
    res.json(rules);
  })
);

router.get(
  '/rules/:id',
  asyncWrap(async (req, res) => {
    const rule = await ruleRepo.findById(req.params.id);
    if (!rule) {
      throw new AppError(404, 'NOT_FOUND', '规则不存在');
    }
    res.json(rule);
  })
);

router.post(
  '/rules',
  asyncWrap(async (req, res) => {
    const { name, minAmount, maxAmount, categoryIds, approvalChain, priority, isActive } = req.body;

    if (!name || minAmount === undefined || maxAmount === undefined || !approvalChain || !Array.isArray(approvalChain)) {
      throw new AppError(400, 'INVALID_PARAMS', '名称、金额区间、审批链不能为空');
    }

    const rule = await ruleRepo.create({
      name,
      minAmount: Number(minAmount),
      maxAmount: Number(maxAmount),
      categoryIds: categoryIds || undefined,
      approvalChain,
      priority: priority ?? 0,
      isActive: isActive ?? true,
    });

    res.status(201).json(rule);
  })
);

router.put(
  '/rules/:id',
  asyncWrap(async (req, res) => {
    const { id } = req.params;
    const existing = await ruleRepo.findById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', '规则不存在');
    }

    const patch: any = {};
    if (req.body.name !== undefined) patch.name = req.body.name;
    if (req.body.minAmount !== undefined) patch.minAmount = Number(req.body.minAmount);
    if (req.body.maxAmount !== undefined) patch.maxAmount = Number(req.body.maxAmount);
    if (req.body.categoryIds !== undefined) patch.categoryIds = req.body.categoryIds;
    if (req.body.approvalChain !== undefined) patch.approvalChain = req.body.approvalChain;
    if (req.body.priority !== undefined) patch.priority = req.body.priority;
    if (req.body.isActive !== undefined) patch.isActive = req.body.isActive;

    await ruleRepo.update(id, patch);

    const updated = await ruleRepo.findById(id);
    res.json(updated);
  })
);

router.delete(
  '/rules/:id',
  asyncWrap(async (req, res) => {
    const { id } = req.params;
    const existing = await ruleRepo.findById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', '规则不存在');
    }

    await ruleRepo.delete(id);
    res.json({ message: '规则已删除' });
  })
);

// ========== 部门管理 ==========

function readDepartmentName(body: any): string {
  const name = body?.name;
  if (!name || typeof name !== 'string' || name.trim().length === 0) {
    throw new AppError(400, 'INVALID_PARAMS', '部门名称不能为空');
  }
  const trimmed = name.trim();
  if (trimmed.length > 100) {
    throw new AppError(400, 'INVALID_PARAMS', '部门名称不能超过 100 个字符');
  }
  return trimmed;
}

function mapDepartmentError(error: unknown, action: 'create' | 'rename'): never {
  if ((error as any)?.code === '23505') {
    throw new AppError(409, 'DEPARTMENT_EXISTS', '部门名称已存在');
  }
  if (action === 'rename' && (error as any)?.message?.includes('protected department')) {
    throw new AppError(409, 'DEPARTMENT_PROTECTED', '系统保留部门不可修改');
  }
  throw error;
}

router.get(
  '/departments',
  asyncWrap(async (_req, res) => {
    res.json(await departmentRepo.list());
  })
);

router.get(
  '/departments/approvers',
  asyncWrap(async (_req, res) => {
    res.json(await approverRepo.listAssignments());
  })
);

router.post(
  '/departments',
  asyncWrap(async (req, res) => {
    const name = readDepartmentName(req.body);
    try {
      const created = await departmentRepo.create(name);
      void syncDepartmentChange({ action: 'create', name: created.name });
      res.status(201).json(created);
    } catch (error) {
      mapDepartmentError(error, 'create');
    }
  })
);

router.patch(
  '/departments/:id',
  asyncWrap(async (req, res) => {
    const name = readDepartmentName(req.body);
    const existing = await departmentRepo.findById(req.params.id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', '部门不存在');
    }
    if (existing.isProtected) {
      throw new AppError(409, 'DEPARTMENT_PROTECTED', '系统保留部门不可修改');
    }
    try {
      const renamed = await departmentRepo.rename(req.params.id, name);
      if (!renamed) {
        throw new AppError(404, 'NOT_FOUND', '部门不存在');
      }

      const { rows: affectedUsers } = await pool.query(
        `SELECT u.id, u.name, u.role, u.status, u.deleted_at, d.name AS department
           FROM users u
           JOIN departments d ON d.id = u.department_id
          WHERE u.department_id = $1
          ORDER BY u.id`,
        [req.params.id]
      );
      void syncDepartmentChange({
        action: 'rename',
        name: renamed.name,
        previousName: existing.name,
        users: affectedUsers,
      });

      res.json({ ...renamed, affectedUsers: affectedUsers.length });
    } catch (error) {
      mapDepartmentError(error, 'rename');
    }
  })
);

router.delete(
  '/departments/:id',
  asyncWrap(async (req, res) => {
    const existing = await departmentRepo.findById(req.params.id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', '部门不存在');
    }
    if (existing.isProtected) {
      throw new AppError(409, 'DEPARTMENT_PROTECTED', '系统保留部门不可删除');
    }
    if (existing.userCount > 0) {
      throw new AppError(409, 'DEPARTMENT_IN_USE', '部门下仍有用户，无法删除');
    }
    try {
      await departmentRepo.delete(req.params.id);
      void syncDepartmentChange({ action: 'delete', name: existing.name });
      res.json({ message: '部门已删除' });
    } catch (error) {
      if ((error as any)?.code === '23503') {
        throw new AppError(409, 'DEPARTMENT_IN_USE', '部门仍被引用，无法删除');
      }
      throw error;
    }
  })
);

// ========== AI 模型配置 ==========

router.get(
  '/ai-models',
  asyncWrap(async (_req, res) => {
    const config = loadAiConfig();
    try {
      const result = await fetchModelList({
        endpoint: config.fillEngine.endpoint,
        apiKey: config.fillEngine.apiKey,
      });
      res.json({
        models: result.models.map(model => ({
          ...model,
          recommended: false,
          reason: '',
        })),
        source: result.source,
        elapsedMs: result.elapsedMs,
      });
    } catch {
      res.json({ models: [], source: 'openai', elapsedMs: 0 });
    }
  }),
);

router.post(
  '/ai-models',
  enforceRateLimit,
  asyncWrap(async (req, res) => {
    const saved = loadAiConfig();
    const engine = req.body?.engine === 'vision' ? 'vision' : 'fill';
    const savedEngine = engine === 'vision' ? saved.visionEngine : saved.fillEngine;
    const endpoint = String(req.body?.endpoint || '');
    if (!endpoint) throw new AppError(400, 'INVALID_PARAMS', '请填写 API 地址');
    const apiKey = resolveSecretForEndpoint(
      endpoint,
      req.body?.apiKey,
      savedEngine.endpoint,
      savedEngine.apiKey,
    );
    try {
      const result = await fetchModelList({ endpoint, apiKey });
      const key = normalizeServiceBase(endpoint);
      const catalog = mergeCatalog(savedEngine.catalogs[key], result.models, result.source);
      res.json({ ...result, catalog });
    } catch (error: any) {
      const info = classifyEngineError(error, { status: error?.status });
      res.status(400).json({ success: false, message: info.message, error: info });
    }
  }),
);

router.get(
  '/ai-config',
  asyncWrap(async (_req, res) => {
    res.json(toPublicAiConfig(loadAiConfig()));
  }),
);

router.put(
  '/ai-config',
  asyncWrap(async (req, res) => {
    const saved = loadAiConfig();
    const next = applyAiConfigPatch(saved, req.body || {});
    saveAiConfig(next);
    resetEngine();
    res.json(toPublicAiConfig(next));
  }),
);

router.post(
  '/ai-connection-test',
  enforceRateLimit,
  asyncWrap(async (req, res) => {
    const saved = loadAiConfig();
    const engine = req.body?.engine === 'vision' ? 'vision' : 'fill';
    const savedEngine = engine === 'vision' ? saved.visionEngine : saved.fillEngine;
    const endpoint = String(req.body?.endpoint || '');
    if (!endpoint) throw new AppError(400, 'INVALID_PARAMS', '请填写 API 地址');
    const apiKey = resolveSecretForEndpoint(
      endpoint,
      req.body?.apiKey,
      savedEngine.endpoint,
      savedEngine.apiKey,
    );
    const result = await testConnection({
      endpoint,
      apiKey,
      model: req.body?.model,
    });

    const failed = result.steps.find(step => !step.ok);
    addTestHistory(newHistoryEntry({
      type: 'connection',
      endpoint: normalizeServiceBase(endpoint),
      success: result.success,
      elapsedMs: result.steps.reduce((sum, step) => sum + step.elapsedMs, 0),
      fields: { steps: result.steps },
      error: failed?.error,
    }));

    res.json(result);
  }),
);

router.post(
  '/ai-test/fill',
  enforceRateLimit,
  asyncWrap(async (req, res) => {
    const saved = loadAiConfig();
    const endpoint = String(req.body?.endpoint || saved.fillEngine.endpoint);
    const apiKey = resolveSecretForEndpoint(
      endpoint,
      req.body?.apiKey,
      saved.fillEngine.endpoint,
      saved.fillEngine.apiKey,
    );
    const config: AiConfig = {
      ...saved,
      fillEngine: {
        ...saved.fillEngine,
        endpoint: normalizeServiceBase(endpoint),
        apiKey,
        model: String(req.body?.model || saved.fillEngine.model),
      },
    };

    const start = Date.now();
    try {
      const engine = getSmartFillEngine(config);
      if (!engine) throw new Error('智能填单引擎未启用');
      const items = await engine.parseFromText('测试：打车50元');
      const success = items.length > 0;
      const message = success
        ? `文字识别成功，解析到 ${items.length} 条费用`
        : '模型响应但未解析到结构化数据';
      const elapsedMs = Date.now() - start;
      addTestHistory(newHistoryEntry({
        type: 'fill',
        endpoint: config.fillEngine.endpoint,
        success,
        elapsedMs,
        fields: { itemCount: items.length },
      }));
      res.json({ success, message, elapsedMs, items });
    } catch (error: any) {
      const info = classifyEngineError(error);
      const elapsedMs = Date.now() - start;
      addTestHistory(newHistoryEntry({
        type: 'fill',
        endpoint: config.fillEngine.endpoint,
        success: false,
        elapsedMs,
        error: info,
      }));
      res.json({ success: false, message: info.message, elapsedMs, error: info });
    }
  }),
);

router.post(
  '/ai-test/vision',
  enforceRateLimit,
  asyncWrap(async (req, res) => {
    const saved = loadAiConfig();
    const endpoint = normalizeServiceBase(String(req.body?.endpoint || saved.visionEngine.endpoint));
    const apiKey = resolveSecretForEndpoint(
      endpoint,
      req.body?.apiKey,
      saved.visionEngine.endpoint,
      saved.visionEngine.apiKey,
    );
    const config: AiConfig = {
      ...saved,
      visionEngine: {
        ...saved.visionEngine,
        endpoint,
        apiKey,
        model: String(req.body?.model || saved.visionEngine.model),
      },
    };

    const start = Date.now();
    try {
      const issue = visionEngineIssue(config);
      if (issue === 'disabled') {
        throw new Error('截图识别视觉模型未启用，请勾选「启用」后重试');
      }
      if (issue === 'missing_endpoint') {
        throw new Error('请先填写截图识别视觉模型的 API 地址');
      }
      if (issue === 'missing_model') {
        throw new Error('请先选择截图识别视觉模型');
      }
      if (!existsSync(SAMPLE_VISION_PATH)) {
        throw new AppError(400, 'SAMPLE_MISSING', '内置截图样例不存在');
      }
      const image = readFileSync(SAMPLE_VISION_PATH).toString('base64');
      const engine = getSmartFillVisionEngine(config);
      if (!engine) throw new Error('截图识别视觉模型未配置完整');
      const items = await engine.parseFromImage(image);
      const success = items.length > 0;
      const message = success
        ? `视觉模型识别成功，解析到 ${items.length} 条费用`
        : '模型响应但未解析到结构化数据';
      const elapsedMs = Date.now() - start;
      addTestHistory(newHistoryEntry({
        type: 'fill',
        endpoint,
        success,
        elapsedMs,
        fields: { itemCount: items.length },
      }));
      res.json({ success, message, elapsedMs, items });
    } catch (error: any) {
      const info = classifyEngineError(error);
      const elapsedMs = Date.now() - start;
      addTestHistory(newHistoryEntry({
        type: 'fill',
        endpoint,
        success: false,
        elapsedMs,
        error: info,
      }));
      res.json({ success: false, message: info.message, elapsedMs, error: info });
    }
  }),
);

router.post(
  '/ai-test/ocr',
  enforceRateLimit,
  uploadEngineSample.single('file'),
  uploadErrorHandler,
  asyncWrap(async (req, res) => {
    const saved = loadAiConfig();
    const requestedProvider = String(req.body?.provider || '');
    const provider = requestedProvider === 'mineru'
      || requestedProvider === 'paddle'
      || requestedProvider === 'vision'
      ? (requestedProvider as AiConfig['ocrEngine']['provider'])
      : saved.ocrEngine.provider;
    const mineruEndpoint = normalizeServiceBase(String(req.body?.mineruEndpoint || saved.ocrEngine.mineruEndpoint));
    const paddleEndpoint = normalizeServiceBase(String(req.body?.paddleEndpoint || saved.ocrEngine.paddleEndpoint));
    const visionEndpoint = normalizeServiceBase(String(req.body?.visionEndpoint || saved.ocrEngine.visionEndpoint));
    const mineruToken = resolveSecretForEndpoint(
      mineruEndpoint,
      req.body?.mineruToken,
      saved.ocrEngine.mineruEndpoint,
      saved.ocrEngine.mineruToken,
    );
    const visionApiKey = resolveSecretForEndpoint(
      visionEndpoint,
      req.body?.visionApiKey,
      saved.ocrEngine.visionEndpoint,
      saved.ocrEngine.visionApiKey,
    );

    const config: AiConfig = {
      ...saved,
      ocrEngine: {
        ...saved.ocrEngine,
        provider,
        mineruEndpoint,
        mineruToken,
        paddleEndpoint,
        visionEndpoint,
        visionModel: String(req.body?.visionModel || saved.ocrEngine.visionModel),
        visionApiKey,
      },
    };

    let buffer: Buffer;
    let fileName: string;
    if (req.file) {
      const dot = req.file.originalname.lastIndexOf('.');
      const ext = dot >= 0 ? req.file.originalname.slice(dot + 1).toLowerCase() : '';
      if (!hasValidSampleSignature(req.file.buffer, ext)) {
        throw new AppError(400, 'INVALID_FILE_CONTENT', '样例文件内容与扩展名不匹配');
      }
      buffer = req.file.buffer;
      fileName = `sample.${ext || 'pdf'}`;
    } else {
      if (!existsSync(SAMPLE_INVOICE_PATH)) {
        throw new AppError(400, 'SAMPLE_MISSING', '内置样例发票不存在，请上传样例文件');
      }
      buffer = readFileSync(SAMPLE_INVOICE_PATH);
      fileName = 'sample.pdf';
    }

    const endpoint = provider === 'mineru' ? mineruEndpoint : provider === 'paddle' ? paddleEndpoint : visionEndpoint;
    const start = Date.now();
    try {
      const engine = createOCREngine(config);
      if (!engine) throw new Error('发票 OCR 引擎未启用');
      const result = await engine.parseInvoice(buffer, fileName);
      const fields = {
        invoiceNo: result.invoiceNo,
        amount: result.amount,
        totalAmount: result.totalAmount,
        invoiceDate: result.invoiceDate,
        sellerName: result.sellerName,
        buyerName: result.buyerName,
        taxAmount: result.taxAmount,
      };
      const success = !!(fields.invoiceNo || fields.totalAmount || fields.amount);
      const error = success
        ? undefined
        : classifyEngineError(new Error('未识别到发票信息'));
      const elapsedMs = Date.now() - start;
      addTestHistory(newHistoryEntry({
        type: 'ocr',
        provider,
        endpoint,
        success,
        elapsedMs,
        fields,
        error,
        rawText: result.rawText,
      }));
      res.json({
        success,
        elapsedMs,
        provider,
        endpoint: sanitizeEndpoint(endpoint) || endpoint,
        fields,
        rawText: (result.rawText || '').slice(0, 5000),
        error: error || null,
      });
    } catch (error: any) {
      const info = classifyEngineError(error, { status: error?.status });
      const elapsedMs = Date.now() - start;
      addTestHistory(newHistoryEntry({
        type: 'ocr',
        provider,
        endpoint,
        success: false,
        elapsedMs,
        error: info,
      }));
      res.json({
        success: false,
        elapsedMs,
        provider,
        endpoint: sanitizeEndpoint(endpoint) || endpoint,
        fields: {},
        rawText: '',
        error: info,
      });
    }
  }),
);

router.get(
  '/ai-test-history',
  asyncWrap(async (req, res) => {
    const type = typeof req.query.type === 'string' ? req.query.type : '';
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 50) : 10;
    const entries = loadTestHistory()
      .filter(entry => !type || entry.type === type)
      .slice(0, limit);
    res.json(entries);
  }),
);

router.delete(
  '/ai-test-history',
  asyncWrap(async (_req, res) => {
    clearTestHistory();
    res.json({ message: '测试历史已清空' });
  }),
);

router.post(
  '/ai-test',
  asyncWrap(async (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkRateLimit(clientIp)) {
      throw new AppError(429, 'RATE_LIMITED', '请求过于频繁，请稍后重试');
    }

    const { type } = req.body;
    const config = loadAiConfig();
    const fillCfg = config.fillEngine;
    const ocrCfg = config.ocrEngine;

    let result: string;
    let success = false;
    try {
      const start = Date.now();

      if (type === 'text') {
        const engine = getSmartFillEngine(config);
        if (!engine) {
          result = '智能填单引擎未启用';
        } else {
          const items = await engine.parseFromText('测试：打车50元');
          const elapsed = Date.now() - start;
          if (items.length > 0) {
            result = `文字识别成功（${elapsed}ms），解析到 ${items.length} 条费用`;
            success = true;
          } else {
            result = `模型响应但未解析到结构化数据（${elapsed}ms）`;
          }
        }
      } else if (type === 'ocr') {
        const pdfPath = SAMPLE_INVOICE_PATH;
        if (!existsSync(pdfPath)) {
          result = `发票样例文件不存在: ${pdfPath}`;
        } else {
          const engine = createOCREngine(config);
          if (!engine) {
            result = '发票 OCR 引擎未启用';
          } else {
            const pdfBuffer = readFileSync(pdfPath);
            const label = ocrCfg.provider === 'mineru' ? 'MinerU' : ocrCfg.provider === 'paddle' ? 'PaddleOCR' : '视觉模型';
            const ocrResult = await engine.parseInvoice(pdfBuffer, 'sample.pdf');
            result = formatOcrResult(ocrResult, Date.now() - start, label);
            success = !!(ocrResult.invoiceNo || ocrResult.totalAmount || ocrResult.amount);
          }
        }
      } else {
        result = '不支持的测试类型';
      }
    } catch (e: any) {
      result = `连接失败: ${e.message}`;
    }

    res.json({ success, message: result });
  })
);

function formatOcrResult(r: any, elapsed: number, engine: string): string {
  if (r.invoiceNo || r.amount) {
    return `${engine}识别成功（${elapsed}ms）：发票号 ${r.invoiceNo || 'N/A'}，金额 ${r.amount || r.totalAmount || 'N/A'}`;
  }
  return `${engine}接口连通（${elapsed}ms），但未识别到发票信息`;
}

function mapUserRow(row: any) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email ?? undefined,
    department: row.department,
    departmentId: row.department_id ?? undefined,
    approverDepartments: row.approver_departments ?? [],
    role: row.role,
    parentId: row.parent_id ?? undefined,
    status: row.status,
    deletedAt: row.deleted_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ========== 推理规则管理 ==========

const RULE_SEVERITIES = new Set(['info', 'warning', 'error']);

function normalizeConstructQuery(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

async function validateConstructQuery(value: unknown): Promise<string | null> {
  const query = normalizeConstructQuery(value);
  if (!query) return null;
  const { assertConstructQuery } = await import('@sse/ontology');
  try {
    assertConstructQuery(query);
  } catch (err: any) {
    throw new AppError(400, 'INVALID_PARAMS', `CONSTRUCT 规则无效：${err?.message || err}`);
  }
  return query;
}

function normalizeSeverity(value: unknown): string {
  return typeof value === 'string' && RULE_SEVERITIES.has(value) ? value : 'info';
}

function normalizeLegacyConditions(value: unknown): any[] {
  return Array.isArray(value) ? value : [];
}

function normalizeLegacyConclusion(value: unknown): any {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value
    : { subject: '', predicate: '', object: '' };
}

router.get('/reasoning-rules', asyncWrap(async (_req, res) => {
  const { PgReasoningRuleRepo } = await import('@sse/db');
  const rules = await new PgReasoningRuleRepo().findAll();
  res.json(rules);
}));

router.post('/reasoning-rules/preview', asyncWrap(async (req, res) => {
  const constructQuery = await validateConstructQuery(
    req.body?.constructQuery ?? req.body?.construct_query,
  );
  if (!constructQuery) throw new AppError(400, 'INVALID_PARAMS', '请提供 CONSTRUCT 查询');
  const { getGraphStore } = await import('@sse/ontology');
  let store: ReturnType<typeof getGraphStore>;
  try {
    store = getGraphStore();
  } catch {
    throw new AppError(503, 'ONTOLOGY_V2_UNAVAILABLE', '本体图尚未初始化，需要 ONTOLOGY_V2=on|shadow');
  }
  const timeoutMs = Math.min(Math.max(Number(req.body?.timeoutMs) || 5000, 1000), 15000);
  const result = await store.query(constructQuery, { timeoutMs });
  if (result.kind !== 'construct') {
    throw new AppError(400, 'INVALID_PARAMS', '不是 CONSTRUCT 查询');
  }
  const sample = result.quads.slice(0, 20).map((q: any) => ({
    subject: q.subject,
    predicate: q.predicate,
    object: q.object,
    objectType: q.objectType,
    datatype: q.datatype,
    language: q.language,
  }));
  res.json({ count: result.quads.length, sample });
}));

router.post('/reasoning-rules', asyncWrap(async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name) throw new AppError(400, 'INVALID_PARAMS', '名称不能为空');
  const constructQuery = await validateConstructQuery(
    req.body?.constructQuery ?? req.body?.construct_query,
  );
  const conditions = normalizeLegacyConditions(req.body?.conditions);
  if (!constructQuery && conditions.length === 0) {
    throw new AppError(400, 'INVALID_PARAMS', '请提供 CONSTRUCT 查询或旧版条件');
  }
  const { PgReasoningRuleRepo } = await import('@sse/db');
  const rule = await new PgReasoningRuleRepo().create({
    name,
    description: typeof req.body?.description === 'string' ? req.body.description : undefined,
    conditions,
    conclusion: normalizeLegacyConclusion(req.body?.conclusion),
    priority: Number.isFinite(Number(req.body?.priority)) ? Number(req.body.priority) : 0,
    isActive: req.body?.isActive ?? true,
    constructQuery,
    severity: normalizeSeverity(req.body?.severity),
    message: typeof req.body?.message === 'string' && req.body.message.trim() !== ''
      ? req.body.message
      : null,
  } as any);
  res.status(201).json(rule);
}));

router.put('/reasoning-rules/:id', asyncWrap(async (req, res) => {
  const { PgReasoningRuleRepo } = await import('@sse/db');
  const body = req.body ?? {};
  const patch: Record<string, any> = { ...body };
  if (body.construct_query !== undefined && body.constructQuery === undefined) {
    patch.constructQuery = body.construct_query;
  }
  if ('constructQuery' in patch) {
    patch.constructQuery = await validateConstructQuery(patch.constructQuery);
  }
  if (patch.severity !== undefined) patch.severity = normalizeSeverity(patch.severity);
  if (patch.message !== undefined) {
    patch.message = typeof patch.message === 'string' && patch.message.trim() !== ''
      ? patch.message
      : null;
  }
  if (patch.conditions !== undefined) patch.conditions = normalizeLegacyConditions(patch.conditions);
  if (patch.conclusion !== undefined) patch.conclusion = normalizeLegacyConclusion(patch.conclusion);
  await new PgReasoningRuleRepo().update(req.params.id, patch);
  res.json({ message: '更新成功' });
}));

router.delete('/reasoning-rules/:id', asyncWrap(async (req, res) => {
  const { PgReasoningRuleRepo } = await import('@sse/db');
  await new PgReasoningRuleRepo().delete(req.params.id);
  res.json({ message: '已删除' });
}));

// ========== MCP API Key 管理 ==========

const MCP_KEY_SELECT = `SELECT k.id, k.name, k.user_id, u.name AS user_name, u.role AS user_role,
       k.is_active, k.expires_at, k.last_used_at, k.revoked_at, k.created_at
  FROM mcp_api_keys k
  JOIN users u ON u.id = k.user_id`;

function mapMcpKeyRow(row: any) {
  const expired = row.expires_at ? new Date(row.expires_at).getTime() <= Date.now() : false;
  const revoked = !row.is_active || !!row.revoked_at;
  return {
    id: row.id,
    name: row.name,
    userId: row.user_id,
    userName: row.user_name,
    userRole: row.user_role,
    status: revoked ? 'revoked' : expired ? 'expired' : 'active',
    isActive: row.is_active,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

function parseOptionalIso(value: unknown, label: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new AppError(400, 'INVALID_PARAMS', `${label} 时间格式无效`);
  }
  return new Date(value).toISOString();
}

async function loadActiveUser(userId: string) {
  const { rows } = await pool.query('SELECT id, name, role, status FROM users WHERE id = $1', [userId]);
  const user = rows[0];
  if (!user) throw new AppError(404, 'NOT_FOUND', '用户不存在');
  if (user.status !== 'active') throw new AppError(400, 'INVALID_PARAMS', '用户未启用，不能签发密钥');
  return user;
}

router.get(
  '/mcp-keys',
  asyncWrap(async (_req, res) => {
    const { rows } = await pool.query(`${MCP_KEY_SELECT} ORDER BY k.created_at DESC`);
    res.json(rows.map(mapMcpKeyRow));
  })
);

router.post(
  '/mcp-keys',
  asyncWrap(async (req, res) => {
    const userId = req.body?.userId;
    if (!userId || typeof userId !== 'string') {
      throw new AppError(400, 'INVALID_PARAMS', '请选择绑定用户');
    }
    const name =
      typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim() : 'MCP Key';
    const expiresAt = parseOptionalIso(req.body?.expiresAt, '过期时间') ?? null;
    const user = await loadActiveUser(userId);
    const plaintext = generateMcpApiKey();
    const { rows } = await pool.query(
      `INSERT INTO mcp_api_keys (key_hash, user_id, role, name, expires_at, is_active)
       VALUES ($1, $2, $3, $4, $5, true)
       RETURNING id, name, user_id, is_active, expires_at, last_used_at, revoked_at, created_at`,
      [hashMcpApiKey(plaintext), user.id, user.role, name, expiresAt]
    );
    res.status(201).json({
      ...mapMcpKeyRow({ ...rows[0], user_name: user.name, user_role: user.role }),
      key: plaintext,
    });
  })
);

router.post(
  '/mcp-keys/:id/revoke',
  asyncWrap(async (req, res) => {
    const { rows } = await pool.query(
      `UPDATE mcp_api_keys SET is_active = false, revoked_at = NOW()
        WHERE id = $1 RETURNING id`,
      [req.params.id]
    );
    if (rows.length === 0) throw new AppError(404, 'NOT_FOUND', '密钥不存在');
    res.json({ message: '已吊销' });
  })
);

router.post(
  '/mcp-keys/:id/rotate',
  asyncWrap(async (req, res) => {
    const { rows } = await pool.query(
      'SELECT id, user_id, name, expires_at FROM mcp_api_keys WHERE id = $1',
      [req.params.id]
    );
    const existing = rows[0];
    if (!existing) throw new AppError(404, 'NOT_FOUND', '密钥不存在');
    const user = await loadActiveUser(existing.user_id);
    const plaintext = generateMcpApiKey();

    const created = await withTransaction(pool, async (client) => {
      await client.query(
        'UPDATE mcp_api_keys SET is_active = false, revoked_at = NOW() WHERE id = $1',
        [existing.id]
      );
      const result = await client.query(
        `INSERT INTO mcp_api_keys (key_hash, user_id, role, name, expires_at, is_active)
         VALUES ($1, $2, $3, $4, $5, true)
         RETURNING id, name, user_id, is_active, expires_at, last_used_at, revoked_at, created_at`,
        [hashMcpApiKey(plaintext), user.id, user.role, existing.name || 'MCP Key', existing.expires_at ?? null]
      );
      return result.rows[0];
    });

    res.json({
      ...mapMcpKeyRow({ ...created, user_name: user.name, user_role: user.role }),
      key: plaintext,
    });
  })
);

router.patch(
  '/mcp-keys/:id',
  asyncWrap(async (req, res) => {
    const fields: string[] = [];
    const values: any[] = [];
    let idx = 1;
    if (req.body?.name !== undefined) {
      if (typeof req.body.name !== 'string' || !req.body.name.trim()) {
        throw new AppError(400, 'INVALID_PARAMS', '名称不能为空');
      }
      fields.push(`name = $${idx++}`);
      values.push(req.body.name.trim());
    }
    const expiresAt = parseOptionalIso(req.body?.expiresAt, '过期时间');
    if (expiresAt !== undefined) {
      fields.push(`expires_at = $${idx++}`);
      values.push(expiresAt);
    }
    if (fields.length === 0) throw new AppError(400, 'INVALID_PARAMS', '无可修改的字段');
    values.push(req.params.id);
    const { rows } = await pool.query(
      `UPDATE mcp_api_keys SET ${fields.join(', ')} WHERE id = $${idx} RETURNING id`,
      values
    );
    if (rows.length === 0) throw new AppError(404, 'NOT_FOUND', '密钥不存在');
    const detail = await pool.query(`${MCP_KEY_SELECT} WHERE k.id = $1`, [req.params.id]);
    res.json(mapMcpKeyRow(detail.rows[0]));
  })
);

async function syncUserToOntology(user: { id: string; name: string; phone: string; department: string }) {
  try {
    const { getEngine } = await import('./ontology-helpers');
    const engine = getEngine();
    const base = 'https://sse.local';
    const personUri = `${base}/person/${user.id}`;
    engine.store.addEntity(personUri, 'Person', { name: user.name, phone: user.phone, department: user.department });
    if (user.department && user.department !== '未分配') {
      const deptUri = `${base}/dept/${user.department}`;
      engine.store.addEntity(deptUri, 'Department', { name: user.department });
      engine.store.addRelation(personUri, 'sse:belongsTo', deptUri);
    }
    await engine.store.saveToDb().catch(() => {});
  } catch { /* best effort */ }
}

export { router as adminRoutes };
