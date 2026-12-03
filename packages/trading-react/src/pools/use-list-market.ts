"use client";

import {
  listMarketMutationOptions,
  type ConfigParameter,
  type CreatedPool,
  type ListMarketParameters,
  type ListMarketReturnType,
} from "@symmio/trading-core";
import { useMutation, useQueryClient, type QueryKey, type UseMutationResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";

/** Parameters for {@link useListMarket}: just an optional `config`. */
export type UseListMarketParameters = ConfigParameter;

/**
 * Variables for the {@link useListMarket} mutation — the same shape as core's
 * {@link ListMarketParameters}.
 *
 * `accessToken`, `tokenContractAddress`, `buyBackRatio`, `maxLeverage`, and
 * `depositChain` are required; every other field is an optional listing extra
 * (`isTax`, `userWhitelistTax`, `additionalChains`, `poolAddress`, `cexList`),
 * sent only when set. `chainId` defaults to the connected chain when omitted.
 */
export type ListMarketVariables = ListMarketParameters;

/**
 * Return type of {@link useListMarket}: the created or relisted pool on success
 * (including the deposit wallet to fund it) or a normalized error.
 */
export type UseListMarketReturnType = UseMutationResult<CreatedPool, SymmioRequestError, ListMarketVariables>;

/**
 * List a token — or relist a delisted one — with the listing backend in one call.
 *
 * The mutation POSTs the token and its pool economics to the listing service's
 * list-market route with the caller's Bearer `accessToken` (mint it with
 * {@link useAuthenticateListing}), and resolves to the accepted
 * {@link CreatedPool}. For a new token the service opens a listing; for a
 * delisted market it relists it through the same flow. Either way the result
 * carries the custodial `walletPublicKey` to send the listing deposit to, and the
 * pool stays at `WAITING_FOR_DEPOSIT` until it lands.
 *
 * On success it invalidates every mounted catalog ({@link useListingMarkets}),
 * Your Pools ({@link useUserListingMarkets}), market detail
 * ({@link useListingMarketDetail}), listing status ({@link useListingStatus})
 * and weekly limit ({@link useWeeklyListingLimit}) query — a listing adds the
 * pool and uses a weekly slot, and a relist moves the market off `DELISTED`. For
 * the listed market only, it also refreshes the mounted deposit-address
 * ({@link useDepositAddress}) and config ({@link useListingMarketConfig}) reads,
 * which failed before the listing and can now succeed.
 *
 * Required variables: `accessToken`, `tokenContractAddress`, `buyBackRatio`
 * (`0`–`100`), `maxLeverage` (`1`–`100`), and `depositChain`. The optional extras
 * are the caller's to default. Pools is **chain-level** — `mutate` /
 * `mutateAsync` reject with a normalized {@link SymmioRequestError}
 * (`LISTING_NOT_CONFIGURED`) on a chain with no listing backend. Every service
 * rejection — a bad or expired token (`401`), a market that already exists and
 * is not delisted, a relist blocked by a pending refund, fee review or paid
 * withdrawal, a failed token validation, the weekly limit — comes back as
 * `LIST_MARKET_FAILED` with the service's `status` and `responseData`; tell
 * them apart by `responseData`, not by `status` alone.
 *
 * @example
 * ```tsx
 * const list = useListMarket();
 * list.mutate({
 *   accessToken, // from useAuthenticateListing
 *   tokenContractAddress: "0xToken…",
 *   buyBackRatio: 5,
 *   maxLeverage: 20,
 *   depositChain: ListingDepositChainId.BASE,
 * });
 * // …later: send the listing deposit to `list.data?.walletPublicKey`.
 * ```
 */
export function useListMarket(parameters: UseListMarketParameters = {}): UseListMarketReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const queryClient = useQueryClient();
  const options = listMarketMutationOptions(config);

  return useMutation({
    ...options,
    mutationFn: async (variables: ListMarketVariables): Promise<ListMarketReturnType> => {
      try {
        return await options.mutationFn({ ...variables, chainId: variables.chainId ?? chainId });
      } catch (err) {
        throw normalizeSymmError(err);
      }
    },
    // Pin the deployment when the mutation starts: if the wallet switches network
    // while the request is in flight, a re-render would otherwise resolve a
    // different chain in `onSuccess` than the one the listing was sent to.
    onMutate: (variables): ListMutationStart => ({
      configKey: config.getChainConfigKey(variables.chainId ?? chainId),
    }),
    onSuccess: (_data, variables, started) => {
      // A listing joins the catalog and the caller's "Your Pools" and uses a
      // weekly slot; a relist also moves the market off DELISTED. Invalidate each
      // by key tag so every mounted view refetches, whatever its parameters.
      void queryClient.invalidateQueries({ queryKey: ["getListingMarkets"] });
      void queryClient.invalidateQueries({ queryKey: ["getUserListingMarkets"] });
      void queryClient.invalidateQueries({ queryKey: ["getListingMarketDetail"] });
      void queryClient.invalidateQueries({ queryKey: ["getListingStatus"] });
      void queryClient.invalidateQueries({ queryKey: ["getWeeklyListingLimit"] });

      // This market's deposit-address and config reads failed before the listing
      // (no market or wallet yet, or delisted) and can now succeed. Scope them to
      // this market: the service answers a deposit-address request for a
      // rejected market by retrying that market's listing, so a tag-wide refresh
      // would act on unrelated markets.
      const market: ListedMarket = {
        configKey: started.configKey,
        tokenContractAddress: variables.tokenContractAddress,
        depositChain: variables.depositChain,
      };
      void queryClient.invalidateQueries({
        predicate: (query) => isQueryForMarket(query.queryKey, "getDepositAddress", market),
      });
      void queryClient.invalidateQueries({
        predicate: (query) => isQueryForMarket(query.queryKey, "getListingMarketConfig", market),
      });
    },
  }) as UseListMarketReturnType;
}

/** What `onMutate` pins when a listing starts: the deployment it is sent to. */
interface ListMutationStart {
  configKey: string;
}

/** The market a listing just created or relisted: deployment, token and deposit chain. */
interface ListedMarket {
  configKey: string;
  tokenContractAddress: string;
  depositChain: number;
}

/**
 * Whether a cached query is the `tag` read of `market`. The token address is
 * compared the way the service compares it: an EVM (`0x…`) address ignoring
 * letter case, so a catalog's checksummed address matches a typed lowercase
 * one; a Solana address exactly, because base58 is case-sensitive.
 */
function isQueryForMarket(queryKey: QueryKey, tag: string, market: ListedMarket): boolean {
  const [keyTag, segment] = queryKey;
  if (keyTag !== tag || typeof segment !== "object" || segment === null) return false;
  if (!("configKey" in segment && "depositChain" in segment && "tokenContractAddress" in segment)) return false;
  const { configKey, depositChain, tokenContractAddress } = segment;
  return (
    configKey === market.configKey &&
    depositChain === market.depositChain &&
    typeof tokenContractAddress === "string" &&
    isSameTokenAddress(tokenContractAddress, market.tokenContractAddress)
  );
}

function isSameTokenAddress(a: string, b: string): boolean {
  return a.startsWith("0x") && b.startsWith("0x") ? a.toLowerCase() === b.toLowerCase() : a === b;
}
