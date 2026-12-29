import { isAxiosError } from "axios";
import type { Config } from "../../core/config";
import { SymmApiError } from "../../shared/errors/symm-error";
import type { ChainIdParameter } from "../../shared/types/properties";
import { resolveListingService } from "../resolve-listing";
import type { PoolClaim } from "../types";
import { getClaimProfitV2ClaimClaimRequestIdGet } from "../types/generated/listing-backend";
import { toPoolClaim } from "./to-pool-claim";

/** Identity and bearer token for a single accepted claim. */
export type GetPoolClaimParameters = ChainIdParameter & {
  claimRequestId: string;
  accessToken: string;
  /** Optional authenticated wallet cache scope. Supply it consistently in all private read hooks; it is not sent to the endpoint. */
  userAddress?: string;
};

/**
 * Read one claim by its id, to follow it from `processing` to its outcome or to restore it
 * after a page reload. Only the claim's owner can read it.
 *
 * @param config - The SDK config.
 * @param parameters - The claim id and the bearer token.
 * @returns The claim with its current `status`.
 * @throws {SymmApiError} `GET_POOL_CLAIM_FAILED` when the request fails, including a `404` for a claim the caller does not own.
 *
 * @example
 * ```ts
 * const claim = await getPoolClaim(config, { accessToken, claimRequestId: receipt.claimRequestId });
 * const paid = claim.status === PoolClaimStatus.COMPLETED;
 * ```
 */
export async function getPoolClaim(config: Config, parameters: GetPoolClaimParameters): Promise<PoolClaim> {
  const { url: baseURL } = resolveListingService(config, parameters);
  try {
    const { data } = await getClaimProfitV2ClaimClaimRequestIdGet(parameters.claimRequestId, {
      baseURL,
      headers: { Authorization: `Bearer ${parameters.accessToken}` },
    });
    return toPoolClaim(data);
  } catch (error) {
    if (isAxiosError(error)) throw SymmApiError.fromAxios(error, { code: "GET_POOL_CLAIM_FAILED", baseURL });
    throw error;
  }
}
