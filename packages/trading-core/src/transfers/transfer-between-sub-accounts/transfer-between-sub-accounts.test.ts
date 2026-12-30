import {
  ContractFunctionRevertedError,
  decodeFunctionData,
  encodeFunctionData,
  keccak256,
  maxUint256,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getChainConfig } from "../../core/chains";
import {
  GASLESS_TEST_CHAIN,
  TEST_GASLESS,
  TEST_GASLESS_SIGNER,
  gaslessWriteTestConfig,
} from "../../gasless/test/config";
import { rawFeeQuote } from "../../gasless/test/fee-quote";
import { GaslessFeeSource } from "../../gasless/types";
import { accountLayerAbi } from "../../symmio-contracts/abi/v0.8.6/account-layer";
import { symmioAbi } from "../../symmio-contracts/abi/v0.8.6/symmio";
import type { SingleUpnlSig } from "../../symmio-contracts/account-layer/types";
import type { TimelockApprovalCapability, TimelockApprovalProvider } from "../../timelock/approval";

const post = vi.hoisted(() => vi.fn());
vi.mock("axios", () => ({
  default: { post },
  isAxiosError: (err: unknown) => Boolean((err as { isAxiosError?: boolean })?.isAxiosError),
}));

const getDeallocateUpnlSig = vi.hoisted(() => vi.fn());
vi.mock("../../muon/deallocate-upnl-sig/get-deallocate-upnl-sig", () => ({ getDeallocateUpnlSig }));

const resolveTimelockCapability = vi.hoisted(() => vi.fn());
vi.mock("../../timelock/get-timelock-policy/get-timelock-policy", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  resolveTimelockCapability,
}));

import { previewSubAccountTransfer } from "./preview-sub-account-transfer";
import { transferBetweenSubAccounts } from "./transfer-between-sub-accounts";
import { ACCOUNT_LAYER_CALL_SELECTOR, DEALLOCATE_SELECTOR, INTERNAL_TRANSFER_SELECTOR } from "./transfer-state";
import { SubAccountTransferBlockedError } from "./types";

const ADDRESSES = getChainConfig(GASLESS_TEST_CHAIN).addresses;
const OWNER = TEST_GASLESS_SIGNER;
const SOURCE: Address = "0x3333333333333333333333333333333333333333";
const TARGET: Address = "0x8888888888888888888888888888888888888888";
const SESSION_KEY: Address = "0x5555555555555555555555555555555555555555";
const UNLOCKER: Address = "0x9999999999999999999999999999999999999999";
const E18 = 10n ** 18n;
const APPROVE_FEE = "0x924c2be4" as const;
const FREE = 1_250n * E18;
const FEE = 5n * 10n ** 16n; // 0.05 per account
const NOW = 2_000_000_000;
const HEADERS = { "x-gaslessq-protocol-instance": TEST_GASLESS.protocolInstance };
const ACCEPTED = { request_id: "req-transfer", status: "queued", paid_fee: "0", remaining_fee_allowance: "0" };
const UPNL_SIG: SingleUpnlSig = {
  reqId: "0x01",
  timestamp: BigInt(NOW),
  upnl: 0n,
  gatewaySignature: "0x02",
  sigs: { signature: 3n, owner: zeroAddress, nonce: zeroAddress },
};

const CAPABILITY: TimelockApprovalCapability = {
  unlocker: UNLOCKER,
  validitySeconds: 60,
  minTimelockDelaySeconds: 600,
  requestDomain: {
    name: "SymmioTimelockApprovalRequest",
    version: "1",
    chainId: String(GASLESS_TEST_CHAIN),
    verifyingContract: ADDRESSES.accountLayerAddress,
  },
};

interface Programmed {
  unlockers?: { source?: Address; target?: Address; outer?: Address };
  free?: bigint;
  allocated?: bigint;
  reserved?: bigint;
  getterError?: Error;
  targetSelectors?: readonly Hex[];
  validity?: readonly [bigint, boolean];
  limit?: bigint;
  fees?: [bigint, bigint] | (() => [bigint, bigint]);
  allowance?: bigint;
  delegated?: boolean;
  missingTarget?: boolean;
  receiverFees?: bigint[];
  feeLocked?: boolean;
  owners?: { source?: Address; target?: Address };
}

type ReadContractMock = ReturnType<typeof gaslessWriteTestConfig>["readContract"];

function feeQuote(source: bigint, target: bigint, receiverFees = [target]) {
  const total = receiverFees.reduce((a, b) => a + b, source);
  const payment = (account: Address, fee: bigint) => ({
    account,
    payer: account,
    source: GaslessFeeSource.SYMMIO_ACCOUNT,
    operationalFee18: fee,
    depositFee18: 0n,
    walletCreationFee18: 0n,
    nativeTopUpFee18: 0n,
    nativeGasCollateral18: 0n,
  });
  return rawFeeQuote(SOURCE, {
    payments: [payment(SOURCE, source), ...receiverFees.map((fee) => payment(TARGET, fee))],
    totalFee18: total,
    totalDebit18: total,
  });
}

