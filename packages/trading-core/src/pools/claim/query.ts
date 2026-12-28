import type { Config } from "../../core/config";
import { claimProfit, type ClaimProfitParameters, type ClaimProfitReturnType } from "./claim-profit";

/**
 * Build TanStack Mutation options for {@link claimProfit}. Modeled as a mutation
 * (not a query): it starts a payout, so it is a one-shot write, not cached data. It
 * resolves once the claim is accepted; the payment follows later.
 *
 * @param config - The SDK config.
 * @returns Options to pass to `useMutation`.
 *
 * @example
 * ```ts
 * const { mutateAsync } = useMutation(claimProfitMutationOptions(config));
 * const receipt = await mutateAsync({
 *   accessToken: token.accessToken,
 *   tokenContractAddress: "0xToken…",
 *   depositChain: market.chainId,
 *   accountAddress: "0xSubAccount…",
 *   amount: profit.claimableReward,
 *   expectedFee: listingConfig.claimFeeUsdc, // the fee the user confirmed
 *   idempotencyKey, // created when the user confirmed, and sent again on a retry
 * });
 * ```
 */
export function claimProfitMutationOptions(config: Config) {
  return {
    mutationKey: ["claimProfit"] as const,
    mutationFn: (variables: ClaimProfitParameters): Promise<ClaimProfitReturnType> => claimProfit(config, variables),
  };
}
