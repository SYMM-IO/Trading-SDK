import {
  GASLESS_SESSION_KEY_SELECTORS,
  getPendingWithdrawRequestsBatchQueryKey,
  getPendingWithdrawRequestsQueryKey,
  SubAccountIsolationType,
  SymmApiError,
  symmioAbi,
  type Config,
  type GaslessWriteOptions,
  type SingleUpnlSig,
  type WithdrawReceiverPart,
} from "@symmio/trading-core";
import { QueryClient, type UseMutationResult } from "@tanstack/react-query";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { encodeFunctionData, type Address, type Hex } from "viem";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { createMockSymmioConfig, renderHookWithProviders, TEST_TX_HASH } from "../test/test-utils";
import type { WriteResult } from "./write-types";

/**
 * Every core mutation-options factory a write hook consumes, replaced by one
 * shared spy. The factory is the seam: the hook builds the core action's
 * parameters and hands them here, so the spy sees exactly what the hook chose
 * to forward — which is the whole subject of this suite.
 */
const { relayed, FACTORY_NAMES } = vi.hoisted(() => ({
  relayed: vi.fn(),
  FACTORY_NAMES: [
    "addMarginMutationOptions",
    "allocateMutationOptions",
    "approveCollateralMutationOptions",
    "approveOperationalFeeAllowanceMutationOptions",
    "approveOperationalFeeMutationOptions",
    "cancelRegistrationMutationOptions",
    "cancelTimelockOpMutationOptions",
    "clearTimelocksMutationOptions",
    "createSubAccountsMutationOptions",
    "deallocateAndInitiateWithdrawMutationOptions",
    "deallocateMutationOptions",
    "deleteSubAccountMutationOptions",
    "depositAndAllocateForAccountMutationOptions",
    "depositForAccountMutationOptions",
    "editAccountNameMutationOptions",
    "earlyWithdrawMutationOptions",
    "executeAccountCallsMutationOptions",
    "executeProtectedCallMutationOptions",
    "executeProtectedFunctionMutationOptions",
    "executeTimelockOpMutationOptions",
    "finalizeRevokeDelegationMutationOptions",
    "finalizeWithdrawRequestMutationOptions",
    "forceCancelCloseRequestMutationOptions",
    "forceCancelQuoteMutationOptions",
    "forceCloseAutoMutationOptions",
    "grantDelegationMutationOptions",
    "grantDelegationsMutationOptions",
    "initiateRevokeDelegationMutationOptions",
    "initiateWithdrawMutationOptions",
    "removeMarginMutationOptions",
    "requestCancelWithdrawMutationOptions",
    "requestToCancelCloseRequestMutationOptions",
    "requestToCancelQuoteMutationOptions",
    "requestToRegisterAffiliateMutationOptions",
    "scheduleTimelockOpMutationOptions",
    "setupTimelockPolicyMutationOptions",
    "setupTimelocksMutationOptions",
    "withdrawAutoMutationOptions",
  ] as const,
}));

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  const stubs = Object.fromEntries(
    // Keep the real retry policy and key so a wrapper dropping either is observable.
    FACTORY_NAMES.map((name) => [name, (config: Config) => ({ ...actual[name](config), mutationFn: relayed })]),
  );
  return { ...actual, ...stubs };
});

