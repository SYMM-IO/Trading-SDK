import { isAxiosError } from "axios";
import type { Config } from "../../core/config";
import { SymmApiError } from "../../shared/errors/symm-error";
import type { ChainIdParameter } from "../../shared/types/properties";
import { toListingPercent, toListingValue } from "../markets/to-listing-market";
import { resolveListingService } from "../resolve-listing";
import { getPoolsV2PoolsGet } from "../types/generated/listing-backend";

/**
 * Inventory-backed legacy pool metric pair, at 18 decimals.
 *
 * @deprecated Use {@link getListingMarkets} and its `ListingMarket` rows instead. See {@link getPoolMarketData}.
 */
export interface PoolMarketData {
  /** The pool's TVL in USD, **not** the token's market capitalization, despite the name. */
  marketCap: bigint | null;
  /** Not reliable: the service has been observed reporting zero for pools with a non-zero APR. */
  apr: bigint | null;
}
/**
 * Deployment and exact token addresses for the legacy batch metrics read.
 *
 * @deprecated Use {@link getListingMarkets} instead. See {@link getPoolMarketData}.
 */
export type GetPoolMarketDataParameters = ChainIdParameter & { addresses: readonly string[] };

/**
 * Read the legacy pool metrics in one request, preserving address keys and unknown values.
 *
 * @deprecated Use {@link getListingMarkets} for `marketCap`, `tvl` and `apr`. This legacy endpoint reports the
 * pool's TVL as `marketCap`, and its `apr` is not reliable. It still works, and will be removed in a later major
 * release.
 */
export async function getPoolMarketData(
  config: Config,
  parameters: GetPoolMarketDataParameters,
): Promise<Record<string, PoolMarketData>> {
  const { url: baseURL } = resolveListingService(config, parameters);
  try {
    const { data } = await getPoolsV2PoolsGet({ addresses: parameters.addresses.join(",") }, { baseURL });
    return Object.fromEntries(
      Object.entries(data).map(([address, value]) => [
        address,
        { marketCap: toListingValue(value.market_cap), apr: toListingPercent(value.apr) },
      ]),
    );
  } catch (error) {
    if (isAxiosError(error)) throw SymmApiError.fromAxios(error, { code: "GET_POOL_MARKET_DATA_FAILED", baseURL });
    throw error;
  }
}