function program(readContract: ReadContractMock, options: Programmed = {}) {
  readContract.mockImplementation(({ functionName, args }: { functionName: string; args?: readonly unknown[] }) => {
    switch (functionName) {
      case "getSubAccount": {
        const account = args![0] as Address;
        const owner = account === SOURCE ? options.owners?.source : options.owners?.target;
        return Promise.resolve({
          accountAddress: account,
          owner: owner ?? OWNER,
          name: "",
          isExists: true,
          singleVAMode: false,
          affiliate: zeroAddress,
          symmioCore: ADDRESSES.symmioAddress,
          metadata: "0x",
          isolationType: 0,
        });
      }
      case "getVirtualAccount":
        return Promise.resolve({ accountAddress: args![0], parentAccount: zeroAddress, symbolId: 0n, isExists: false });
      case "balanceOf":
        return Promise.resolve(options.free ?? FREE);
      case "effectiveAllocatedBalance":
        if (options.getterError) return Promise.reject(options.getterError);
        return Promise.resolve((options.allocated ?? 0n) + (options.reserved ?? 0n));
      case "allocatedBalanceOfPartyA":
        return Promise.resolve(options.allocated ?? 0n);
      case "getBalanceLimitPerUser":
        return Promise.resolve(options.limit ?? 1_000_000n * E18);
      case "getSelectorTimelock": {
        const [, selector] = args as [Address, Hex];
        const unlocker =
          selector.toLowerCase() === INTERNAL_TRANSFER_SELECTOR
            ? options.unlockers?.source
            : selector.toLowerCase() === DEALLOCATE_SELECTOR
              ? options.unlockers?.target
              : selector.toLowerCase() === ACCOUNT_LAYER_CALL_SELECTOR
                ? options.unlockers?.outer
                : options.feeLocked
                  ? UNLOCKER
                  : undefined;
        return Promise.resolve({ unlocker: unlocker ?? zeroAddress, delay: unlocker ? 600n : 0n });
      }
      case "previewFeeQuote": {
        const fees = typeof options.fees === "function" ? options.fees() : (options.fees ?? [FEE, FEE]);
        return Promise.resolve(feeQuote(fees[0], fees[1], options.receiverFees));
      }
      case "getMuonFunctionUpnlValidTime":
        expect(args).toEqual([1]);
        return Promise.resolve(options.validity ?? [30n, true]);
      case "getOperationalFeeAllowance":
        return Promise.resolve([
          options.missingTarget && args![0] === TARGET ? 0n : (options.allowance ?? 10n * E18),
          0n,
          0n,
          10_000n,
        ]);
      case "isDelegationActive":
        if (options.targetSelectors && args![0] === TARGET)
          return Promise.resolve(options.targetSelectors.includes(args![2] as Hex));
        return Promise.resolve(options.missingTarget && args![0] === TARGET ? false : (options.delegated ?? true));
      case "instantLayer":
        return Promise.resolve(ADDRESSES.instantLayerAddress);
      case "nonces": {
        const account = args![0] as Address | { addr: Address };
        const address = typeof account === "string" ? account : account.addr;
        return Promise.resolve(address.toLowerCase() === SOURCE.toLowerCase() ? 5n : 9n);
      }
      default:
        return Promise.reject(new Error(`unprogrammed read: ${functionName}`));
    }
  });
}

function approvalResponse(rootAccount: Address, callData: Hex) {
  return {
    account: rootAccount,
    unlocker: UNLOCKER,
    call_data_hash: keccak256(callData),
    deadline: NOW + 60,
    salt: `0x${"11".repeat(32)}` as Hex,
    signature: `0x${"22".repeat(65)}` as Hex,
    approval_hash: keccak256(`0x${rootAccount.slice(2)}` as Hex),
    remaining_approvals: 3,
  };
}

/** A provider that approves exactly what it is asked, recording each request. */
function approvingProvider(): TimelockApprovalProvider & { requests: { account: Address; callData: Hex }[] } {
  const requests: { account: Address; callData: Hex }[] = [];
  return {
    requests,
    requestApproval: vi.fn(async (request) => {
      const account = request.signedOperation.signerAccount.addr;
      requests.push({ account, callData: request.signedOperation.callData });
      return approvalResponse(account, request.signedOperation.callData);
    }),
  };
}

interface PostedBody {
  userAddress: string;
  accountId: string;
  operationType: string;
  signedOps: {
    target: string;
    signer: string;
    callData: Hex;
    signerAccount: { addr: string };
    replayAttackHeader: { nonce: number };
  }[];
  signatures: string[];
  walletIds: string[];
}

function relayBody(): PostedBody {
  const call = post.mock.calls.find(([url]) => String(url).endsWith("/gateway/relay-instant"));
  return call?.[1] as PostedBody;
}

/** Decode one relayed step: `executeTimelockOp(approvals, _call(account, [coreCall]))`. */
function decodeStep(callData: Hex) {
  const outer = decodeFunctionData({ abi: accountLayerAbi, data: callData });
  expect(outer.functionName).toBe("executeTimelockOp");
  const [approvals, inner] = outer.args as [readonly unknown[], Hex];
  const call = decodeFunctionData({ abi: accountLayerAbi, data: inner });
  expect(call.functionName).toBe("_call");
  const [account, coreCalls] = call.args as [Address, readonly Hex[]];
  return {
    approvals,
    account,
    coreCall: coreCalls[0]!,
    core: decodeFunctionData({ abi: symmioAbi, data: coreCalls[0]! }),
  };
}

