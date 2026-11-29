import { Request, Response, NextFunction } from 'express';
import { UserRole } from '@sse/shared';
import { AppError } from './error';

export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new AppError(401, 'UNAUTHORIZED', '未认证');
    }
    if (!roles.includes(req.user.role)) {
      throw new AppError(403, 'UNAUTHORIZED', '权限不足');
    }
    next();
  };
}

// The auditor role is strictly read-only. Block mutating requests before they
// reach a handler, even if that handler has no per-report write check.
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function requireWritable() {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (req.user?.role === UserRole.AUDITOR && !SAFE_METHODS.has(req.method)) {
      throw new AppError(403, 'READ_ONLY', '审计员为只读角色，不能执行修改操作');
    }
    next();
  };
}
