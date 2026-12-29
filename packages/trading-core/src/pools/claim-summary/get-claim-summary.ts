import { isAxiosError } from "axios";
import type { Config } from "../../core/config";
import { SymmApiError, SymmError } from "../../shared/errors/symm-error";
import type { ChainIdParameter, Compute } from "../../shared/types/properties";
import { resolveListingService } from "../resolve-listing";
import type { PoolClaimSummary } from "../types";
import { getClaimSummaryV2ClaimSummaryGet } from "../types/generated/listing-backend";
import { toClaimSummary } from "./to-claim-summary";

/**
 * Parameters for {@link getClaimSummary}.
 *
 * Pool listing is chain-level, so this takes only a `chainId`: the listing backend is
 * resolved from the chain. The endpoint is authed and scoped to the caller.
 */
export type GetClaimSummaryParameters = Compute<
  ChainIdParameter & {
    /**
     * Bearer token from `authenticateListing`; required — the endpoint is authed. Sent
     * as the `Authorization: Bearer <token>` header; a bad or expired token yields a
     * `401`.
     */
    accessToken: string;
    /** Optional authenticated wallet cache scope. Supply it consistently in all private read hooks; it is not sent to the endpoint. */
    userAddress?: string;
    /** Row offset. @default 0 */
    start?: number;
    /** Page size, at most 100. @default 100 */
    size?: number;
  }
>;

/** Return type of {@link getClaimSummary}: totals plus one page of positions. */
export type GetClaimSummaryReturnType = PoolClaimSummary;

/**
 * Fetch what the signed-in user can claim across **every** pool: the totals, the
 * current fee, and for each position whether Claim All would include it and why not.
 *
 * The service decides `eligible` and `reason`; do not work them out from a pool's
 * `claimableReward` and the claim minimum. Listed, delisted and ineligible positions
 * are all returned. The totals cover every page, so one request is enough for a
 * headline figure; page with `start` until `count` rows are read to list every pool.
 *
 * `latestOperationId` is the wallet's most recent Claim All. Pass it to
 * `getClaimAllOperation` to restore a running claim after a page reload.
 *
 * Not every deployment serves this endpoint yet. One that does not reads the path as a
 * claim id and answers `422` (or `404`): Claim All is not available there, which is not
 * the same as nothing to claim. Enigma-only.
 *
 * @param config - The SDK config.
 * @param parameters - The bearer token and paging.
 * @returns The normalized {@link PoolClaimSummary}.
 * @throws {SymmApiError} `FETCH_CLAIM_SUMMARY_FAILED` when the request fails, including a `401` on a bad or expired token and a `422` or `404` where the deployment does not serve it.
 * @throws {SymmError} `FETCH_CLAIM_SUMMARY_FAILED` when an amount is missing or malformed, and `LISTING_NOT_CONFIGURED` when the chain has no listing backend.
 *
 * @example
 * ```ts
 * const summary = await getClaimSummary(config, { accessToken: token.accessToken });
 * const eligible = summary.items.filter((pool) => pool.eligible);
 * ```
 */
export async function getClaimSummary(
  config: Config,
  parameters: GetClaimSummaryParameters,
): Promise<GetClaimSummaryReturnType> {
  const { url: baseURL } = resolveListingService(config, { chainId: parameters.chainId });
  const { start = 0, size = 100 } = parameters;

  try {
    const response = await getClaimSummaryV2ClaimSummaryGet(
      { start, size },
      { baseURL, headers: { Authorization: `Bearer ${parameters.accessToken}` } },
    );

    return toClaimSummary(response.data);
  } catch (err) {
    if (err instanceof SymmError) throw err;

    if (isAxiosError(err)) {
      throw SymmApiError.fromAxios(err, { code: "FETCH_CLAIM_SUMMARY_FAILED", baseURL });
    }

    throw new SymmError(
      "api",
      "FETCH_CLAIM_SUMMARY_FAILED",
      `Failed to fetch the claim summary: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined },
    );
  }
}