describe("transferBetweenSubAccounts", () => {
  beforeEach(() => {
    vi.spyOn(Date, "now").mockReturnValue(NOW * 1_000);
    post.mockReset();
    post.mockImplementation((url: string) =>
      Promise.resolve({ headers: HEADERS, data: String(url).endsWith("/gateway/relay-instant") ? ACCEPTED : {} }),
    );
    getDeallocateUpnlSig.mockReset();
    getDeallocateUpnlSig.mockResolvedValue(UPNL_SIG);
    resolveTimelockCapability.mockReset();
    resolveTimelockCapability.mockResolvedValue(CAPABILITY);
  });
  afterEach(() => vi.restoreAllMocks());

  it("previews and signs a new receiver in one batch, charging only missing operations", async () => {
    const temporary = "0x6666666666666666666666666666666666666666";
    const { config, readContract, signTypedData } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY, [temporary]: temporary },
      localSigners: [SESSION_KEY, temporary],
    });
    const feeApproval = 3n * 10n ** 16n;
    program(readContract, { missingTarget: true, receiverFees: [FEE, feeApproval, FEE, FEE] });
    const callData = encodeFunctionData({
      abi: accountLayerAbi,
      functionName: "setupTimelocks",
      args: [TARGET, UNLOCKER, 600n, [DEALLOCATE_SELECTOR]],
    });
    const targetSetup = {
      sessionGrant: { selectors: [ACCOUNT_LAYER_CALL_SELECTOR, APPROVE_FEE], durationSeconds: 604800 },
      additionalGrant: {
        delegate: "0x4444444444444444444444444444444444444444" as Address,
        selectors: [DEALLOCATE_SELECTOR],
        durationSeconds: 604800,
      },
      feeAllowance: maxUint256,
      policy: { callData },
    };
    const input = { source: SOURCE, target: TARGET, from: SESSION_KEY, amount: 10n * E18, targetSetup };
    const preview = await previewSubAccountTransfer(config, input);
    expect(preview.blockers).toEqual([]);
    expect(preview.fees).toEqual({
      source: FEE,
      target: 3n * FEE + feeApproval,
      total: 4n * FEE + feeApproval,
      setup: 2n * FEE + feeApproval,
    });
    expect(signTypedData).not.toHaveBeenCalled();
    const result = await transferBetweenSubAccounts(config, {
      ...input,
      expectedFees: preview.fees,
      deadline: BigInt(NOW + 300),
      targetSetup: { ...targetSetup, policy: { callData, signer: temporary } },
    });
    const body = relayBody();
    expect(result.prepared?.receivedAmount).toBe(preview.receivedAmount.toString());
    expect(body.signedOps.map((op) => op.replayAttackHeader.nonce)).toEqual([6, 10, 11, 12, 13]);
    expect(body.signedOps.map((op) => op.signer)).toEqual([SESSION_KEY, OWNER, SESSION_KEY, SESSION_KEY, temporary]);
    expect(body.signedOps.at(-1)?.callData).toBe(callData);
    expect(body.walletIds).toEqual(["0", "0", "0", "0", "0"]);
    expect(signTypedData.mock.calls[0]?.[0].account.address).toBe(OWNER);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])("rejects a direct fee approval missing its own selector (grant: %s)", async (grant) => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY },
    });
    program(readContract, {
      targetSelectors: grant ? [] : [ACCOUNT_LAYER_CALL_SELECTOR],
      receiverFees: grant ? [FEE, FEE, FEE] : [FEE, FEE],
    });
    const input = {
      source: SOURCE,
      target: TARGET,
      from: SESSION_KEY,
      amount: E18,
      targetSetup: {
        feeAllowance: maxUint256,
        sessionGrant: grant ? { selectors: [ACCOUNT_LAYER_CALL_SELECTOR], durationSeconds: 600 } : undefined,
      },
    };
    const blockers = [{ code: "SIGNER_NOT_DELEGATED", account: TARGET, selectors: [APPROVE_FEE] }];
    expect((await previewSubAccountTransfer(config, input)).blockers).toEqual(blockers);
    await expect(transferBetweenSubAccounts(config, input)).rejects.toMatchObject({ blockers });
    expect(signTypedData).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("combines a grant with active selectors only for the same receiving session", async () => {
    const { config, readContract } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY },
    });
    program(readContract, { targetSelectors: [APPROVE_FEE], receiverFees: [FEE, FEE, FEE] });
    const input = {
      source: SOURCE,
      target: TARGET,
      from: SESSION_KEY,
      amount: E18,
      targetSetup: {
        feeAllowance: maxUint256,
        sessionGrant: { selectors: [ACCOUNT_LAYER_CALL_SELECTOR], durationSeconds: 600 },
      },
    };
    expect((await previewSubAccountTransfer(config, input)).blockers).toEqual([]);
    await transferBetweenSubAccounts(config, input);
    expect(relayBody().signedOps[2]!.callData.slice(0, 10)).toBe(APPROVE_FEE);
  });

  it("does not use a grant to another signer for the receiving session", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    program(readContract, { targetSelectors: [], receiverFees: [FEE, FEE, FEE] });
    const preview = await previewSubAccountTransfer(config, {
      source: SOURCE,
      target: TARGET,
      from: SESSION_KEY,
      amount: E18,
      targetSetup: {
        feeAllowance: maxUint256,
        additionalGrant: { delegate: UNLOCKER, selectors: [APPROVE_FEE], durationSeconds: 600 },
      },
    });
    expect(preview.blockers).toEqual([
      { code: "SIGNER_NOT_DELEGATED", account: TARGET, selectors: [ACCOUNT_LAYER_CALL_SELECTOR, APPROVE_FEE] },
    ]);
  });

  it("includes reserved opening fees in preview and submission, and permits the exact limit", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig();
    program(readContract, { allocated: 98n * E18, reserved: E18, limit: 100n * E18 });
    const input = { source: SOURCE, target: TARGET, amount: E18 + FEE + 1n };
    const blockers = [{ code: "TARGET_ALLOCATION_LIMIT", headroom: E18 }];
    expect((await previewSubAccountTransfer(config, input)).blockers).toEqual(blockers);
    await expect(transferBetweenSubAccounts(config, input)).rejects.toMatchObject({ blockers });
    expect(signTypedData).not.toHaveBeenCalled();
    await transferBetweenSubAccounts(config, { ...input, amount: E18 + FEE });
    expect(post).toHaveBeenCalledOnce();
  });

  it("simulates the exact balance move only on a diamond without the getter", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig();
    const revert = (functionName: string, message: string) =>
      new ContractFunctionRevertedError({ abi: symmioAbi, functionName, message });
    program(readContract, { getterError: revert("effectiveAllocatedBalance", "Diamond: Function does not exist") });
    const simulateContract = vi
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValue(revert("internalTransfer", "AccountFacet: Allocated balance limit reached"));
    Object.assign(config.getClient(), { simulateContract });
    const input = { source: SOURCE, target: TARGET, amount: E18 + FEE };
    expect((await previewSubAccountTransfer(config, input)).blockers).toEqual([]);
    expect(simulateContract).toHaveBeenCalledWith(
      expect.objectContaining({ account: SOURCE, functionName: "internalTransfer", args: [TARGET, E18] }),
    );
    await expect(transferBetweenSubAccounts(config, input)).rejects.toMatchObject({
      blockers: [{ code: "TARGET_ALLOCATION_LIMIT" }],
    });
    expect(signTypedData).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("recognizes errors from the host viem instance without swallowing other simulation failures", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    const revert = Object.assign(new Error("reverted"), {
      name: "ContractFunctionRevertedError",
      reason: "Diamond: Function does not exist",
    });
    const getterError = Object.assign(new Error("read failed"), {
      name: "ContractFunctionExecutionError",
      cause: revert,
    });
    program(readContract, { getterError });
    const outage = new Error("RPC unavailable");
    Object.assign(config.getClient(), { simulateContract: vi.fn().mockRejectedValue(outage) });
    await expect(previewSubAccountTransfer(config, { source: SOURCE, target: TARGET, amount: E18 })).rejects.toBe(
      outage,
    );
  });

  it("does not treat an allocation read outage as an old deployment", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    const getterError = new Error("RPC unavailable");
    program(readContract, { getterError });
    await expect(previewSubAccountTransfer(config, { source: SOURCE, target: TARGET, amount: E18 })).rejects.toBe(
      getterError,
    );
  });

  it.each([
    [13, "SUB_ACCOUNT_TRANSFER_WINDOW_TOO_SHORT"],
    [45, "GASLESS_BATCH_DEADLINE_EXPIRED"],
  ] as const)("checks plain transfers after %i seconds of signing", async (delay, code) => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig();
    program(readContract);
    signTypedData.mockImplementation(async () => {
      vi.mocked(Date.now).mockReturnValue((NOW + delay) * 1000);
      return "0x" + "01".repeat(65);
    });
    const onPrepared = vi.fn();
    await expect(
      transferBetweenSubAccounts(config, { source: SOURCE, target: TARGET, amount: E18, onPrepared }),
    ).rejects.toMatchObject({ code });
    expect(onPrepared).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("uses the effective global Muon window and rechecks it after saving plain transfers", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    program(readContract, { validity: [60n, false] });
    getDeallocateUpnlSig.mockResolvedValue({ ...UPNL_SIG, timestamp: BigInt(NOW - 42) });
    const onPrepared = vi.fn(() => {
      vi.mocked(Date.now).mockReturnValue(NOW * 1000 + 1);
    });
    await expect(
      transferBetweenSubAccounts(config, { source: SOURCE, target: TARGET, amount: E18, onPrepared }),
    ).rejects.toMatchObject({ code: "SUB_ACCOUNT_TRANSFER_WINDOW_TOO_SHORT" });
    expect(onPrepared).toHaveBeenCalledOnce();
    expect(post).not.toHaveBeenCalled();
  });

  it("signs the exact grant once and finishes source approval before fetching fresh uPnL", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY },
      localSigners: [SESSION_KEY],
    });
    program(readContract, { unlockers: { source: UNLOCKER, target: UNLOCKER }, receiverFees: [FEE, FEE] });
    const provider = approvingProvider();
    const ownerSignature = "0x" + "ab".repeat(65);
    signTypedData.mockImplementation(async ({ account, message }) => {
      if (account.address === OWNER && message.target === ADDRESSES.instantLayerAddress) {
        vi.mocked(Date.now).mockReturnValue((NOW + 32) * 1000);
        return ownerSignature;
      }
      return "0x" + "01".repeat(65);
    });
    getDeallocateUpnlSig.mockImplementation(async () => {
      expect(provider.requests.map((r) => r.account)).toEqual([SOURCE]);
      expect(Date.now()).toBe((NOW + 32) * 1000);
      return { ...UPNL_SIG, timestamp: BigInt(NOW + 32) };
    });
    await transferBetweenSubAccounts(config, {
      source: SOURCE,
      target: TARGET,
      from: SESSION_KEY,
      amount: E18,
      timelock: { capability: CAPABILITY, provider },
      targetSetup: { sessionGrant: { selectors: [ACCOUNT_LAYER_CALL_SELECTOR], durationSeconds: 604800 } },
    });
    const body = relayBody();
    expect(
      signTypedData.mock.calls.filter(
        ([d]) => d.account.address === OWNER && d.message.target === ADDRESSES.instantLayerAddress,
      ),
    ).toHaveLength(1);
    expect(body.signatures).toEqual(["0x" + "01".repeat(65), ownerSignature, "0x" + "01".repeat(65)]);
    expect(body.signedOps[1]).toMatchObject({
      callData: signTypedData.mock.calls[0]![0].message.callData,
      replayAttackHeader: { salt: signTypedData.mock.calls[0]![0].message.replayAttackHeader.salt, nonce: 10 },
    });
    expect(provider.requests[1]!.callData).toBe(decodeStep(body.signedOps[2]!.callData).coreCall);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("stops a declined grant before requesting approvals or a Muon signature", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY },
      localSigners: [SESSION_KEY],
    });
    program(readContract, { unlockers: { source: UNLOCKER, target: UNLOCKER }, receiverFees: [FEE, FEE] });
    const provider = approvingProvider();
    const rejection = Object.assign(new Error("Rejected"), { code: 4001 });
    signTypedData.mockRejectedValueOnce(rejection);
    await expect(
      transferBetweenSubAccounts(config, {
        source: SOURCE,
        target: TARGET,
        from: SESSION_KEY,
        amount: E18,
        timelock: { capability: CAPABILITY, provider },
        targetSetup: { sessionGrant: { selectors: [ACCOUNT_LAYER_CALL_SELECTOR], durationSeconds: 604800 } },
      }),
    ).rejects.toMatchObject({ code: 4001 });
    expect(getDeallocateUpnlSig).not.toHaveBeenCalled();
    expect(provider.requests).toEqual([]);
    expect(post).not.toHaveBeenCalled();
  });

  it.each([13, 31])("stops before saving when receiver approval takes %i seconds", async (delay) => {
    const { config, readContract } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY },
      localSigners: [SESSION_KEY],
    });
    program(readContract, { unlockers: { target: UNLOCKER }, receiverFees: [FEE, FEE] });
    const onPrepared = vi.fn();
    await expect(
      transferBetweenSubAccounts(config, {
        source: SOURCE,
        target: TARGET,
        from: SESSION_KEY,
        amount: E18,
        onPrepared,
        timelock: {
          capability: CAPABILITY,
          provider: approvingProvider(),
          onApproval: () => {
            vi.mocked(Date.now).mockReturnValue((NOW + delay) * 1000);
          },
        },
        targetSetup: { sessionGrant: { selectors: [ACCOUNT_LAYER_CALL_SELECTOR], durationSeconds: 604800 } },
      }),
    ).rejects.toMatchObject({
      code: delay > 30 ? "GASLESS_BATCH_DEADLINE_EXPIRED" : "SUB_ACCOUNT_TRANSFER_WINDOW_TOO_SHORT",
    });
    expect(onPrepared).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("checks remaining relay time again after durable storage", async () => {
    const { config, readContract } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY },
      localSigners: [SESSION_KEY],
    });
    program(readContract, { receiverFees: [FEE, FEE] });
    const onPrepared = vi.fn(() => {
      vi.mocked(Date.now).mockReturnValue((NOW + 14) * 1000);
    });
    await expect(
      transferBetweenSubAccounts(config, {
        source: SOURCE,
        target: TARGET,
        from: SESSION_KEY,
        amount: E18,
        onPrepared,
        targetSetup: { sessionGrant: { selectors: [ACCOUNT_LAYER_CALL_SELECTOR], durationSeconds: 604800 } },
      }),
    ).rejects.toMatchObject({ code: "SUB_ACCOUNT_TRANSFER_WINDOW_TOO_SHORT" });
    expect(onPrepared).toHaveBeenCalledOnce();
    expect(post).not.toHaveBeenCalled();
  });

  it("refuses a stale displayed fee before signing", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig();
    program(readContract);
    await expect(
      transferBetweenSubAccounts(config, {
        source: SOURCE,
        target: TARGET,
        amount: E18,
        expectedFees: { source: FEE, target: 0n, total: FEE },
      }),
    ).rejects.toMatchObject({ code: "SUB_ACCOUNT_TRANSFER_FEE_CHANGED" });
    expect(signTypedData).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("uses the owner to request protected receiver approval before a new grant is active", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY },
      localSigners: [SESSION_KEY],
    });
    program(readContract, { unlockers: { target: UNLOCKER }, receiverFees: [FEE, FEE] });
    const provider = approvingProvider();
    await transferBetweenSubAccounts(config, {
      source: SOURCE,
      target: TARGET,
      from: SESSION_KEY,
      amount: E18,
      timelock: { capability: CAPABILITY, provider },
      targetSetup: { sessionGrant: { selectors: [ACCOUNT_LAYER_CALL_SELECTOR], durationSeconds: 604800 } },
    });
    expect(signTypedData.mock.calls[0]?.[0].account.address).toBe(OWNER);
    expect(decodeStep(relayBody().signedOps[2]!.callData).approvals).toHaveLength(1);
  });

  it("quotes and signs only a protected fee repair for an existing delegate", async () => {
    const { config, readContract } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY },
      localSigners: [SESSION_KEY],
    });
    program(readContract, {
      feeLocked: true,
      targetSelectors: [ACCOUNT_LAYER_CALL_SELECTOR],
      receiverFees: [FEE, FEE],
    });
    const provider = approvingProvider();
    await transferBetweenSubAccounts(config, {
      source: SOURCE,
      target: TARGET,
      from: SESSION_KEY,
      amount: E18,
      timelock: { capability: CAPABILITY, provider },
      targetSetup: { feeAllowance: maxUint256 },
    });
    const body = relayBody();
    expect(body.signedOps).toHaveLength(3);
    expect(decodeStep(body.signedOps[1]!.callData).approvals).toHaveLength(1);
    expect(provider.requests).toHaveLength(1);
  });

  it("relays both steps in one request: source internalTransfer, target deallocate, amount minus the source fee", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig();
    program(readContract);
    const amount = 400n * E18;

    const receipt = await transferBetweenSubAccounts(config, { source: SOURCE, target: TARGET, amount });

    expect(receipt.requestId).toBe("req-transfer");
    const body = relayBody();
    expect(body.userAddress.toLowerCase()).toBe(OWNER.toLowerCase());
    expect(body.accountId.toLowerCase()).toBe(SOURCE.toLowerCase());
    expect(body.operationType).toBe("subAccountTransfer");
    expect(body.walletIds).toEqual(["0", "0"]);
    expect(body.signedOps.map((op) => op.signerAccount.addr.toLowerCase())).toEqual([
      SOURCE.toLowerCase(),
      TARGET.toLowerCase(),
    ]);
    expect(body.signedOps.map((op) => op.target.toLowerCase())).toEqual([
      ADDRESSES.accountLayerAddress.toLowerCase(),
      ADDRESSES.accountLayerAddress.toLowerCase(),
    ]);
    /** Each account's own nonce stream, plus one. */
    expect(body.signedOps.map((op) => op.replayAttackHeader.nonce)).toEqual([6, 10]);

    const transferAmount = amount - FEE;
    const first = decodeStep(body.signedOps[0]!.callData);
    expect(first.account.toLowerCase()).toBe(SOURCE.toLowerCase());
    expect(first.core.functionName).toBe("internalTransfer");
    expect(first.core.args).toEqual([TARGET, transferAmount]);
    expect(first.approvals).toEqual([]);

    const second = decodeStep(body.signedOps[1]!.callData);
    expect(second.account.toLowerCase()).toBe(TARGET.toLowerCase());
    expect(second.core.functionName).toBe("deallocate");
    expect((second.core.args as [bigint, unknown])[0]).toBe(transferAmount);
    expect(getDeallocateUpnlSig).toHaveBeenCalledWith(config, { virtualAccount: TARGET, chainId: GASLESS_TEST_CHAIN });

    expect(signTypedData).toHaveBeenCalledTimes(2);
    expect(receipt.prepared?.transferAmount).toBe(transferAmount.toString());
    expect(receipt.prepared?.receivedAmount).toBe((amount - 2n * FEE).toString());
  });

  it("moves the full free balance at Max, leaving the source exactly its fee to pay", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    program(readContract);

    const receipt = await transferBetweenSubAccounts(config, { source: SOURCE, target: TARGET, amount: FREE });

    const first = decodeStep(relayBody().signedOps[0]!.callData);
    expect(first.core.args).toEqual([TARGET, FREE - FEE]);
    expect(receipt.prepared?.receivedAmount).toBe((FREE - 2n * FEE).toString());
  });

  it("requests one approval per locked step, bound to the exact Core call and root, and embeds it", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    program(readContract, { unlockers: { source: UNLOCKER, target: UNLOCKER } });
    const provider = approvingProvider();
    const onApproval = vi.fn();

    await transferBetweenSubAccounts(config, {
      source: SOURCE,
      target: TARGET,
      amount: 400n * E18,
      timelock: { capability: CAPABILITY, provider, onApproval },
    });

    expect(provider.requests.map((request) => request.account.toLowerCase())).toEqual([
      SOURCE.toLowerCase(),
      TARGET.toLowerCase(),
    ]);
    const body = relayBody();
    const first = decodeStep(body.signedOps[0]!.callData);
    const second = decodeStep(body.signedOps[1]!.callData);
    expect(provider.requests[0]!.callData).toBe(first.coreCall);
    expect(provider.requests[1]!.callData).toBe(second.coreCall);
    expect(first.approvals).toHaveLength(1);
    expect(second.approvals).toHaveLength(1);
    expect((first.approvals[0] as { approval: { callDataHash: Hex } }).approval.callDataHash).toBe(
      keccak256(first.coreCall),
    );
    expect(onApproval).toHaveBeenCalledTimes(2);
    expect(resolveTimelockCapability).not.toHaveBeenCalled();
  });

  it("finds the capability on the solver and posts approvals there when timelock is omitted", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    program(readContract, { unlockers: { target: UNLOCKER } });
    post.mockImplementation(
      (url: string, request: { signedOperation: { signerAccount: { addr: Address }; callData: Hex } }) =>
        Promise.resolve({
          headers: HEADERS,
          data: String(url).endsWith("/timelock-approval")
            ? approvalResponse(request.signedOperation.signerAccount.addr, request.signedOperation.callData)
            : ACCEPTED,
        }),
    );

    await transferBetweenSubAccounts(config, { source: SOURCE, target: TARGET, amount: 400n * E18 });

    expect(resolveTimelockCapability).toHaveBeenCalledTimes(1);
    const solverUrl = config.getSolver({ chainId: GASLESS_TEST_CHAIN }).url.replace(/\/$/, "");
    const approvalPosts = post.mock.calls.filter(([url]) => String(url).endsWith("/timelock-approval"));
    expect(approvalPosts.map(([url]) => url)).toEqual([`${solverUrl}/timelock-approval`]);
    const second = decodeStep(relayBody().signedOps[1]!.callData);
    expect(second.approvals).toHaveLength(1);
    expect(decodeStep(relayBody().signedOps[0]!.callData).approvals).toEqual([]);
  });

  it("rejects a capability whose unlocker differs from the account's policy", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig();
    program(readContract, { unlockers: { source: "0x7777777777777777777777777777777777777777" } });

    await expect(
      transferBetweenSubAccounts(config, {
        source: SOURCE,
        target: TARGET,
        amount: 400n * E18,
        timelock: { capability: CAPABILITY, provider: approvingProvider() },
      }),
    ).rejects.toMatchObject({ code: "TIMELOCK_UNLOCKER_MISMATCH" });
    expect(signTypedData).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it.each([
    ["the same account", { source: SOURCE, target: SOURCE }, {}, "SAME_ACCOUNT"],
    ["an amount not above both fees", { amount: 2n * FEE }, {}, "AMOUNT_NOT_ABOVE_FEES"],
    ["an amount above the free balance", { amount: FREE + 1n }, {}, "INSUFFICIENT_FREE_BALANCE"],
    [
      "a target at its allocation limit",
      {},
      { allocated: 1_000n * E18, limit: 1_100n * E18 },
      "TARGET_ALLOCATION_LIMIT",
    ],
    ["a fee allowance below the fee", {}, { allowance: FEE - 1n }, "FEE_ALLOWANCE_TOO_LOW"],
    ["accounts of different owners", {}, { owners: { target: SESSION_KEY } }, "OWNER_MISMATCH"],
    ["a timelocked _call entry point", {}, { unlockers: { outer: UNLOCKER } }, "TIMELOCK_OUTER_CALL_LOCKED"],
  ] as const)("throws before signing for %s", async (_label, overrides, reads, code) => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig();
    program(readContract, reads as Programmed);

    const attempt = transferBetweenSubAccounts(config, {
      source: SOURCE,
      target: TARGET,
      amount: 400n * E18,
      ...overrides,
    });

    await expect(attempt).rejects.toBeInstanceOf(SubAccountTransferBlockedError);
    await expect(attempt).rejects.toMatchObject({
      code: "SUB_ACCOUNT_TRANSFER_BLOCKED",
      blockers: expect.arrayContaining([expect.objectContaining({ code })]),
    });
    expect(signTypedData).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(getDeallocateUpnlSig).not.toHaveBeenCalled();
  });

  it("checks a session key's _call delegation on both accounts", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY },
      localSigners: [SESSION_KEY],
    });
    program(readContract, { delegated: false });

    await expect(
      transferBetweenSubAccounts(config, { source: SOURCE, target: TARGET, amount: 400n * E18, from: SESSION_KEY }),
    ).rejects.toMatchObject({
      blockers: [
        { code: "SIGNER_NOT_DELEGATED", account: SOURCE, selectors: [ACCOUNT_LAYER_CALL_SELECTOR] },
        { code: "SIGNER_NOT_DELEGATED", account: TARGET, selectors: [ACCOUNT_LAYER_CALL_SELECTOR] },
      ],
    });
    expect(signTypedData).not.toHaveBeenCalled();
  });

  it("signs both steps with a delegated session key, with no wallet prompt", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig(undefined, {
      signersByFrom: { [SESSION_KEY]: SESSION_KEY },
      localSigners: [SESSION_KEY],
    });
    program(readContract);

    await transferBetweenSubAccounts(config, { source: SOURCE, target: TARGET, amount: 400n * E18, from: SESSION_KEY });

    expect(signTypedData).toHaveBeenCalledTimes(2);
    expect(signTypedData.mock.calls.every(([data]) => data.message.signer === SESSION_KEY)).toBe(true);
  });

  it("stops before signing when the exact batch prices differently from the preview", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig();
    let quotes = 0;
    program(readContract, { fees: () => (++quotes === 1 ? [FEE, FEE] : [FEE * 2n, FEE]) });

    await expect(
      transferBetweenSubAccounts(config, { source: SOURCE, target: TARGET, amount: 400n * E18 }),
    ).rejects.toMatchObject({ code: "SUB_ACCOUNT_TRANSFER_FEE_CHANGED" });
    expect(signTypedData).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("hands the signed request to onPrepared before posting it, and does not post when it throws", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    program(readContract);
    const onPrepared = vi.fn(() => {
      throw new Error("storage full");
    });

    await expect(
      transferBetweenSubAccounts(config, { source: SOURCE, target: TARGET, amount: 400n * E18, onPrepared }),
    ).rejects.toThrow("storage full");
    expect(onPrepared).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  });

  it("persists exactly the body it posts, so a resend replays the same request", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    program(readContract);
    let saved: unknown;

    const receipt = await transferBetweenSubAccounts(config, {
      source: SOURCE,
      target: TARGET,
      amount: 400n * E18,
      idempotencyKey: "transfer-key-1",
      onPrepared: (prepared) => {
        saved = JSON.parse(JSON.stringify(prepared));
      },
    });

    expect(saved).toMatchObject({
      submit: { path: "/gateway/relay-instant", service: "operations", idempotencyKey: "transfer-key-1" },
    });
    expect((saved as { submit: { body: unknown } }).submit.body).toEqual(relayBody());
    expect(receipt.idempotencyKey).toBe("transfer-key-1");
  });

  it("shares the acceptance across concurrent and later retries with the same transfer key", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig();
    program(readContract);
    const parameters = { source: SOURCE, target: TARGET, amount: 400n * E18, idempotencyKey: "transfer-key-2" };

    const send = () => transferBetweenSubAccounts(config, parameters);
    const [first, concurrent] = await Promise.all([send(), send()]);
    const second = await send();
    expect(concurrent.requestId).toBe(first.requestId);

    expect(second.requestId).toBe(first.requestId);
    expect(signTypedData).toHaveBeenCalledTimes(2);
    expect(post.mock.calls.filter(([url]) => String(url).endsWith("/gateway/relay-instant"))).toHaveLength(1);
  });

  it.each([0n, -1n])("rejects a non-positive amount (%s) before any read", async (amount) => {
    const { config, readContract } = gaslessWriteTestConfig();
    await expect(transferBetweenSubAccounts(config, { source: SOURCE, target: TARGET, amount })).rejects.toMatchObject({
      code: "SUB_ACCOUNT_TRANSFER_AMOUNT_INVALID",
    });
    expect(readContract).not.toHaveBeenCalled();
  });
});

