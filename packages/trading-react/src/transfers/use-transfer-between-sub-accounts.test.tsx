import {
  createConfig,
  GaslessRequestStatus,
  getAccountBalanceOfQueryKey,
  getPreviewSubAccountTransferQueryKey,
  getTimelockPolicyQueryKey,
  getTransferHistoryQueryKey,
  getWithdrawableTimeQueryKey,
  SymmioSupportedChainId,
  type TimelockApprovalCapability,
  type TimelockApprovalProvider,
} from "@symmio/trading-core";
import { QueryClient } from "@tanstack/react-query";
import { waitFor } from "@testing-library/react";
import type { PublicClient } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHookWithProviders } from "../test/test-utils";

const transferBetweenSubAccounts = vi.hoisted(() => vi.fn());
const confirmGaslessRequest = vi.hoisted(() => vi.fn());
const solverInfo = vi.hoisted(() => vi.fn());
const createHttpTimelockApprovalProvider = vi.hoisted(() => vi.fn());
const previewQueryFn = vi.hoisted(() => vi.fn());

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return {
    ...actual,
    transferBetweenSubAccountsMutationOptions: () => ({
      mutationKey: ["transferBetweenSubAccounts"] as const,
      mutationFn: transferBetweenSubAccounts,
      retry: false as const,
    }),
    getSolverInfoQueryOptions: (_config: unknown, options: { chainId: number; solverId: string }) => ({
      queryKey: ["getSolverInfo", options] as const,
      queryFn: solverInfo,
    }),
    previewSubAccountTransferQueryOptions: (
      config: Parameters<typeof actual.previewSubAccountTransferQueryOptions>[0],
      options: Parameters<typeof actual.previewSubAccountTransferQueryOptions>[1],
    ) => ({ ...actual.previewSubAccountTransferQueryOptions(config, options), queryFn: () => previewQueryFn(options) }),
    createHttpTimelockApprovalProvider,
    confirmGaslessRequest,
  };
});

import { useSubAccountTransferPreview } from "./use-sub-account-transfer-preview";
import {
  useTransferBetweenSubAccounts,
  type TransferBetweenSubAccountsVariables,
} from "./use-transfer-between-sub-accounts";

const CHAIN = SymmioSupportedChainId.ARBITRUM;
const SOURCE = "0x3333333333333333333333333333333333333333" as const;
const TARGET = "0x8888888888888888888888888888888888888888" as const;
const OTHER = "0x7777777777777777777777777777777777777777" as const;
const TX_HASH = `0x${"cd".repeat(32)}` as const;
const CAPABILITY: TimelockApprovalCapability = {
  unlocker: "0x9999999999999999999999999999999999999999",
  validitySeconds: 60,
  minTimelockDelaySeconds: 600,
  requestDomain: {
    name: "SymmioTimelockApprovalRequest",
    version: "1",
    chainId: String(CHAIN),
    verifyingContract: "0x0000000000000000000000000000000000000001",
  },
};
const SOLVER_PROVIDER: TimelockApprovalProvider = { requestApproval: vi.fn() };

