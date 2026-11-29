import { Router, Request, Response, NextFunction } from 'express';
import { PgAuditRepo } from '@sse/db';
import { authMiddleware } from '@sse/auth';
import { requireRole } from '../middleware/rbac';
import { UserRole } from '@sse/shared';
import { AppError } from '../middleware/error';

const router = Router();

let auditRepo: PgAuditRepo | null = null;
function getAuditRepo(): PgAuditRepo {
  if (!auditRepo) auditRepo = new PgAuditRepo();
  return auditRepo;
}

function asyncWrap(fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function parseAuditDate(value: unknown, label: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    throw new AppError(400, 'INVALID_PARAMS', `${label} 时间格式无效`);
  }
  return value;
}

export interface AuditEventsPage {
  items: Awaited<ReturnType<PgAuditRepo['query']>>['items'];
  total: number;
  limit: number;
  offset: number;
}

export async function queryAuditEvents(req: Request): Promise<AuditEventsPage> {
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
  const offset = Math.max(Number(req.query.offset) || 0, 0);
  const stringParam = (value: unknown): string | undefined =>
    typeof value === 'string' && value !== '' ? value : undefined;

  const { items, total } = await getAuditRepo().query({
    source: stringParam(req.query.source),
    action: stringParam(req.query.action),
    actorId: stringParam(req.query.actorId),
    entityType: stringParam(req.query.entityType),
    entityId: stringParam(req.query.entityId),
    outcome: stringParam(req.query.outcome),
    from: parseAuditDate(req.query.from, 'from'),
    to: parseAuditDate(req.query.to, 'to'),
    limit,
    offset,
  });

  return { items, total, limit, offset };
}

// Dedicated read-only audit surface. Admins keep the legacy
// `/admin/audit-events` alias; auditors only ever reach this router.
router.use(authMiddleware);
router.use(requireRole(UserRole.ADMIN, UserRole.AUDITOR));

router.get(
  '/events',
  asyncWrap(async (req, res) => {
    res.json(await queryAuditEvents(req));
  })
);

export { router as auditRoutes };
