import express from 'express';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { AppError, errorHandler } from '../middleware/error';

it('echoes AppError details in the response', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const app = express();
  app.get('/boom', () => {
    throw new AppError(409, 'VERIFICATION_BLOCKED', 'x', {
      checks: [{ key: 'item_amount' }],
    });
  });
  app.use(errorHandler);

  const server: Server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const { port } = server.address() as AddressInfo;

  const response = await fetch(`http://127.0.0.1:${port}/boom`);

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({
    error: {
      code: 'VERIFICATION_BLOCKED',
      message: 'x',
      details: { checks: [{ key: 'item_amount' }] },
    },
  });

  await new Promise<void>((resolve) => server.close(() => resolve()));
  (console.error as jest.Mock).mockRestore();
});
