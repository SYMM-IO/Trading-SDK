import { isAxiosError } from "axios";
import type { Config } from "../../core/config";
import { SymmApiError, SymmError } from "../../shared/errors/symm-error";
import type { ChainIdParameter, Compute } from "../../shared/types/properties";
import { resolveListingService } from "../resolve-listing";
import type { ListingDepositChainId, PoolRefundResult } from "../types";
import { refundV2MarketRefundPost } from "../types/generated/listing-backend";
import { toRefundRequest } from "./to-refund-request";
import { toRefundResult } from "./to-refund-result";

/**
 * Parameters for {@link refundMarket}.
 *
 * Pool listing is chain-level, so this takes only a `chainId`: the listing
 * backend is resolved from the chain. The endpoint is authed and scoped to the
 * caller — a user may only refund their own `rejected` deposits.
 */
export type RefundMarketParameters = Compute<
  ChainIdParameter & {
    /**
     * Bearer token from `authenticateListing`; required — the endpoint is authed.
     * Sent as the `Authorization: Bearer <token>` header; a bad or expired token
     * yields a `401`.
     */
    accessToken: string;
    /**
     * The market's token contract address — the id that addresses a
     * single market in the listing API. An EVM `0x…` address, or a Solana base58
     * address for a Solana-deposited listing.
     */
    marketAddress: string;
    /**
     * The chain the deposit was made on — the market's
     * {@link ListingMarket.chainId}. Routes the refund transfer.
     */
    depositChain: ListingDepositChainId;
    /**
     * Destination address the refunded deposit is sent to — an EVM `0x…`
     * address, or a Solana base58 address for a Solana-deposited listing.
     */
    recipientAddress: string;
  }
>;

/**
 * Return type of {@link refundMarket}: the accepted refund request's id. The
 * payment is sent later.
 */
export type RefundMarketReturnType = PoolRefundResult;

/**
 * Request a refund of the caller's **rejected** deposits on a market — the funds
 * the listing service received and did not accept.
 *
 * POSTs to `/v2/market/refund` with the caller's bearer token. The market can
 * have any `marketStatus`: one that was rejected and listed later still refunds
 * its old deposits. Offer it when `calculatePoolPosition`'s `refundableToken` is
 * above zero and its `refundingToken` is zero: while a refund is in progress the
 * service refuses another one with `409` / `54` ({@link isRefundInProgressError}).
 * The refund is **asynchronous**: the service answers `202 Accepted` with a
 * `refundId` and sends the payment to `recipientAddress` later. A resolved call
 * means the request was accepted, not that the funds were paid.
 *
 * The refund covers only the wallet's `rejected` deposits on the market; a new
 * listing cycle's `pending`, `success` or `transferred` deposits are never
 * refunded. Read the outcome from the deposit history: poll it while
 * `calculatePoolPosition`'s `refundingToken` is above zero, until the rows move
 * to `refund` (paid) or back to `rejected` (payment failed). The
 * `refund_completed`, `refund_failed` and `refund_manual_review` listing
 * notifications can update a view sooner, but delivery is best effort and missed
 * events are not resent. Enigma-only.
 *
 * @param config - The SDK config.
 * @param parameters - The bearer token, the market's address, its deposit chain, and the recipient.
 * @returns The accepted refund request: its `refundId`.
 * @throws {SymmApiError} `REFUND_MARKET_FAILED` when the endpoint request fails — including a `401` on a bad or expired token, and the service's rejection when there is nothing to refund (e.g. no rejected deposit, or already refunded), which surface with the service's message and status as-is. A success response
 *   without a `refund_id` also throws it, without a `status`.
 * @throws {SymmError} `LISTING_NOT_CONFIGURED` when the chain has no listing
 *   backend. Gate with `supportsListingService` to hide the refund action instead.
 *
 * @example
 * ```ts
 * const { refundId } = await refundMarket(config, {
 *   accessToken: token.accessToken,
 *   marketAddress: rejectedMarket.contractAddress,
 *   depositChain: rejectedMarket.chainId,
 *   recipientAddress: account.address,
 * });
 * ```
 */
export async function refundMarket(
  config: Config,
  parameters: RefundMarketParameters,
): Promise<RefundMarketReturnType> {
  const { url: baseURL } = resolveListingService(config, { chainId: parameters.chainId });

  try {
    const response = await refundV2MarketRefundPost(toRefundRequest(parameters), {
      baseURL,
      headers: { Authorization: `Bearer ${parameters.accessToken}` },
    });

    // Only the asynchronous contract is supported: a body without a refund id (for
    // example a synchronous `200 { tx_hash }` from a backend not yet migrated) is
    // not an accepted request.
    const refundId = (response.data as { refund_id?: unknown } | null | undefined)?.refund_id;
    if (typeof refundId !== "string" || !refundId.trim()) {
      throw new SymmError(
        "api",
        "REFUND_MARKET_FAILED",
        "Failed to refund market deposit: the listing service returned no refund_id",
      );
    }
    return toRefundResult(response.data);
  } catch (err) {
    if (err instanceof SymmError) throw err;

    if (isAxiosError(err)) {
      throw SymmApiError.fromAxios(err, { code: "REFUND_MARKET_FAILED", baseURL });
    }

    throw new SymmError(
      "api",
      "REFUND_MARKET_FAILED",
      `Failed to refund market deposit: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined },
    );
  }
}
