import type { Config } from "../../core/config";

/**
 * How long a solver read made on the caller's behalf is reused, in ms.
 *
 * Applies only to slow-moving solver configuration the SDK reads **by default**
 * (the caller passed nothing): the solver's `/info` fees and the market list. A
 * value the caller passes in never touches this cache.
 */
export const SOLVER_READ_CACHE_MS = 60_000;

interface CachedRead {
  expiresAt: number;
  value: Promise<unknown>;
}

// Per config, like the solver read cooldown: no module-wide state shared between configs.
const caches = new WeakMap<Config, Map<string, CachedRead>>();

/** Options for {@link readWithSolverCache}. */
export interface SolverReadCacheOptions {
  /** Skip a cached value and read again; the new value replaces the cached one. */
  fresh?: boolean;
}

/**
 * Reuse one solver read for {@link SOLVER_READ_CACHE_MS}.
 *
 * Callers that ask while the request is still in flight share it, so a burst of
 * previews makes one request. A failed read is never kept: the next caller
 * reads again.
 *
 * @param config - The SDK config the cache is scoped to.
 * @param key - Identifies the read within the config (include the solver URL).
 * @param read - Performs the request.
 * @param options - Pass `fresh` to bypass a cached value.
 */
export async function readWithSolverCache<T>(
  config: Config,
  key: string,
  read: () => Promise<T>,
  options: SolverReadCacheOptions = {},
): Promise<T> {
  let entries = caches.get(config);
  if (!entries) {
    entries = new Map<string, CachedRead>();
    caches.set(config, entries);
  }
  const now = Date.now();
  const cached = entries.get(key);
  if (cached && cached.expiresAt > now && options.fresh !== true) return cached.value as Promise<T>;

  const value = read();
  const entry: CachedRead = { expiresAt: now + SOLVER_READ_CACHE_MS, value };
  entries.set(key, entry);
  try {
    return await value;
  } catch (error) {
    if (entries.get(key) === entry) entries.delete(key);
    throw error;
  }
}