function buildConfig() {
  return createConfig({
    getClient: () => ({ waitForTransactionReceipt: vi.fn() }) as unknown as PublicClient,
    symmioConfig: { [CHAIN]: { addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" } } },
  });
}

const VARIABLES: TransferBetweenSubAccountsVariables = {
  chainId: CHAIN,
  source: SOURCE,
  target: TARGET,
  amount: 400n * 10n ** 18n,
};

describe("useTransferBetweenSubAccounts", () => {
  beforeEach(() => {
    transferBetweenSubAccounts.mockReset();
    confirmGaslessRequest.mockReset();
    solverInfo.mockReset();
    createHttpTimelockApprovalProvider.mockReset();
    transferBetweenSubAccounts.mockResolvedValue({ requestId: "req-transfer", status: GaslessRequestStatus.QUEUED });
    confirmGaslessRequest.mockImplementation(async (_config, parameters) => {
      const request = { requestId: "req-transfer", status: GaslessRequestStatus.SUCCEEDED, txHash: TX_HASH };
      parameters.onUpdate?.(request);
      return { request, txHash: TX_HASH };
    });
    solverInfo.mockResolvedValue({ timelockApproval: CAPABILITY });
    createHttpTimelockApprovalProvider.mockReturnValue(SOLVER_PROVIDER);
  });

  it("reads the solver's timelock capability and passes it, with a provider at the solver URL", async () => {
    const config = buildConfig();
    const { result } = renderHookWithProviders(() => useTransferBetweenSubAccounts({ config }));

    await result.current.mutateAsync({ ...VARIABLES, chainId: undefined });

    const solver = config.getSolver({ chainId: CHAIN });
    expect(createHttpTimelockApprovalProvider).toHaveBeenCalledWith({ baseUrl: solver.url });
    expect(transferBetweenSubAccounts).toHaveBeenCalledWith({
      ...VARIABLES,
      chainId: CHAIN,
      timelock: { capability: CAPABILITY, provider: SOLVER_PROVIDER },
    });
  });

  it("keeps a caller-supplied capability and provider without reading the solver", async () => {
    const config = buildConfig();
    const provider: TimelockApprovalProvider = { requestApproval: vi.fn() };
    const { result } = renderHookWithProviders(() => useTransferBetweenSubAccounts({ config }));

    await result.current.mutateAsync({ ...VARIABLES, timelock: { capability: CAPABILITY, provider } });

    expect(solverInfo).not.toHaveBeenCalled();
    expect(transferBetweenSubAccounts).toHaveBeenCalledWith(
      expect.objectContaining({ timelock: { capability: CAPABILITY, provider } }),
    );
  });

  it("still sends when the solver's /info cannot be read, leaving timelock to core", async () => {
    const config = buildConfig();
    solverInfo.mockRejectedValue(new Error("solver down"));
    const { result } = renderHookWithProviders(() => useTransferBetweenSubAccounts({ config }));

    await result.current.mutateAsync(VARIABLES);

    expect(transferBetweenSubAccounts).toHaveBeenCalledWith({ ...VARIABLES, timelock: undefined });
  });

  it("resolves after confirmation and refreshes what the transfer changed", async () => {
    const config = buildConfig();
    const queryClient = new QueryClient();
    const configKey = config.getChainConfigKey(CHAIN);
    const keys = {
      balance: getAccountBalanceOfQueryKey({ account: SOURCE, configKey }),
      preview: getPreviewSubAccountTransferQueryKey({ source: SOURCE, target: TARGET, configKey }),
      history: getTransferHistoryQueryKey({ accounts: [SOURCE, TARGET], configKey }),
      targetWithdrawable: getWithdrawableTimeQueryKey({ user: TARGET, configKey }),
      otherWithdrawable: getWithdrawableTimeQueryKey({ user: OTHER, configKey }),
    };
    for (const key of Object.values(keys)) queryClient.setQueryData(key, 1);
    const { result } = renderHookWithProviders(() => useTransferBetweenSubAccounts({ config }), { queryClient });

    const resolved = await result.current.mutateAsync(VARIABLES);

    expect(resolved.accepted.requestId).toBe("req-transfer");
    expect(resolved.confirmed?.txHash).toBe(TX_HASH);
    expect(queryClient.getQueryState(keys.balance)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.preview)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.history)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.targetWithdrawable)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.otherWithdrawable)?.isInvalidated).toBe(false);
  });

  it("passes the receiver setup and refreshes permissions after confirmation", async () => {
    const config = buildConfig();
    const queryClient = new QueryClient();
    const key = getTimelockPolicyQueryKey({ account: TARGET, configKey: config.getChainConfigKey(CHAIN) });
    queryClient.setQueryData(key, 1);
    const { result } = renderHookWithProviders(() => useTransferBetweenSubAccounts({ config }), { queryClient });
    const variables = {
      ...VARIABLES,
      targetSetup: { sessionGrant: { selectors: ["0xbd367d8e"] as const, durationSeconds: 604800 } },
    };
    await result.current.mutateAsync(variables);
    expect(transferBetweenSubAccounts).toHaveBeenCalledWith(expect.objectContaining(variables));
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
  });

  it("refreshes nothing and does not retry when the transfer fails", async () => {
    const config = buildConfig();
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: 3 } } });
    const key = getAccountBalanceOfQueryKey({ account: SOURCE, configKey: config.getChainConfigKey(CHAIN) });
    queryClient.setQueryData(key, 1);
    transferBetweenSubAccounts.mockRejectedValue(new Error("relay refused"));
    const { result } = renderHookWithProviders(() => useTransferBetweenSubAccounts({ config }), { queryClient });

    await expect(result.current.mutateAsync(VARIABLES)).rejects.toThrow();

    expect(transferBetweenSubAccounts).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
  });
});

describe("useSubAccountTransferPreview", () => {
  beforeEach(() => {
    previewQueryFn.mockReset();
    previewQueryFn.mockResolvedValue({ blockers: [] });
  });

  it("stays disabled until both accounts are picked", async () => {
    const config = buildConfig();
    const { result, rerender } = renderHookWithProviders(
      ({ target }: { target?: `0x${string}` }) => useSubAccountTransferPreview({ config, source: SOURCE, target }),
      { initialProps: {} as { target?: `0x${string}` } },
    );

    expect(result.current.fetchStatus).toBe("idle");
    expect(previewQueryFn).not.toHaveBeenCalled();

    rerender({ target: TARGET });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(previewQueryFn).toHaveBeenCalledWith(
      expect.objectContaining({ chainId: CHAIN, source: SOURCE, target: TARGET }),
    );
  });
});
