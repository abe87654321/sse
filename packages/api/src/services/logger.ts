import pino from 'pino';
import { createRequestLogger } from './request-logger';

const defaultLevel = process.env.NODE_ENV === 'test' ? 'silent' : 'info';

export const logger = pino({
  level: process.env.LOG_LEVEL || defaultLevel,
  base: { service: 'sse-api' },
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-api-key"]',
      'req.headers["x-service-token"]',
      'req.headers["x-mdm-token"]',
      'req.headers["x-scim-token"]',
      '*.password',
      '*.token',
      '*.apiKey',
      '*.mineruToken',
    ],
    censor: '[REDACTED]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

export const requestLogger = createRequestLogger(logger);