import { useAddMargin } from "../account-layer/use-add-margin";
import { useAllocate } from "../account-layer/use-allocate";
import { useCancelRegistration } from "../account-layer/use-cancel-registration";
import { useCreateSubAccounts } from "../account-layer/use-create-sub-accounts";
import { useDeallocate } from "../account-layer/use-deallocate";
import { useDeallocateAndInitiateWithdraw } from "../account-layer/use-deallocate-and-initiate-withdraw";
import { useDeleteSubAccount } from "../account-layer/use-delete-sub-account";
import { useDeposit } from "../account-layer/use-deposit";
import { useDepositAndAllocate } from "../account-layer/use-deposit-and-allocate";
import { useEditAccountName } from "../account-layer/use-edit-account-name";
import { useExecuteAccountCalls } from "../account-layer/use-execute-account-calls";
import { useProtectedFunction } from "../account-layer/use-protected-function";
import { useRemoveMargin } from "../account-layer/use-remove-margin";
import { useRequestToRegisterAffiliate } from "../account-layer/use-request-to-register-affiliate";
import {
  useCancelTimelockOp,
  useClearTimelocks,
  useExecuteTimelockOp,
  useProtectedCall,
  useScheduleTimelockOp,
  useSetupTimelocks,
} from "../account-layer/use-timelock";
import { useEarlyWithdraw, useSetupTimelockPolicy } from "../account-layer/use-timelock-policy";
import { useApproveCollateral } from "../collateral/use-approve-collateral";
import { useApproveOperationalFee } from "../gasless/use-approve-operational-fee";
import { useApproveOperationalFeeAllowance } from "../gasless/use-approve-operational-fee-allowance";
import { useFinalizeRevokeDelegation } from "../instant-layer/use-finalize-revoke-delegation";
import { useGrantDelegation } from "../instant-layer/use-grant-delegation";
import { useGrantDelegations } from "../instant-layer/use-grant-delegations";
import { useInitiateRevokeDelegation } from "../instant-layer/use-initiate-revoke-delegation";
import { useForceCancelCloseRequest } from "../quotes/use-force-cancel-close-request";
import { useForceCancelQuote } from "../quotes/use-force-cancel-quote";
import { useForceClose } from "../quotes/use-force-close";
import { useRequestToCancelCloseRequest } from "../quotes/use-request-to-cancel-close-request";
import { useRequestToCancelQuote } from "../quotes/use-request-to-cancel-quote";
import { useFinalizeWithdrawRequest } from "../withdraw/use-finalize-withdraw-request";
import { useInitiateWithdraw } from "../withdraw/use-initiate-withdraw";
import { useRequestCancelWithdraw } from "../withdraw/use-request-cancel-withdraw";
import { useWithdraw } from "../withdraw/use-withdraw";

const ACCOUNT: Address = "0xBabAD9AAA1a617886c272CEC2Ce7A132Fe2ECf29";
const VIRTUAL_ACCOUNT: Address = "0xdbe2Cd3ED29bb7bd26F25044C08E9F3Ad0a94B5B";
const AFFILIATE: Address = "0x000000000000000000000000000000000000aFF1";

/**
 * The sentinels. `from` is an address no other fixture uses, so it can only
 * arrive by being forwarded. `gasless` is a full {@link GaslessWriteOptions}
 * bag rather than `true`: a hook that forwarded only a boolean would still drop
 * `fallback` / `account` / `broadcastTimeoutMs` / `idempotencyKey`, and the
 * per-call bag is the half consumers actually reach for. (Core rejects a key
 * combined with `fallback: "wallet"`, but core is stubbed here: forwarding is
 * the only subject.)
 */
const SENTINEL_FROM: Address = "0x000000000000000000000000000000000000F00D";
const SENTINEL_GASLESS: GaslessWriteOptions = {
  enabled: true,
  fallback: "wallet",
  account: ACCOUNT,
  broadcastTimeoutMs: 5_000,
  idempotencyKey: "sentinel-action",
};

const UPNL_SIG: SingleUpnlSig = {
  reqId: "0x01",
  timestamp: 1n,
  upnl: 0n,
  gatewaySignature: "0x02",
  sigs: { signature: 1n, owner: ACCOUNT, nonce: ACCOUNT },
};

const WITHDRAW_PART: WithdrawReceiverPart = {
  id: 1n,
  amount: 1n,
  chainId: 999n,
  receiver: ACCOUNT,
  virtualProvider: "0x0000000000000000000000000000000000000000",
  expressProvider: "0x0000000000000000000000000000000000000000",
};

/**
 * One row per write hook. `useWrite` returns the mutation so the row owns its
 * hook-level parameters (only `useWithdraw` needs any), and `variables` is
 * typed against that mutation — so a row cannot drift from the hook's real
 * variables type without failing `check-types`.
 */
interface Probe<TVariables> {
  /** Path relative to `src/`, cross-checked against the discovery scan below. */
  file: string;
  name: string;
  /** Whether the core action behind this hook accepts the `gasless` parameter. */
  acceptsGasless: boolean;
  useWrite: (
    config: ReturnType<typeof createMockSymmioConfig>["config"],
  ) => UseMutationResult<WriteResult, SymmioRequestError, TVariables>;
  variables: TVariables;
}

