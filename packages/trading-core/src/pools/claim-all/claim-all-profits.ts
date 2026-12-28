import { isAxiosError } from "axios";
import type { Config } from "../../core/config";
import { SymmApiError, SymmError } from "../../shared/errors/symm-error";
import type { ChainIdParameter, Compute } from "../../shared/types/properties";
import { resolveListingService } from "../resolve-listing";
import type { PoolClaimAllOperation } from "../types";
import { claimAllV2ClaimAllPost } from "../types/generated/listing-backend";
import { toClaimAllOperation } from "./to-claim-all-operation";

/**
 * Parameters for {@link claimAllProfits}.
 *
 * Pool listing is chain-level, so this takes only a `chainId`: the listing backend is
 * resolved from the chain. There is no pool list and no amount: the service claims
 * everything eligible at the moment it accepts the request.
 */
export type ClaimAllProfitsParameters = Compute<
  ChainIdParameter & {
    /**
     * Bearer token from `authenticateListing`; required — the endpoint is authed. Sent
     * as the `Authorization: Bearer <token>` header; a bad or expired token yields a
     * `401`.
     */
    accessToken: string;
    /**
     * The sub-account to credit the USDC to. Must be a sub-account the caller owns; the
     * service rejects any other address.
     */
    accountAddress: string;
    /**
     * A UUID that identifies this **one user confirmation**. Create it when the user
     * confirms, keep it, and send the same one when you retry after a timeout or a
     * lost response: the service then answers with the original operation instead of
     * starting a second payout. Use a new one for a new confirmation, or when the
     * account or the fee changes (the same key with other values is a `409`).
     */
    idempotencyKey: string;
    /**
     * The fee the user saw and confirmed, 18-dec bigint USD: `claimFeeUsdc` from
     * `getClaimSummary`. It is charged once for the whole payout. The service refuses
     * the claim when it is not the current fee (see `isClaimFeeChangedError`).
     */
    expectedFee: bigint;
  }
>;

/** Return type of {@link claimAllProfits}: the accepted operation with its first 100 pools. */
export type ClaimAllProfitsReturnType = PoolClaimAllOperation;

/**
 * Claim the signed-in user's rewards from **every eligible pool** with one request and
 * one payout.
 *
 * POSTs to `/v2/claim/all` with the caller's bearer token. The claim is **asynchronous**:
 * the service reserves the rewards, answers `202 Accepted` with an operation, and pays
 * later. A resolved call means the request was accepted, not that funds moved. Follow
 * the result with `getClaimAllOperation` until {@link isClaimAllSettled}, and report
 * success only on `completed` (or, for the paid pools, `partial`).
 *
 * Pools that are not eligible are returned as `skipped` with a reason. Which pools are
 * eligible can change between `getClaimSummary` and this call. After a reload, restore
 * the operation from `getClaimSummary`'s `latestOperationId`. Enigma-only.
 *
 * @param config - The SDK config.
 * @param parameters - The bearer token, the receiving sub-account, the idempotency key and the confirmed fee.
 * @returns The accepted operation: its id, status, counters and the first 100 pool results.
 * @throws {SymmApiError} `CLAIM_ALL_PROFITS_FAILED` when the request fails, with the service's status and body as-is: `400` for an account the caller does not own, `401` for a bad or expired token, `409` when the fee changed (`isClaimFeeChangedError`) or the key was used with other values, and `429` past the daily limit, with `retryAfterMs` when the service sent it.
 * @throws {SymmError} `CLAIM_ALL_PROFITS_FAILED` when a success response is not a valid operation, and `LISTING_NOT_CONFIGURED` when the chain has no listing backend.
 *
 * @example
 * ```ts
 * const summary = await getClaimSummary(config, { accessToken });
 * const idempotencyKey = crypto.randomUUID(); // once per confirmation, reused on retry
 *
 * const { operationId } = await claimAllProfits(config, {
 *   accessToken,
 *   accountAddress: "0xSubAccount…",
 *   idempotencyKey,
 *   expectedFee: summary.claimFeeUsdc,
 * });
 * ```
 */
export async function claimAllProfits(
  config: Config,
  parameters: ClaimAllProfitsParameters,
): Promise<ClaimAllProfitsReturnType> {
  const { url: baseURL } = resolveListingService(config, { chainId: parameters.chainId });

  try {
    const response = await claimAllV2ClaimAllPost(
      {
        account_address: parameters.accountAddress,
        idempotency_key: parameters.idempotencyKey,
        expected_fee: parameters.expectedFee.toString(),
      },
      { baseURL, headers: { Authorization: `Bearer ${parameters.accessToken}` } },
    );

    return toClaimAllOperation(response.data);
  } catch (err) {
    if (isAxiosError(err)) {
      throw SymmApiError.fromAxios(err, { code: "CLAIM_ALL_PROFITS_FAILED", baseURL });
    }

    throw new SymmError(
      "api",
      "CLAIM_ALL_PROFITS_FAILED",
      `Failed to claim all pool profits: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined },
    );
  }
}
