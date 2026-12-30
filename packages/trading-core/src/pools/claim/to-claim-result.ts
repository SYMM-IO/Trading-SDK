import { toListingValue } from "../markets/to-listing-market";
import type { PoolClaimResult, PoolClaimStatus } from "../types";
import type { ClaimProfitResponseSchema } from "../types/generated/listing-backend";

/** The live body. Deployments that predate claim fees omit the fee and the net amount. */
type CompatibleClaimResponse = Omit<ClaimProfitResponseSchema, "fee" | "net_amount" | "transaction_hash"> & {
  fee?: string | null;
  net_amount?: string | null;
  transaction_hash?: string | null;
};

/**
 * Map the `/v2/claim` response into the SDK's {@link PoolClaimResult}.
 *
 * `amount` echoes the requested reward as an integer string scaled by 1e18, the scale
 * the request was sent in, and is read with {@link toListingValue} (absent → `0n`).
 * `fee` and `net_amount` are `null` when the service does not report them, never an
 * invented zero.
 *
 * @param response - The raw `claimProfitV2ClaimPost` response body.
 * @returns The normalized receipt of the accepted claim.
 */
export function toClaimResult(response: CompatibleClaimResponse): PoolClaimResult {
  return {
    status: response.status as unknown as PoolClaimStatus,
    amountClaimed: toListingValue(response.amount) ?? 0n,
    fee: toListingValue(response.fee),
    netAmount: toListingValue(response.net_amount),
    claimRequestId: response.claim_request_id,
    transactionHash: response.transaction_hash ?? null,
  };
}
