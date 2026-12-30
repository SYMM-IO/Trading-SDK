"use client";

import {
  approveOperationalFeeMutationOptions,
  getOperationalFeeAllowanceQueryKey,
  type ApproveOperationalFeeParameters,
} from "@symmio/trading-core";
import { useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { useAutomaticTimelock } from "../account-layer/use-automatic-timelock";
import { normalizeProtectedWriteError } from "../errors/normalize-protected-write-error";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";
import { resolveWriteResult } from "../transactions/resolve-write-result";
import { useWriteMutation } from "../transactions/use-write-mutation";
import type { AutomaticTimelockWriteParameters, WriteResult } from "../transactions/write-types";
import { predicateMatch } from "../utils/predicate-match";

/** Parameters for {@link useApproveOperationalFee}. */
export type UseApproveOperationalFeeParameters = AutomaticTimelockWriteParameters;

/** Mutation variables of {@link useApproveOperationalFee}: the core action's parameters. */
export type ApproveOperationalFeeVariables = ApproveOperationalFeeParameters;

/** Result of {@link useApproveOperationalFee}. */
export type ApproveOperationalFeeResult = WriteResult;

/** Return type of {@link useApproveOperationalFee}. */
export type UseApproveOperationalFeeReturnType = UseMutationResult<
  ApproveOperationalFeeResult,
  SymmioRequestError,
  ApproveOperationalFeeVariables
>;

/**
 * Approve operational-fee allowances for the gasless fee charger, as the
 * paying sub-account (via the AccountLayer `_call` proxy).
 *
 * Grant the allowance **before** relying on gasless execution. This is a
 * normal on-chain write — pass `gasless: true` in the variables to relay the
 * approval itself once gasless execution is active. On success the allowance
 * read is invalidated after the receipt, so `useOperationalFeeAllowance` reads
 * the new value back.
 *
 * `amounts` are **18-decimal Core units**, not the collateral token's decimals,
 * and each one replaces the current allowance. Approve a bounded budget rather
 * than `maxUint256`. Approving does not add balance: the fee is still drawn
 * from the payer's Core balance.
 *
 * @example
 * ```tsx
 * import { parseUnits } from "viem";
 *
 * const approve = useApproveOperationalFee();
 * // A bounded fee budget of 5 collateral tokens, in 18-decimal Core units.
 * approve.mutate({ account: subAccount, amounts: [parseUnits("5", 18)] });
 * ```
 */
export function useApproveOperationalFee(
  parameters: UseApproveOperationalFeeParameters = {},
): UseApproveOperationalFeeReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const queryClient = useQueryClient();
  const automaticTimelock = useAutomaticTimelock(config, parameters.automaticTimelock);

  const base = approveOperationalFeeMutationOptions(config);

  return useWriteMutation<ApproveOperationalFeeResult, ApproveOperationalFeeVariables>({
    ...base,
    mutationFn: async (variables) => {
      let authorization = variables.timelock;
      try {
        const resolvedChainId = variables.chainId ?? chainId;
        authorization = await automaticTimelock(variables, {
          account: variables.account,
          chainId: resolvedChainId,
          functionName: "approveOperationalFeeWithMultiplier",
          explicit: authorization,
        });
        const hash = await base.mutationFn({
          ...variables,
          chainId: resolvedChainId,
          ...(authorization ? { timelock: authorization } : {}),
        });
        const result = resolveWriteResult(config, hash, {
          chainId: resolvedChainId,
          waitForReceipt: parameters.waitForReceipt,
          confirmations: parameters.confirmations,
        });
        const settled = await result;
        automaticTimelock.finish(variables, settled);
        return settled;
      } catch (err) {
        automaticTimelock.fail(variables, err);
        throw authorization ? normalizeProtectedWriteError(err, authorization) : normalizeSymmError(err);
      }
    },
    refresh: (_result, variables) => {
      void queryClient.invalidateQueries({
        predicate: predicateMatch(getOperationalFeeAllowanceQueryKey, { payer: variables.account }),
      });
    },
  });
}
