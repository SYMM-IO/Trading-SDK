import { isAxiosError } from "axios";
import type { Config } from "../../core/config";
import { SymmApiError, SymmError } from "../../shared/errors/symm-error";
import type { ChainIdParameter, Compute } from "../../shared/types/properties";
import { resolveListingService } from "../resolve-listing";
import type { ListingDepositChainId, PoolClaimResult } from "../types";
import { claimProfitV2ClaimPost } from "../types/generated/listing-backend";
import { toClaimRequest } from "./to-claim-request";
import { toClaimResult } from "./to-claim-result";

/**
 * Parameters for {@link claimProfit}.
 *
 * Pool listing is chain-level, so this takes only a `chainId`: the listing
 * backend is resolved from the chain. The endpoint is authed and the service needs
 * the amount, the market, the deposit chain, and the sub-account to credit.
 * `expectedFee` and `idempotencyKey` are optional only because a service that reports
 * no fee predates them.
 */
export type ClaimProfitParameters = Compute<
  ChainIdParameter & {
    /**
     * Bearer token from `authenticateListing`; required — the endpoint is authed.
     * Sent as the `Authorization: Bearer <token>` header; a bad or expired token
     * yields a `401`.
     */
    accessToken: string;
    /**
     * The pool's token contract address — the id that addresses a single market
     * in the listing API. An EVM `0x…` address, or a Solana base58 address for a
     * Solana-deposited listing.
     */
    tokenContractAddress: string;
    /**
     * The chain the pool's liquidity was deposited on — the market's
     * {@link ListingMarket.chainId}. Sent as `deposit_chain`; the service uses it
     * to route the USDC transfer.
     */
    depositChain: ListingDepositChainId;
    /**
     * The sub-account address to credit the claimed USDC to. Must be a sub-account
     * the caller owns; the service rejects an address it does not.
     */
    accountAddress: string;
    /**
     * USDC to claim, before the fee, as a raw integer at `LISTING_VALUE_DECIMALS` (18) — the same
     * scale `UserPoolProfit.claimableReward` is reported in. Must not exceed
     * `UserPoolProfit.claimableReward`; the service rejects an over-claim.
     *
     * The service rounds the amount down to six decimals, the units of USDC. It refuses the
     * claim when the result is zero, below `ListingConfig.minimumClaimUsdc`, or not above
     * `ListingConfig.claimFeeUsdc`. Check this before you offer the claim.
     */
    amount: bigint;
    /**
     * The fee the user saw and confirmed, 18-dec bigint USD:
     * `ListingConfig.claimFeeUsdc`. Send it whenever the service reports a fee; the
     * service refuses a claim that omits a positive fee or confirms an old one (see
     * `isClaimFeeChangedError`). Omit it on a service that reports none.
     */
    expectedFee?: bigint;
    /**
     * A UUID that identifies this one user confirmation. Send the same one, with the same
     * amount, account and fee, when you retry after a timeout or a lost response: the service
     * then answers with the original claim instead of a new one. With other values it refuses
     * the request (`409` / `65`). Omit it on a service that reports no `claimFeeUsdc`: it
     * predates this field.
     */
    idempotencyKey?: string;
  }
>;

/**
 * Return type of {@link claimProfit}: the accepted claim. The payout is sent later, so
 * this carries the id to follow it by, not a transaction hash.
 */
export type ClaimProfitReturnType = PoolClaimResult;

/**
 * Claim a pool's accrued LP rewards as USDC — POST an amount, the market, the
 * deposit chain, and a destination sub-account to the permissionless listing
 * service.
 *
 * POSTs to `/v2/claim` with the caller's bearer token. The claim is **asynchronous**:
 * the service reserves the rewards, answers `202 Accepted` with a
 * {@link PoolClaimResult}, and pays `accountAddress` later. A resolved call means the
 * request was accepted, not that funds moved. Follow it with `getPoolClaim` until the
 * status is `completed` or `failed`; a `failed` claim's rewards are claimable again.
 * `getUserProfit` shows the lower `claimableReward` at once, and the higher
 * `claimedReward` only after the payout.
 *
 * A wallet has one running claim per pool: another attempt is refused with `409` / `52`
 * (`isClaimInProgressError`). To claim every pool, use `claimAllProfits`: it is one
 * payout with one fee. Enigma-only.
 *
 * @param config - The SDK config.
 * @param parameters - The bearer token, USDC amount, market address, deposit chain, destination sub-account, and optionally the confirmed fee and an idempotency key.
 * @returns The accepted claim: its id, `processing` status, amount, fee and net amount.
 * @throws {SymmApiError} `CLAIM_PROFIT_FAILED` when the endpoint request fails — including a `401` on a bad or expired token, and the service's rejections (e.g. an amount above the claimable reward or below the reported claim minimum, a changed fee, or the per-day claim cap), which surface with the service's message and status as-is.
 * @throws {SymmError} `LISTING_NOT_CONFIGURED` when the chain has no listing
 *   backend. Gate with `supportsListingService` to hide the claim flow instead.
 *
 * @example
 * ```ts
 * const { claimFeeUsdc } = await getListingConfig(config); // show it to the user first
 * const receipt = await claimProfit(config, {
 *   accessToken: token.accessToken,
 *   tokenContractAddress: "0xToken…",
 *   depositChain: market.chainId,
 *   accountAddress: "0xSubAccount…",
 *   amount: profit.claimableReward, // never more than this
 *   // The fee the user confirmed, with one UUID per confirmation. A retry sends all of this again,
 *   // unchanged. Leave both out where the service reports no fee.
 *   ...(claimFeeUsdc == null ? {} : { expectedFee: claimFeeUsdc, idempotencyKey }),
 * });
 * const claim = await getPoolClaim(config, {
 *   accessToken: token.accessToken,
 *   claimRequestId: receipt.claimRequestId,
 * });
 * ```
 */
export async function claimProfit(config: Config, parameters: ClaimProfitParameters): Promise<ClaimProfitReturnType> {
  const { url: baseURL } = resolveListingService(config, { chainId: parameters.chainId });

  try {
    const response = await claimProfitV2ClaimPost(toClaimRequest(parameters), {
      baseURL,
      headers: { Authorization: `Bearer ${parameters.accessToken}` },
    });

    return toClaimResult(response.data);
  } catch (err) {
    if (err instanceof SymmError) throw err;

    if (isAxiosError(err)) {
      throw SymmApiError.fromAxios(err, { code: "CLAIM_PROFIT_FAILED", baseURL });
    }

    throw new SymmError(
      "api",
      "CLAIM_PROFIT_FAILED",
      `Failed to claim pool profit: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined },
    );
  }
}