describe("previewSubAccountTransfer", () => {
  beforeEach(() => vi.spyOn(Date, "now").mockReturnValue(NOW * 1_000));
  afterEach(() => vi.restoreAllMocks());

  it("previews Max with both fees, the moved and received amounts and no blockers", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig();
    program(readContract, { unlockers: { target: UNLOCKER } });

    const preview = await previewSubAccountTransfer(config, { source: SOURCE, target: TARGET });

    expect(preview).toEqual({
      maxAmount: FREE,
      amount: FREE,
      fees: { source: FEE, target: FEE, total: 2n * FEE },
      transferAmount: FREE - FEE,
      receivedAmount: FREE - 2n * FEE,
      protected: { source: false, target: true },
      blockers: [],
    });
    expect(signTypedData).not.toHaveBeenCalled();
  });

  it("reports every blocker for a requested amount instead of throwing", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    program(readContract, { allowance: 0n });

    const preview = await previewSubAccountTransfer(config, { source: SOURCE, target: TARGET, amount: FREE + 1n });

    expect(preview.blockers.map((blocker) => blocker.code)).toEqual([
      "INSUFFICIENT_FREE_BALANCE",
      "FEE_ALLOWANCE_TOO_LOW",
      "FEE_ALLOWANCE_TOO_LOW",
    ]);
  });

  it("reports a missing account without pricing the batch", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    program(readContract);
    const base = readContract.getMockImplementation()!;
    readContract.mockImplementation((read: { functionName: string; args?: readonly unknown[] }) =>
      read.functionName === "getSubAccount" && read.args![0] === TARGET
        ? Promise.resolve({ owner: zeroAddress, isExists: false, symmioCore: zeroAddress })
        : base(read),
    );

    const preview = await previewSubAccountTransfer(config, { source: SOURCE, target: TARGET, amount: E18 });

    expect(preview.blockers).toEqual([{ code: "ACCOUNT_NOT_FOUND", account: TARGET }]);
    expect(readContract.mock.calls.some(([read]) => read.functionName === "previewFeeQuote")).toBe(false);
  });
});
