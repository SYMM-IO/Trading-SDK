import { toListingValue } from "../markets/to-listing-market";
import type { PoolClaim, PoolClaimHistoryPage, PoolClaimStatus } from "../types";
import type { GetClaimResponseSchema, SearchClaimsResponseSchema } from "../types/generated/listing-backend";

/** The live record. Deployments that predate claim fees omit the fee and the net amount. */
type CompatibleClaim = Omit<GetClaimResponseSchema, "fee" | "net_amount"> & {
  fee?: string | null;
  net_amount?: string | null;
};

/**
 * Map one raw claim record into the SDK's {@link PoolClaim}.
 *
 * The amounts are integer strings scaled by 1e18, read with {@link toListingValue}.
 * `fee` and `net_amount` are `null` when the service does not report them.
 *
 * @param raw - One claim record from the search response.
 * @returns The normalized claim.
 */
export function toPoolClaim(raw: CompatibleClaim): PoolClaim {
  return {
    claimRequestId: raw.claim_request_id,
    walletId: raw.wallet_id,
    marketId: raw.market_id,
    accountAddress: raw.account_address,
    status: raw.status as unknown as PoolClaimStatus,
    amount: toListingValue(raw.amount) ?? 0n,
    fee: toListingValue(raw.fee),
    netAmount: toListingValue(raw.net_amount),
    transactionHash: raw.transaction_hash ?? null,
    time: raw.create_time,
  };
}

/**
 * Map the `/v2/claim/search` envelope into a {@link PoolClaimHistoryPage}.
 *
 * @param raw - The response body.
 * @returns The normalized page. `count` is the total across all pages.
 */
export function toPoolClaimHistoryPage(raw: SearchClaimsResponseSchema): PoolClaimHistoryPage {
  return {
    count: raw.total,
    items: (raw.data ?? []).map(toPoolClaim),
  };
}
