import type { AgentTurn } from "@codexly/protocol";

export interface TurnIdleWatchdog {
  readonly enabled: boolean;
  readonly abortPromise?: Promise<AgentTurn>;
  reset(): void;
  clear(): void;
}

export function createTurnIdleWatchdog(params: {
  enabled: boolean;
  isRunning: () => boolean;
  hasPendingInteraction: () => boolean;
  cancelTurn: () => void;
  failTurn: (message: string) => AgentTurn | undefined;
}): TurnIdleWatchdog {
  if (!params.enabled) {
    const noop = () => undefined;
    return {
      enabled: false,
      reset: noop,
      clear: noop,
    };
  }
  const rawIdleMs = Number(process.env["CODEXLY_ACP_IDLE_TIMEOUT_MS"]);
  const idleTimeoutMs = Number.isFinite(rawIdleMs) && rawIdleMs > 0 ? rawIdleMs : 180_000;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;
  let resolveIdleAbort: ((turn: AgentTurn) => void) | undefined;
  const abortPromise = new Promise<AgentTurn>((resolve) => {
    resolveIdleAbort = resolve;
  });
  const clear = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
    if (graceTimer) {
      clearTimeout(graceTimer);
      graceTimer = undefined;
    }
  };
  const reset = () => {
    if (!params.isRunning()) return;
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!params.isRunning()) return;
      if (params.hasPendingInteraction()) {
        reset();
        return;
      }
      params.cancelTurn();
      graceTimer = setTimeout(() => {
        if (!params.isRunning()) return;
        const failed = params.failTurn("执行超过 180 秒无输出，已自动中止");
        if (failed) resolveIdleAbort?.(failed);
      }, Math.min(1500, idleTimeoutMs));
    }, idleTimeoutMs);
  };
  return { enabled: true, abortPromise, reset, clear };
}
