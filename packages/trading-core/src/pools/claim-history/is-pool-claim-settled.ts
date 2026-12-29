import { PoolClaimStatus, type PoolClaim } from "../types";

/**
 * Whether one pool's claim has its final result.
 *
 * Settled is not the same as paid: `failed` is settled and moved nothing. A `delayed`
 * claim is in manual review and still running, so do not claim again.
 *
 * @param claim - The claim, or anything with its `status`, such as `{ status: item.claimStatus }` for a claim summary item whose `claimStatus` is not `null`.
 * @returns `true` for `completed` and `failed`; `false` for `processing`, `delayed` and any status this SDK version does not know.
 *
 * @example
 * ```ts
 * const claim = await getPoolClaim(config, { accessToken, claimRequestId });
 * if (!isPoolClaimSettled(claim)) keepPolling();
 * ```
 */
export function isPoolClaimSettled(claim: Pick<PoolClaim, "status">): boolean {
  return claim.status === PoolClaimStatus.COMPLETED || claim.status === PoolClaimStatus.FAILED;
}
