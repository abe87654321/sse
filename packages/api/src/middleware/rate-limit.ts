import type { NextFunction, Request, Response } from 'express';
import { checkRateLimit, pruneRateLimitStore } from '@sse/auth';
import type { RateLimitWindow } from '@sse/auth';
import { AppError } from './error';

export interface RateLimiterOptions {
  scope: string;
  limit: number;
  windowMs: number;
  keyGenerator?: (req: Request) => string;
  skip?: (req: Request) => boolean;
  store?: Map<string, RateLimitWindow>;
  now?: () => number;
}

export function createRateLimiter(options: RateLimiterOptions) {
  const store = options.store ?? new Map<string, RateLimitWindow>();
  const keyGenerator = options.keyGenerator ?? ((req: Request) => req.ip || 'unknown');
  const now = options.now ?? Date.now;

  const pruneTimer = setInterval(
    () => pruneRateLimitStore(store, now()),
    Math.max(options.windowMs, 60_000),
  );
  pruneTimer.unref?.();

  return function rateLimiter(req: Request, res: Response, next: NextFunction): void {
    if (options.skip?.(req)) {
      next();
      return;
    }

    const current = now();
    const result = checkRateLimit(store, `${options.scope}:${keyGenerator(req)}`, {
      limit: options.limit,
      windowMs: options.windowMs,
      now: current,
    });

    res.setHeader('RateLimit-Limit', String(options.limit));
    res.setHeader('RateLimit-Remaining', String(result.remaining));
    res.setHeader('RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));

    if (!result.allowed) {
      const retryAfter = Math.max(1, Math.ceil((result.resetAt - current) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      next(new AppError(429, 'RATE_LIMITED', '请求过于频繁，请稍后重试'));
      return;
    }

    next();
  };
}
