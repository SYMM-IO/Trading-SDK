import { PoolClaimAllStatus, type PoolClaimAllOperation } from "../types";

const SETTLED: ReadonlySet<PoolClaimAllStatus> = new Set([
  PoolClaimAllStatus.COMPLETED,
  PoolClaimAllStatus.PARTIAL,
  PoolClaimAllStatus.FAILED,
  PoolClaimAllStatus.SKIPPED,
]);

/**
 * Whether a Claim All operation has its final result.
 *
 * Settled is not the same as paid: `failed` and `skipped` are settled and moved
 * nothing. Only `completed` means every accepted pool was paid, and `partial` that some
 * were. An operation stays `processing` while one of its claims is `delayed`.
 *
 * @param operation - The operation, or anything with its `status`.
 * @returns `true` for `completed`, `partial`, `failed` and `skipped`; `false` for `processing` and any status this SDK version does not know.
 *
 * @example
 * ```ts
 * const operation = await getClaimAllOperation(config, { accessToken, operationId });
 * if (!isClaimAllSettled(operation)) keepPolling();
 * ```
 */
export function isClaimAllSettled(operation: Pick<PoolClaimAllOperation, "status">): boolean {
  return SETTLED.has(operation.status);
}
