import type { Config } from "../../core/config";
import { formatApiErrorMessage, SymmApiError } from "../../shared/errors/symm-error";

interface Cooldown {
  until: number;
  status: number;
  statusText: string;
}

// The server limits a client and GET route, independently of draft, symbol or leverage.
const cooldowns = new WeakMap<Config, Map<string, Cooldown>>();

/** Enforce the solver's Retry-After at the transport, including each read of a funded estimate. */
export async function readWithSolverCooldown<T>(
  config: Config,
  route: string,
  request: { code: string; url?: string; read: () => Promise<T> },
): Promise<T> {
  const routes = cooldowns.get(config);
  const previous = routes?.get(route);
  if (previous) {
    const remaining = previous.until - Date.now();
    if (remaining > 0) {
      const details = {
        code: request.code,
        status: previous.status,
        statusText: previous.statusText,
        url: request.url ?? route,
        method: "GET",
      };
      throw new SymmApiError({
        ...details,
        message: formatApiErrorMessage({ ...details, message: "The solver asked to retry this read later." }),
        retryAfterMs: remaining,
      });
    }
    routes?.delete(route);
  }

  try {
    return await request.read();
  } catch (error) {
    if (
      error instanceof SymmApiError &&
      (error.status === 429 || error.status === 503) &&
      error.retryAfterMs !== null &&
      error.retryAfterMs > 0
    ) {
      const currentRoutes = cooldowns.get(config) ?? new Map<string, Cooldown>();
      const until = Date.now() + error.retryAfterMs;
      if (until > (currentRoutes.get(route)?.until ?? 0)) {
        currentRoutes.set(route, { until, status: error.status, statusText: error.statusText });
        cooldowns.set(config, currentRoutes);
      }
    }
    throw error;
  }
}
