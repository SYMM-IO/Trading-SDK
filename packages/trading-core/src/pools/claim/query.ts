import type { Config } from "../../core/config";
import { claimProfit, type ClaimProfitParameters, type ClaimProfitReturnType } from "./claim-profit";

/**
 * Build TanStack Mutation options for {@link claimProfit}. Modeled as a mutation
 * (not a query): it starts a payout, so it is a one-shot write, not cached data. It
 * resolves once the claim is accepted; the payment follows later.
 *
 * Never retried on its own, whatever the query client's default is: a claim whose answer was
 * lost may have been accepted, and the refusal of a second one would hide that.
 *
 * @param config - The SDK config.
 * @returns Options to pass to `useMutation`.
 *
 * @example
 * ```ts
 * const { mutateAsync } = useMutation(claimProfitMutationOptions(config));
 * const { claimFeeUsdc } = await getListingConfig(config); // show it to the user first
 * const receipt = await mutateAsync({
 *   accessToken: token.accessToken,
 *   tokenContractAddress: "0xToken…",
 *   depositChain: market.chainId,
 *   accountAddress: "0xSubAccount…",
 *   amount: profit.claimableReward,
 *   // The fee the user confirmed, with one UUID per confirmation. A retry sends all of this again,
 *   // unchanged. Leave both out where the service reports no fee.
 *   ...(claimFeeUsdc == null ? {} : { expectedFee: claimFeeUsdc, idempotencyKey }),
 * });
 * ```
 */
export function claimProfitMutationOptions(config: Config) {
  return {
    mutationKey: ["claimProfit"] as const,
    retry: false as const,
    mutationFn: (variables: ClaimProfitParameters): Promise<ClaimProfitReturnType> => claimProfit(config, variables),
  };
}
