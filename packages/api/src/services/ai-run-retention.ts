export interface AiRunRetentionDeps {
  pruneOlderThan: (days: number) => Promise<number>;
  days?: number;
  intervalMs?: number;
  logger?: { info(obj: unknown, msg?: string): void; error(obj: unknown, msg?: string): void };
}

export interface AiRunRetention {
  days: number;
  intervalMs: number;
  runOnce(): Promise<number>;
  start(): void;
  stop(): void;
}

function envInt(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function createAiRunRetention(deps: AiRunRetentionDeps): AiRunRetention {
  const days = deps.days ?? envInt('AI_RUN_RETENTION_DAYS', 30);
  const intervalMs = deps.intervalMs ?? envInt('AI_RUN_RETENTION_INTERVAL_MS', 6 * 60 * 60 * 1000);
  let timer: NodeJS.Timeout | null = null;

  async function runOnce(): Promise<number> {
    try {
      const deleted = await deps.pruneOlderThan(days);
      deps.logger?.info({ deleted, days }, 'ai_runs_pruned');
      return deleted;
    } catch (error) {
      deps.logger?.error({ err: error }, 'ai_runs_prune_failed');
      return 0;
    }
  }

  function start(): void {
    if (timer) return;
    timer = setInterval(() => {
      void runOnce();
    }, intervalMs);
    timer.unref?.();
    void runOnce();
  }

  function stop(): void {
    if (!timer) return;
    clearInterval(timer);
    timer = null;
  }

  return { days, intervalMs, runOnce, start, stop };
}
