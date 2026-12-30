import { requireListingValue } from "../require-listing-value";
import type {
  ListingDepositChainId,
  PoolClaimSkipReason,
  PoolClaimStatus,
  PoolClaimSummary,
  PoolClaimSummaryItem,
} from "../types";
import type { ClaimSummaryPoolSchema, ClaimSummarySchema } from "../types/generated/listing-backend";

function money(raw: unknown, field: string): bigint {
  return requireListingValue(raw, field, "FETCH_CLAIM_SUMMARY_FAILED");
}

function toClaimSummaryItem(raw: ClaimSummaryPoolSchema): PoolClaimSummaryItem {
  return {
    walletId: raw.wallet_id,
    marketId: raw.market_id,
    tokenContractAddress: raw.token_contract_address,
    tokenTicker: raw.token_ticker,
    depositChain: raw.deposit_chain as ListingDepositChainId,
    claimRequestId: raw.claim_request_id ?? null,
    operationId: raw.operation_id ?? null,
    claimStatus: (raw.claim_status ?? null) as unknown as PoolClaimStatus | null,
    outstandingReward: money(raw.outstanding_reward, "outstanding_reward"),
    reservedReward: money(raw.reserved_reward, "reserved_reward"),
    claimableReward: money(raw.claimable_reward, "claimable_reward"),
    eligible: raw.eligible,
    reason: (raw.reason ?? null) as unknown as PoolClaimSkipReason | null,
    fee: money(raw.fee, "fee"),
    netAmount: money(raw.net_amount, "net_amount"),
  };
}

/**
 * Map the `/v2/claim/summary` response into the SDK's {@link PoolClaimSummary}.
 *
 * Every amount is an integer string scaled by 1e18 and is read as such. A missing or
 * malformed amount throws: a claim screen must not show an unknown figure as zero.
 *
 * @param raw - The response body.
 * @returns The normalized summary. `count` is the number of positions across all pages.
 * @throws {SymmError} `FETCH_CLAIM_SUMMARY_FAILED` when an amount is missing or malformed.
 */
export function toClaimSummary(raw: ClaimSummarySchema): PoolClaimSummary {
  return {
    latestOperationId: raw.latest_operation_id ?? null,
    minimumClaimUsdc: money(raw.minimum_claim_usdc, "minimum_claim_usdc"),
    claimFeeUsdc: money(raw.claim_fee_usdc, "claim_fee_usdc"),
    totalOutstandingReward: money(raw.total_outstanding_reward, "total_outstanding_reward"),
    totalReservedReward: money(raw.total_reserved_reward, "total_reserved_reward"),
    totalClaimableReward: money(raw.total_claimable_reward, "total_claimable_reward"),
    totalEligibleReward: money(raw.total_eligible_reward, "total_eligible_reward"),
    totalFee: money(raw.total_fee, "total_fee"),
    totalNetAmount: money(raw.total_net_amount, "total_net_amount"),
    count: raw.total,
    items: (raw.items ?? []).map(toClaimSummaryItem),
  };
}
