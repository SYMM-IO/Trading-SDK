"use client";

import {
  createHttpTimelockApprovalProvider,
  getActiveDelegationsQueryKey,
  getDelegationExpiryQueryKey,
  getIsDelegationActiveQueryKey,
  getPendingRevocationEtasQueryKey,
  getPreviewSubAccountTransferQueryKey,
  getSelectorTimelockQueryKey,
  getSolverInfoQueryOptions,
  getTimelockPolicyQueryKey,
  getTransferHistoryQueryKey,
  getWithdrawCooldownOfQueryKey,
  getWithdrawableTimeQueryKey,
  transferBetweenSubAccountsMutationOptions,
  type Config,
  type SubAccountTransferTimelock,
  type TransferBetweenSubAccountsParameters,
  type TransferBetweenSubAccountsReturnType,
} from "@symmio/trading-core";
import { useMutation, useQueryClient, type QueryClient, type UseMutationResult } from "@tanstack/react-query";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import type { GaslessRelayParameters, GaslessRelayProgress, GaslessRelayResult } from "../gasless/gasless-relay-types";
import { invalidateRelayInstantOperationsReads } from "../gasless/invalidate-relay-reads";
import { useGaslessRelayConfirmation } from "../gasless/use-gasless-relay-confirmation";
import { useSymmioChainId } from "../provider/use-symmio-chain-id";
import { useSymmioConfig } from "../provider/use-symmio-config";
import { predicateMatch } from "../utils/predicate-match";

const TRANSFER_HISTORY_TAG = getTransferHistoryQueryKey({ accounts: [] })[0];

/** Parameters for {@link useTransferBetweenSubAccounts}. */
export type UseTransferBetweenSubAccountsParameters = GaslessRelayParameters;

/** Mutation variables of {@link useTransferBetweenSubAccounts}: the core action's parameters. */
export type TransferBetweenSubAccountsVariables = TransferBetweenSubAccountsParameters;

/** What {@link useTransferBetweenSubAccounts} resolves with. */
export type TransferBetweenSubAccountsResult = GaslessRelayResult<TransferBetweenSubAccountsReturnType>;

/** Return type of {@link useTransferBetweenSubAccounts}. */
export type UseTransferBetweenSubAccountsReturnType = UseMutationResult<
  TransferBetweenSubAccountsResult,
  SymmioRequestError,
  TransferBetweenSubAccountsVariables
> & {
  /** Live relay progress — `submitting` → `queued` → `submitted` → `confirmed`. */
  relay: GaslessRelayProgress;
};

/**
 * Move free balance from one sub-account to another of the same owner as one
 * atomic gasless transaction — see `transferBetweenSubAccounts`.
 *
 * Solver approvals need no setup: when the variables carry no `timelock`
 * capability, the hook reads it from the selected solver's `/info` (cached) and
 * posts approvals to that solver. Values you pass win.
 *
 * **Resolves when the transfer has landed**, by default: after the terminal
 * `succeeded` and the receipt on your own client. It then refreshes both
 * accounts' balances, nonces and fee allowances, the transfer previews, the
 * transfer history, and the target's withdraw cooldown and withdrawable time —
 * the target's `deallocate` restarts its cooldown. Set `confirmation: "none"` to
 * resolve on acceptance and own the polling and invalidation yourself.
 *
 * Never retried: a retry would request new approvals. Resume a lost response
 * with `resubmitGaslessRequest(config, prepared.submit)`.
 *
 * @example
 * ```tsx
 * const transfer = useTransferBetweenSubAccounts();
 * await transfer.mutateAsync({ source, target, amount, from: sessionKey, idempotencyKey });
 * ```
 */