function probe<TVariables>(row: Probe<TVariables>): Probe<never> {
  return row as unknown as Probe<never>;
}

function probeConfig(row: Probe<never>) {
  const { config, readContract } = createMockSymmioConfig();
  if (row.name === "useWithdraw") readContract.mockResolvedValue({ isolationType: SubAccountIsolationType.MARKET });
  return config;
}

const TIMELOCK = {
  capability: {
    unlocker: ACCOUNT,
    validitySeconds: 60,
    minTimelockDelaySeconds: 600,
    requestDomain: {
      name: "SymmioTimelockApprovalRequest",
      version: "1",
      chainId: 42161,
      verifyingContract: ACCOUNT,
    },
  },
  provider: {
    requestApproval: async () => {
      throw new Error("not called");
    },
  },
  deadline: 2000000000n,
} as const;

const PROBES: Probe<never>[] = [
  probe({
    file: "account-layer/use-timelock.ts",
    name: "useProtectedCall",
    acceptsGasless: true,
    useWrite: (config) => useProtectedCall({ config, waitForReceipt: false }),
    variables: {
      account: ACCOUNT,
      target: "core",
      callData: encodeFunctionData({ abi: symmioAbi, functionName: "allocate", args: [1n] }),
      timelock: TIMELOCK,
    },
  }),
  probe({
    file: "account-layer/use-timelock-policy.ts",
    name: "useSetupTimelockPolicy",
    acceptsGasless: true,
    useWrite: (config) => useSetupTimelockPolicy({ config }),
    variables: { account: ACCOUNT },
  }),
  probe({
    file: "account-layer/use-add-margin.ts",
    name: "useAddMargin",
    acceptsGasless: true,
    useWrite: (config) => useAddMargin({ config, waitForReceipt: false }),
    variables: { virtualAccount: VIRTUAL_ACCOUNT, amount: 1n },
  }),
  probe({
    file: "account-layer/use-allocate.ts",
    name: "useAllocate",
    acceptsGasless: true,
    useWrite: (config) => useAllocate({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, amount: 1n },
  }),
  probe({
    file: "account-layer/use-cancel-registration.ts",
    name: "useCancelRegistration",
    acceptsGasless: false,
    useWrite: (config) => useCancelRegistration({ config, waitForReceipt: false }),
    variables: { affiliate: AFFILIATE },
  }),
  probe({
    file: "account-layer/use-create-sub-accounts.ts",
    name: "useCreateSubAccounts",
    acceptsGasless: true,
    useWrite: (config) => useCreateSubAccounts({ config, waitForReceipt: false }),
    variables: {
      affiliate: AFFILIATE,
      accountsData: [
        {
          name: "probe",
          metadata: "0x" as Hex,
          symmioCore: ACCOUNT,
          isolationType: SubAccountIsolationType.CUSTOM,
          singleVAMode: false,
        },
      ],
    },
  }),
  probe({
    file: "account-layer/use-deallocate.ts",
    name: "useDeallocate",
    acceptsGasless: true,
    useWrite: (config) => useDeallocate({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, amount: 1n, upnlSig: UPNL_SIG },
  }),
  probe({
    file: "account-layer/use-deallocate-and-initiate-withdraw.ts",
    name: "useDeallocateAndInitiateWithdraw",
    acceptsGasless: true,
    useWrite: (config) => useDeallocateAndInitiateWithdraw({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, amount: 1n, parts: [WITHDRAW_PART], upnlSig: UPNL_SIG },
  }),
  probe({
    file: "account-layer/use-delete-sub-account.ts",
    name: "useDeleteSubAccount",
    acceptsGasless: true,
    useWrite: (config) => useDeleteSubAccount({ config, waitForReceipt: false }),
    variables: { subAccount: ACCOUNT },
  }),
  probe({
    file: "account-layer/use-deposit.ts",
    name: "useDeposit",
    acceptsGasless: true,
    useWrite: (config) => useDeposit({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, amount: 1n },
  }),
  probe({
    file: "account-layer/use-deposit-and-allocate.ts",
    name: "useDepositAndAllocate",
    acceptsGasless: true,
    useWrite: (config) => useDepositAndAllocate({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, amount: 1n },
  }),
  probe({
    file: "account-layer/use-edit-account-name.ts",
    name: "useEditAccountName",
    acceptsGasless: true,
    useWrite: (config) => useEditAccountName({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, name: "probe" },
  }),
  probe({
    file: "account-layer/use-execute-account-calls.ts",
    name: "useExecuteAccountCalls",
    acceptsGasless: true,
    useWrite: (config) => useExecuteAccountCalls({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, calls: [{ functionName: "allocate", args: [1n] }] },
  }),
  probe({
    file: "account-layer/use-protected-function.ts",
    name: "useProtectedFunction",
    acceptsGasless: true,
    useWrite: (config) => useProtectedFunction({ config, waitForReceipt: false }),
    variables: {
      account: ACCOUNT,
      target: "core",
      functionName: "allocate",
      args: [1n],
      timelock: TIMELOCK,
    },
  }),
  probe({
    file: "account-layer/use-timelock.ts",
    name: "useSetupTimelocks",
    acceptsGasless: true,
    useWrite: (config) => useSetupTimelocks({ config, waitForReceipt: false }),
    variables: {
      account: ACCOUNT,
      unlocker: VIRTUAL_ACCOUNT,
      delay: 600n,
      selectors: ["0x12345678" as Hex],
    },
  }),
  probe({
    file: "account-layer/use-timelock-policy.ts",
    name: "useEarlyWithdraw",
    acceptsGasless: true,
    useWrite: (config) => useEarlyWithdraw({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, withdrawal: { method: "withdraw", amount: 1n }, deadline: 2_000_000_000n },
  }),
  probe({
    file: "account-layer/use-timelock.ts",
    name: "useClearTimelocks",
    acceptsGasless: true,
    useWrite: (config) => useClearTimelocks({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, selectors: ["0x12345678" as Hex] },
  }),
  probe({
    file: "account-layer/use-timelock.ts",
    name: "useScheduleTimelockOp",
    acceptsGasless: true,
    useWrite: (config) => useScheduleTimelockOp({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, callData: "0x12345678" as Hex },
  }),
  probe({
    file: "account-layer/use-timelock.ts",
    name: "useCancelTimelockOp",
    acceptsGasless: true,
    useWrite: (config) => useCancelTimelockOp({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, callData: "0x12345678" as Hex },
  }),
  probe({
    file: "account-layer/use-timelock.ts",
    name: "useExecuteTimelockOp",
    acceptsGasless: true,
    useWrite: (config) => useExecuteTimelockOp({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, innerCallData: "0x12345678" as Hex, approvals: [] },
  }),
  probe({
    file: "account-layer/use-remove-margin.ts",
    name: "useRemoveMargin",
    acceptsGasless: true,
    useWrite: (config) => useRemoveMargin({ config, waitForReceipt: false }),
    variables: { virtualAccount: VIRTUAL_ACCOUNT, amount: 1n, upnlSig: UPNL_SIG },
  }),
  probe({
    file: "account-layer/use-request-to-register-affiliate.ts",
    name: "useRequestToRegisterAffiliate",
    acceptsGasless: false,
    useWrite: (config) => useRequestToRegisterAffiliate({ config, waitForReceipt: false }),
    variables: {
      registration: {
        name: "probe",
        brandColor: "#000000",
        admin: ACCOUNT,
        stakeholders: [],
        symmioShare: 0n,
        metadata: "0x" as Hex,
        legacyMultiAccounts: [],
        symmioCores: [],
      },
    },
  }),
  probe({
    file: "collateral/use-approve-collateral.ts",
    name: "useApproveCollateral",
    acceptsGasless: false,
    useWrite: (config) => useApproveCollateral({ config, waitForReceipt: false }),
    variables: { amount: 1n },
  }),
  probe({
    file: "gasless/use-approve-operational-fee.ts",
    name: "useApproveOperationalFee",
    acceptsGasless: true,
    useWrite: (config) => useApproveOperationalFee({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, amounts: [1n] },
  }),
  probe({
    file: "gasless/use-approve-operational-fee-allowance.ts",
    name: "useApproveOperationalFeeAllowance",
    acceptsGasless: true,
    useWrite: (config) => useApproveOperationalFeeAllowance({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, amounts: [1n] },
  }),
  probe({
    file: "instant-layer/use-grant-delegation.ts",
    name: "useGrantDelegation",
    acceptsGasless: true,
    useWrite: (config) => useGrantDelegation({ config, waitForReceipt: false }),
    variables: {
      account: { addr: ACCOUNT, isPartyB: false },
      delegatedSigner: VIRTUAL_ACCOUNT,
      selectors: ["0xa6d66852" as Hex],
      expiryTimestamp: 1n,
    },
  }),
  probe({
    file: "instant-layer/use-grant-delegations.ts",
    name: "useGrantDelegations",
    acceptsGasless: true,
    useWrite: (config) => useGrantDelegations({ config, waitForReceipt: false }),
    variables: {
      account: { addr: ACCOUNT, isPartyB: false },
      delegations: [{ delegatedSigner: VIRTUAL_ACCOUNT, selectors: ["0xa6d66852" as Hex], expiryTimestamp: 1n }],
    },
  }),
  probe({
    /**
     * Both revoke hooks are `acceptsGasless: false` by contract, not by
     * omission: a revocation targets the InstantLayer, and the contract accepts
     * a self-targeted operation only as a delegation grant, so it can never be
     * relayed.
     */
    file: "instant-layer/use-initiate-revoke-delegation.ts",
    name: "useInitiateRevokeDelegation",
    acceptsGasless: false,
    useWrite: (config) => useInitiateRevokeDelegation({ config, waitForReceipt: false }),
    variables: {
      account: { addr: ACCOUNT, isPartyB: false },
      delegate: VIRTUAL_ACCOUNT,
      selectors: GASLESS_SESSION_KEY_SELECTORS.slice(0, 1),
    },
  }),
  probe({
    file: "instant-layer/use-finalize-revoke-delegation.ts",
    name: "useFinalizeRevokeDelegation",
    acceptsGasless: false,
    useWrite: (config) => useFinalizeRevokeDelegation({ config, waitForReceipt: false }),
    variables: {
      account: { addr: ACCOUNT, isPartyB: false },
      delegate: VIRTUAL_ACCOUNT,
      selectors: GASLESS_SESSION_KEY_SELECTORS.slice(0, 1),
    },
  }),
  probe({
    file: "quotes/use-force-cancel-close-request.ts",
    name: "useForceCancelCloseRequest",
    acceptsGasless: true,
    useWrite: (config) => useForceCancelCloseRequest({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, quoteId: 1n },
  }),
  probe({
    file: "quotes/use-force-cancel-quote.ts",
    name: "useForceCancelQuote",
    acceptsGasless: true,
    useWrite: (config) => useForceCancelQuote({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, quoteId: 1n },
  }),
  probe({
    file: "quotes/use-force-close.ts",
    name: "useForceClose",
    acceptsGasless: true,
    useWrite: (config) => useForceClose({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, quoteId: 1n },
  }),
  probe({
    file: "quotes/use-request-to-cancel-close-request.ts",
    name: "useRequestToCancelCloseRequest",
    acceptsGasless: true,
    useWrite: (config) => useRequestToCancelCloseRequest({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, quoteId: 1n },
  }),
  probe({
    file: "quotes/use-request-to-cancel-quote.ts",
    name: "useRequestToCancelQuote",
    acceptsGasless: true,
    useWrite: (config) => useRequestToCancelQuote({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, quoteId: 1n },
  }),
  probe({
    file: "withdraw/use-finalize-withdraw-request.ts",
    name: "useFinalizeWithdrawRequest",
    acceptsGasless: true,
    useWrite: (config) => useFinalizeWithdrawRequest({ config, waitForReceipt: false }),
    variables: { user: ACCOUNT, requestId: 1n },
  }),
  probe({
    file: "withdraw/use-initiate-withdraw.ts",
    name: "useInitiateWithdraw",
    acceptsGasless: true,
    useWrite: (config) => useInitiateWithdraw({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, parts: [WITHDRAW_PART] },
  }),
  probe({
    file: "withdraw/use-request-cancel-withdraw.ts",
    name: "useRequestCancelWithdraw",
    acceptsGasless: true,
    useWrite: (config) => useRequestCancelWithdraw({ config, waitForReceipt: false }),
    variables: { account: ACCOUNT, requestId: 1n },
  }),
  probe({
    file: "withdraw/use-withdraw.ts",
    name: "useWithdraw",
    acceptsGasless: true,
    useWrite: (config) => useWithdraw({ config, account: ACCOUNT, waitForReceipt: false }),
    variables: { amount: 1n, receiver: ACCOUNT, upnlSig: UPNL_SIG },
  }),
];

describe("one write per user action even with application-wide mutation retries", () => {
  for (const row of PROBES.filter((item) => item.acceptsGasless)) {
    it(`${row.name} does not repeat a successful write to recover its missing hash`, async () => {
      const config = probeConfig(row);
      const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: 1, retryDelay: 0 } } });
      relayed.mockReset().mockRejectedValue(
        new SymmApiError({
          code: "GASLESS_SUCCEEDED_WITHOUT_TX",
          message: "The relay succeeded without a hash.",
          status: 200,
          statusText: "OK",
          url: "https://relay.test",
          method: "GET",
          responseData: { status: "succeeded", request_id: "req-1", tx_hash: null },
        }),
      );
      const { result } = renderHookWithProviders(() => row.useWrite(config), { queryClient });
      // With no caller key, running the action twice would generate two independent keys.
      await expect(
        result.current.mutateAsync({ ...(row.variables as object), gasless: true } as never),
      ).rejects.toMatchObject({ code: "GASLESS_SUCCEEDED_WITHOUT_TX" });
      expect(relayed).toHaveBeenCalledTimes(1);
    });
  }
});

it("refreshes the submitting withdrawal account and deployment after a pending hook changes scope", async () => {
  const first = createMockSymmioConfig();
  const second = createMockSymmioConfig();
  for (const mock of [first, second])
    mock.readContract.mockResolvedValue({ isolationType: SubAccountIsolationType.MARKET });
  vi.spyOn(first.config, "getChainConfigKey").mockReturnValue("first");
  vi.spyOn(second.config, "getChainConfigKey").mockReturnValue("second");
  const queryClient = new QueryClient();
  const a = getPendingWithdrawRequestsQueryKey({ user: ACCOUNT });
  const b = getPendingWithdrawRequestsQueryKey({ user: VIRTUAL_ACCOUNT });
  const batchA = getPendingWithdrawRequestsBatchQueryKey({ configKey: "first" });
  const batchB = getPendingWithdrawRequestsBatchQueryKey({ configKey: "second" });
  for (const key of [a, b, batchA, batchB]) queryClient.setQueryData(key, []);
  const { result, rerender } = renderHookWithProviders(
    (showFirst: boolean) =>
      useWithdraw({
        config: showFirst ? first.config : second.config,
        account: showFirst ? ACCOUNT : VIRTUAL_ACCOUNT,
        waitForReceipt: false,
      }),
    { initialProps: true, queryClient },
  );
  let reject!: (error: unknown) => void;
  relayed.mockReset().mockImplementationOnce(
    () =>
      new Promise((_, no) => {
        reject = no;
      }),
  );
  const pending = result.current.mutateAsync({ amount: 1n, receiver: ACCOUNT, gasless: true });
  await vi.waitFor(() => expect(relayed).toHaveBeenCalledOnce());
  rerender(false);
  reject(
    new SymmApiError({
      code: "GASLESS_SUCCEEDED_WITHOUT_TX",
      message: "Relay succeeded",
      status: 200,
      statusText: "OK",
      url: "https://relay.test",
      method: "GET",
      responseData: { status: "succeeded", request_id: "req-1", tx_hash: null },
    }),
  );
  await expect(pending).rejects.toMatchObject({ code: "GASLESS_SUCCEEDED_WITHOUT_TX" });
  expect([a, b, batchA, batchB].map((key) => queryClient.getQueryState(key)?.isInvalidated)).toEqual([
    true,
    false,
    true,
    false,
  ]);
});

describe("named writes refresh changed reads even when the final hash is missing", () => {
  for (const row of PROBES.filter((item) => item.acceptsGasless)) {
    it.each(["succeeded", "failed"])(`handles %s for ${row.name}`, async (status) => {
      const config = probeConfig(row);
      const queryClient = new QueryClient();
      const invalidate = vi.spyOn(queryClient, "invalidateQueries");
      const code = status === "succeeded" ? "GASLESS_SUCCEEDED_WITHOUT_TX" : "GASLESS_RELAY_FAILED";
      relayed.mockReset().mockRejectedValue(
        new SymmApiError({
          code,
          message: status,
          status: 200,
          statusText: "OK",
          url: "https://relay.test",
          method: "GET",
          responseData: { status, request_id: "req-1", tx_hash: null },
        }),
      );
      const { result } = renderHookWithProviders(() => row.useWrite(config), { queryClient });
      await expect(
        result.current.mutateAsync({ ...(row.variables as object), gasless: SENTINEL_GASLESS } as never),
      ).rejects.toMatchObject({ code, responseData: { status, request_id: "req-1" } });
      if (status === "succeeded") expect(invalidate).toHaveBeenCalled();
      else expect(invalidate).not.toHaveBeenCalled();
      expect(relayed).toHaveBeenCalledTimes(1);
    });
  }
});

describe("write hooks forward their mutation variables to the core action", () => {
  beforeEach(() => {
    relayed.mockReset();
    relayed.mockResolvedValue(TEST_TX_HASH);
  });

  for (const row of PROBES) {
    it(`${row.name} forwards \`from\`${row.acceptsGasless ? " and `gasless`" : ""} untouched`, async () => {
      const config = probeConfig(row);
      const { result } = renderHookWithProviders(() => row.useWrite(config));

      await result.current
        .mutateAsync({
          ...(row.variables as object),
          from: SENTINEL_FROM,
          ...(row.acceptsGasless ? { gasless: SENTINEL_GASLESS } : {}),
        } as never)
        .catch(() => undefined);

      const expected: Record<string, unknown> = { from: SENTINEL_FROM };
      if (row.acceptsGasless) expected.gasless = SENTINEL_GASLESS;

      expect(relayed).toHaveBeenCalledWith(expect.objectContaining(expected));
    });
  }
});

/**
 * `resolveWriteResult(` is an exact marker for a write hook: every one calls it
 * and nothing else in `src/` does (the orchestrators that compose several
 * writes go through the hooks, not the helper). So the scan needs no allowlist,
 * and a hook added without a probe row turns this red.
 */
const SOURCE_ROOT = join(import.meta.dirname, "..");

function discoverWriteHooks(): string[] {
  return readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
    .map((entry) => entry.split("\\").join("/"))
    .filter((entry) => entry.endsWith(".ts") || entry.endsWith(".tsx"))
    .filter((entry) => !entry.includes(".test.") && !entry.startsWith("transactions/resolve-write-result"))
    .filter((entry) => readFileSync(join(SOURCE_ROOT, entry), "utf8").includes("resolveWriteResult("))
    .map((entry) => entry.split("\\").join("/"))
    .sort();
}

describe("the probe table covers every write hook", () => {
  it("has a row for each hook that resolves a write result", () => {
    expect(discoverWriteHooks()).toEqual([...new Set(PROBES.map((row) => row.file))].sort());
  });

  /**
   * The spread has to come first. `{ chainId: resolvedChainId, ...variables }`
   * type-checks identically but lets an undefined `variables.chainId` clobber
   * the resolved default — a bug no type can catch, so it is asserted here.
   */
  it("builds the core parameters by spreading variables first", () => {
    const offenders: string[] = [];

    for (const file of discoverWriteHooks()) {
      const source = readFileSync(join(SOURCE_ROOT, file), "utf8");
      for (const match of source.matchAll(/base\.mutationFn\((.*?)\)[,;]/gs)) {
        const argument = (match[1] ?? "").trim();
        const forwarded = argument === "variables" || /^\{\s*\.\.\.variables\b/.test(argument);
        if (!forwarded) offenders.push(`${file}: base.mutationFn(${argument})`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
