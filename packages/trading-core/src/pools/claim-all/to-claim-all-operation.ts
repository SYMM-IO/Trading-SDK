import { SymmError } from "../../shared/errors/symm-error";
import { requireListingValue } from "../require-listing-value";
import type {
  ListingDepositChainId,
  PoolClaimAllItem,
  PoolClaimAllItemStatus,
  PoolClaimAllOperation,
  PoolClaimAllStatus,
  PoolClaimFailureReason,
  PoolClaimSkipReason,
} from "../types";
import type { ClaimAllPoolSchema, ClaimAllResponseSchema } from "../types/generated/listing-backend";

const CODE = "INVALID_CLAIM_ALL_OPERATION";

function toClaimAllItem(raw: ClaimAllPoolSchema): PoolClaimAllItem {
  return {
    walletId: raw.wallet_id,
    marketId: raw.market_id,
    tokenContractAddress: raw.token_contract_address,
    tokenTicker: raw.token_ticker,
    depositChain: raw.deposit_chain as ListingDepositChainId,
    claimRequestId: raw.claim_request_id ?? null,
    status: raw.status as unknown as PoolClaimAllItemStatus,
    reason: (raw.reason ?? null) as unknown as PoolClaimSkipReason | PoolClaimFailureReason | null,
    amount: requireListingValue(raw.amount, "amount", CODE),
    fee: requireListingValue(raw.fee, "fee", CODE),
    netAmount: requireListingValue(raw.net_amount, "net_amount", CODE),
    transactionHash: raw.transaction_hash ?? null,
    errorCode: raw.error_code ?? null,
    errorMessage: raw.error_message ?? null,
  };
}

/**
 * Map the Claim All response (`POST /v2/claim/all` and `GET /v2/claim/all/{id}`) into the
 * SDK's {@link PoolClaimAllOperation}.
 *
 * Every amount is an integer string scaled by 1e18. A body without an operation id, or
 * with a missing or malformed amount, throws: it is not an operation a caller can follow
 * or report as paid.
 *
 * @param raw - The response body.
 * @returns The normalized operation. `count` and the four counters cover all pages.
 * @throws {SymmError} `INVALID_CLAIM_ALL_OPERATION` when the id or an amount is missing or malformed.
 */
export function toClaimAllOperation(raw: ClaimAllResponseSchema): PoolClaimAllOperation {
  if (typeof raw.operation_id !== "string" || !raw.operation_id.trim()) {
    throw new SymmError("api", CODE, "The listing service returned no operation_id");
  }

  return {
    operationId: raw.operation_id,
    payoutClaimId: raw.payout_claim_id ?? null,
    status: raw.status as unknown as PoolClaimAllStatus,
    transactionHash: raw.transaction_hash ?? null,
    accountAddress: raw.account_address,
    claimFeeUsdc: requireListingValue(raw.claim_fee_usdc, "claim_fee_usdc", CODE),
    totalFee: requireListingValue(raw.total_fee, "total_fee", CODE),
    totalNetAmount: requireListingValue(raw.total_net_amount, "total_net_amount", CODE),
    processing: raw.processing,
    succeeded: raw.succeeded,
    failed: raw.failed,
    skipped: raw.skipped,
    count: raw.total,
    time: raw.create_time,
    items: (raw.items ?? []).map(toClaimAllItem),
  };
}
