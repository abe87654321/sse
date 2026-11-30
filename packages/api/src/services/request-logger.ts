import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';

export function createRequestLogger(base: Logger) {
  return function requestLogger(req: Request, res: Response, next: NextFunction): void {
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
      const requestId =
        (req as Request & { requestId?: string }).requestId ?? null;
      base.info(
        {
          requestId,
          method: req.method,
          path: (req.originalUrl || req.path).split('?')[0],
          status: res.statusCode,
          durationMs: Math.round(durationMs * 100) / 100,
        },
        'http_request',
      );
    });
    next();
  };
}
