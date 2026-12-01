import { createAiRunRetention } from '../services/ai-run-retention';

describe('createAiRunRetention', () => {
  it('prunes runs older than 30 days by default', async () => {
    const pruneOlderThan = jest.fn().mockResolvedValue(7);
    const retention = createAiRunRetention({ pruneOlderThan });

    await expect(retention.runOnce()).resolves.toBe(7);
    expect(pruneOlderThan).toHaveBeenCalledWith(30);
  });

  it('honours explicit days and swallows prune errors', async () => {
    const pruneOlderThan = jest.fn().mockRejectedValue(new Error('db down'));
    const retention = createAiRunRetention({ pruneOlderThan, days: 7 });

    await expect(retention.runOnce()).resolves.toBe(0);
    expect(pruneOlderThan).toHaveBeenCalledWith(7);
  });

  it('starts and stops a single timer', () => {
    jest.useFakeTimers();
    const pruneOlderThan = jest.fn().mockResolvedValue(0);
    const retention = createAiRunRetention({
      pruneOlderThan,
      intervalMs: 1000,
    });

    retention.start();
    retention.start();
    jest.advanceTimersByTime(1000);
    expect(pruneOlderThan).toHaveBeenCalledTimes(2);

    retention.stop();
    jest.advanceTimersByTime(5000);
    expect(pruneOlderThan).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});
