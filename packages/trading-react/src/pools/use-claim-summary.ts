"use client";

import {
  getClaimSummaryQueryOptions,
  type ConfigParameter,
  type GetClaimSummaryOptions,
  type GetClaimSummaryReturnType,
} from "@symmio/trading-core";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";

/** Parameters for {@link useClaimSummary}: the core query options plus an optional `config`. */
export type UseClaimSummaryParameters = GetClaimSummaryOptions & ConfigParameter;

/** Return type of {@link useClaimSummary}: totals across every pool and one page of positions. */
export type UseClaimSummaryReturnType = UseQueryResult<GetClaimSummaryReturnType, SymmioRequestError>;

/**
 * Read what the signed-in user can claim across every pool: the totals, the current fee,
 * and for each position whether Claim All would include it and why not.
 *
 * Authed and scoped to the caller: pass the Bearer `accessToken` from
 * {@link useAuthenticateListing}; the query is off while it is empty. The service decides
 * `eligible` and `reason`, so do not work them out from {@link useUserProfit}. The totals
 * cover every page; `count` is what a pager should divide.
 *
 * To restore a running claim after a page reload, pass `latestOperationId` to
 * {@link useClaimAllOperation}. The claim hooks refetch this read when a claim is accepted
 * and when it settles.
 *
 * Pass `userAddress`, the wallet that signed in for this `accessToken`, to keep wallets apart in
 * the cache. Without it, clear the previous wallet's rows yourself when another one signs in:
 * `queryClient.resetQueries({ queryKey: ["getClaimSummary"] })`, in a `useEffect` after this hook.
 * A reset reads again at once, with the token the hook has at that moment.
 *
 * A `422` or `404` means the deployment does not offer Claim All, not that there is
 * nothing to claim. Errors are normalized to {@link SymmioRequestError}.
 *
 * @example
 * ```tsx
 * const { data: summary } = useClaimSummary({ accessToken });
 * const canClaim = (summary?.totalEligibleReward ?? 0n) > 0n;
 * ```
 */
export function useClaimSummary(parameters: UseClaimSummaryParameters): UseClaimSummaryReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const options = getClaimSummaryQueryOptions(config, {
    ...parameters,
    chainId: parameters.chainId ?? chainId,
  });

  return useQuery({
    ...options,
    queryFn: async () => {
      try {
        return await options.queryFn();
      } catch (err) {
        throw normalizeSymmError(err);
      }
    },
  }) as UseClaimSummaryReturnType;
}