export function useTransferBetweenSubAccounts(
  parameters: UseTransferBetweenSubAccountsParameters = {},
): UseTransferBetweenSubAccountsReturnType {
  const config = useSymmioConfig(parameters);
  const chainId = useSymmioChainId();
  const queryClient = useQueryClient();
  const confirmation = useGaslessRelayConfirmation(parameters, config);

  const options = transferBetweenSubAccountsMutationOptions(config);

  const mutation = useMutation({
    ...options,
    mutationFn: async (variables: TransferBetweenSubAccountsVariables): Promise<TransferBetweenSubAccountsResult> => {
      const resolvedChainId = variables.chainId ?? chainId;
      try {
        const timelock = await resolveSolverTimelock(queryClient, config, resolvedChainId, variables.timelock);
        const accepted = await confirmation.submit(() =>
          options.mutationFn({ ...variables, chainId: resolvedChainId, timelock }),
        );
        const confirmed = await confirmation.confirm(accepted, {
          chainId: resolvedChainId,
          service: "operations",
          operationType: variables.operationType ?? "subAccountTransfer",
          invalidate: (client) =>
            invalidateSubAccountTransferReads(
              client,
              { configKey: config.getChainConfigKey(resolvedChainId) },
              variables,
            ),
        });
        return { accepted, confirmed };
      } catch (err) {
        throw normalizeSymmError(err);
      }
    },
  }) as UseMutationResult<TransferBetweenSubAccountsResult, SymmioRequestError, TransferBetweenSubAccountsVariables>;

  /** Capture the observer's own `reset` before merging, as `useRelayGaslessBatch` does. */
  const resetMutation = mutation.reset;

  return Object.assign(mutation, {
    relay: confirmation.progress,
    reset: () => {
      confirmation.reset();
      resetMutation();
    },
  });
}

/**
 * Fill the timelock capability and provider from the selected solver, through
 * the shared `/info` query cache. A solver that does not advertise approvals, or
 * an `/info` read that fails, leaves them unset: core then needs them only if a
 * step is timelocked, and reports that case itself.
 */
async function resolveSolverTimelock(
  queryClient: QueryClient,
  config: Config,
  chainId: number,
  supplied: SubAccountTransferTimelock | undefined,
): Promise<SubAccountTransferTimelock | undefined> {
  if (supplied?.capability !== undefined && supplied.provider !== undefined) return supplied;
  const chain = config.getChainConfig(chainId);
  const solver = config.getSolver({ chainId });
  if (chain.timelockSupported === false || solver.capabilities?.timelockApproval === false) return supplied;
  let capability = supplied?.capability;
  if (capability === undefined) {
    try {
      const info = await queryClient.fetchQuery({
        ...getSolverInfoQueryOptions(config, { chainId, solverId: solver.id }),
        retry: false,
      });
      capability = info.timelockApproval;
    } catch {
      return supplied;
    }
  }
  return {
    ...supplied,
    capability,
    provider: supplied?.provider ?? createHttpTimelockApprovalProvider({ baseUrl: solver.url }),
  };
}

/** Everything a landed transfer made stale. */
function invalidateSubAccountTransferReads(
  queryClient: QueryClient,
  scope: { configKey?: string },
  variables: TransferBetweenSubAccountsVariables,
): void {
  invalidateRelayInstantOperationsReads(queryClient, scope, [variables.source, variables.target]);
  void queryClient.invalidateQueries({ predicate: predicateMatch(getPreviewSubAccountTransferQueryKey, scope) });
  if (variables.targetSetup) {
    for (const key of [
      getActiveDelegationsQueryKey,
      getIsDelegationActiveQueryKey,
      getPendingRevocationEtasQueryKey,
      getDelegationExpiryQueryKey,
      getTimelockPolicyQueryKey,
      getSelectorTimelockQueryKey,
    ]) {
      void queryClient.invalidateQueries({ predicate: predicateMatch(key, scope) });
    }
  }
  /** Transfer history keys require their accounts; match every one on this config by its tag. */
  void queryClient.invalidateQueries({
    predicate: (query) => {
      const [tag, filter] = query.queryKey as readonly [unknown, { configKey?: string } | undefined];
      return tag === TRANSFER_HISTORY_TAG && (scope.configKey === undefined || filter?.configKey === scope.configKey);
    },
  });
  void queryClient.invalidateQueries({
    predicate: predicateMatch(getWithdrawableTimeQueryKey, { ...scope, user: variables.target }),
  });
  void queryClient.invalidateQueries({
    predicate: predicateMatch(getWithdrawCooldownOfQueryKey, { ...scope, user: variables.target }),
  });
}
