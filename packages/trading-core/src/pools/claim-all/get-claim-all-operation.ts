import { isAxiosError } from "axios";
import type { Config } from "../../core/config";
import { SymmApiError, SymmError } from "../../shared/errors/symm-error";
import type { ChainIdParameter, Compute } from "../../shared/types/properties";
import { resolveListingService } from "../resolve-listing";
import type { PoolClaimAllOperation } from "../types";
import { getClaimAllV2ClaimAllOperationIdGet } from "../types/generated/listing-backend";
import { toClaimAllOperation } from "./to-claim-all-operation";

/** Parameters for {@link getClaimAllOperation}. */
export type GetClaimAllOperationParameters = Compute<
  ChainIdParameter & {
    /** Bearer token from `authenticateListing`; an operation is readable only by its owner. */
    accessToken: string;
    /** Optional authenticated wallet cache scope. Supply it consistently in all private read hooks; it is not sent to the endpoint. */
    userAddress?: string;
    /** The operation's id, from `claimAllProfits` or `getClaimSummary`'s `latestOperationId`. */
    operationId: string;
    /** Row offset into the pool results. @default 0 */
    start?: number;
    /** Page size, at most 100. @default 100 */
    size?: number;
  }
>;

/** Return type of {@link getClaimAllOperation}: the operation with one page of pool results. */
export type GetClaimAllOperationReturnType = PoolClaimAllOperation;

/**
 * Read a Claim All operation: its status, the counters across all pools, and one page of
 * per-pool results.
 *
 * Read it again until {@link isClaimAllSettled}. The status and the four counters cover
 * every page, so page 0 is enough to follow progress; read the other pages to list every
 * pool when `count` is above 100. An operation whose claims are `delayed` (in manual
 * review) stays `processing` until the service resolves them. Enigma-only.
 *
 * @param config - The SDK config.
 * @param parameters - The bearer token, the operation id and paging.
 * @returns The normalized {@link PoolClaimAllOperation}.
 * @throws {SymmApiError} `FETCH_CLAIM_ALL_OPERATION_FAILED` when the request fails, including a `401` on a bad or expired token and a `404` for an operation the caller does not own.
 * @throws {SymmError} `FETCH_CLAIM_ALL_OPERATION_FAILED` when the body is not a valid operation, and `LISTING_NOT_CONFIGURED` when the chain has no listing backend.
 *
 * @example
 * ```ts
 * const operation = await getClaimAllOperation(config, { accessToken, operationId });
 * const paid = operation.items.filter((pool) => pool.status === PoolClaimAllItemStatus.COMPLETED);
 * ```
 */
export async function getClaimAllOperation(
  config: Config,
  parameters: GetClaimAllOperationParameters,
): Promise<GetClaimAllOperationReturnType> {
  const { url: baseURL } = resolveListingService(config, { chainId: parameters.chainId });
  const { start = 0, size = 100 } = parameters;

  try {
    const response = await getClaimAllV2ClaimAllOperationIdGet(
      parameters.operationId,
      { start, size },
      { baseURL, headers: { Authorization: `Bearer ${parameters.accessToken}` } },
    );

    return toClaimAllOperation(response.data);
  } catch (err) {
    if (isAxiosError(err)) {
      throw SymmApiError.fromAxios(err, { code: "FETCH_CLAIM_ALL_OPERATION_FAILED", baseURL });
    }

    throw new SymmError(
      "api",
      "FETCH_CLAIM_ALL_OPERATION_FAILED",
      `Failed to fetch the Claim All operation: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined },
    );
  }
}
