import {
  HttpRequestError,
  decodeFunctionData,
  encodeFunctionData,
  erc20Abi,
  slice,
  toFunctionSelector,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SymmioSupportedChainId, getChainConfig } from "../../core/chains";
import { SymmApiError } from "../../shared/errors/symm-error";
import { accountLayerAbi } from "../../symmio-contracts/abi/v0.8.6/account-layer";
import { gaslessLayerAbi } from "../../symmio-contracts/abi/v0.8.6/gasless-layer";
import { symmioAbi } from "../../symmio-contracts/abi/v0.8.6/symmio";
import { addMargin } from "../../symmio-contracts/account-layer/actions/add-margin";
import { createSubAccounts } from "../../symmio-contracts/account-layer/actions/create-sub-accounts";
import { depositForAccount } from "../../symmio-contracts/account-layer/actions/deposit-for-account";
import { SubAccountIsolationType } from "../../symmio-contracts/account-layer/types";
import { deallocateAndInitiateWithdraw } from "../../symmio-contracts/symmio/actions/deallocate-and-initiate-withdraw";
import { initiateWithdraw } from "../../symmio-contracts/symmio/actions/initiate-withdraw";
import { executeAccountCalls } from "../../symmio-contracts/symmio/execute-account-calls";
import { createClassicWithdrawPart } from "../../symmio-contracts/symmio/parts";
import { GASLESS_SIGNATURE_LIFETIME_SECONDS } from "../constants";
import { parseGaslessErrorDetail } from "../errors";
import { getGaslessRequest } from "../get-gasless-request/get-gasless-request";
import { GASLESS_RELAYABLE_WRITES, isGaslessRelayableSelector } from "../relayable-writes";
import { GASLESS_TEST_CHAIN, TEST_GASLESS_SIGNER, TEST_GASLESS_TX_HASH, gaslessWriteTestConfig } from "../test/config";
import { asReadContractError, feeQuoteRawRevert, feeQuoteRevert, rawFeeQuote } from "../test/fee-quote";
import { GaslessRequestStatus, type GaslessRelayEvent } from "../types";
import { getGaslessWriteRequest } from "../write-request-registry";
import { maybeRelayAsGasless, type GaslessDispatchCall } from "./maybe-relay-as-gasless";

const post = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
const getDeallocateUpnlSig = vi.hoisted(() => vi.fn());

vi.mock("axios", () => ({
  default: { post, get },
  isAxiosError: (err: unknown) => Boolean((err as { isAxiosError?: boolean })?.isAxiosError),
}));
vi.mock("../../muon/deallocate-upnl-sig/get-deallocate-upnl-sig", () => ({ getDeallocateUpnlSig }));

const SUB_ACCOUNT = "0x3333333333333333333333333333333333333333" as const;
const VIRTUAL_ACCOUNT = "0x4444444444444444444444444444444444444444" as const;
const RELAY_TX_HASH = `0x${"ef".repeat(32)}` as const;
const HEADERS = { "x-gaslessq-protocol-instance": "arbitrum-42161-test" };
const PARTS = [
  createClassicWithdrawPart({ id: 1n, amount: 1_000_000n, receiver: TEST_GASLESS_SIGNER, chainId: 42_161n }),
];
/** A delegated session key — never the sub-account's owner. */
const SESSION_KEY = "0x5555555555555555555555555555555555555555" as const;
const UPNL_SIG = {
  reqId: "0x",
  timestamp: 0n,
  upnl: 0n,
  gatewaySignature: "0x",
  sigs: { signature: 0n, owner: TEST_GASLESS_SIGNER, nonce: TEST_GASLESS_SIGNER },
} as const;

/** The selector of a relayable write, taken from the canonical SDK map (never hardcoded). */
function relayableSelector(operationType: string): Hex {
  for (const [selector, write] of GASLESS_RELAYABLE_WRITES) {
    if (write.operationType === operationType) return selector;
  }
  throw new Error(`no relayable write is labelled "${operationType}"`);
}

const DEALLOCATE_SELECTOR = relayableSelector("deallocate");
const INITIATE_WITHDRAW_SELECTOR = relayableSelector("initiateWithdraw");
const ACCOUNT_CALL_SELECTOR = toFunctionSelector("_call(address,bytes[])");

/** How many times the public-client stub served `functionName`. */
function countReads(readContract: ReturnType<typeof vi.fn>, functionName: string): number {
  return readContract.mock.calls.filter(([read]) => (read as StubRead).functionName === functionName).length;
}

/** The `isDelegationActive` reads the stub was asked for, in order, as `[account, delegate, selector]`. */
function delegationReads(readContract: ReturnType<typeof vi.fn>): unknown[][] {
  return readContract.mock.calls
    .map(([read]) => read as StubRead)
    .filter((read) => read.functionName === "isDelegationActive")
    .map((read) => [...(read.args ?? [])]);
}

/** One read the public-client stub is asked to serve. */
interface StubRead {
  functionName: string;
  args?: readonly unknown[];
}

/**
 * Program the public-client stub per contract function name. An override value
 * is returned as-is; an override **function** is called with the read, so a test
 * can answer per-argument (which selector, which account).
 */
function programReads(readContract: ReturnType<typeof vi.fn>, overrides?: Partial<Record<string, unknown>>): void {
  const registryInstantLayer = getChainConfig(GASLESS_TEST_CHAIN).addresses.instantLayerAddress;
  readContract.mockImplementation((read: StubRead) => {
    const { functionName } = read;
    if (functionName in (overrides ?? {})) {
      const override = overrides![functionName];
      return Promise.resolve(
        typeof override === "function" ? (override as (read: StubRead) => unknown)(read) : override,
      );
    }
    switch (functionName) {
      case "instantLayer":
        return Promise.resolve(registryInstantLayer);
      case "getSubAccount":
        return Promise.resolve({
          accountAddress: SUB_ACCOUNT,
          owner: TEST_GASLESS_SIGNER,
          name: "Main",
          isExists: true,
          singleVAMode: false,
          affiliate: SUB_ACCOUNT,
          symmioCore: SUB_ACCOUNT,
        });
      case "isDelegationActive":
        return Promise.resolve(true);
      case "nonces":
        return Promise.resolve(consumedNonce);
      case "previewFeeQuote":
        return Promise.resolve(rawFeeQuote(SUB_ACCOUNT));
      case "getVirtualAccount":
        return Promise.resolve({
          accountAddress: VIRTUAL_ACCOUNT,
          parentAccount: SUB_ACCOUNT,
          symbolId: 1n,
          isExists: true,
        });
      default:
        return Promise.reject(new Error(`unprogrammed read: ${functionName}`));
    }
  });
}

/**
 * The InstantLayer nonce the stub chain has consumed. A relayed batch advances
 * it by one per signed operation, exactly as the chain does — without that, the
 * nonce-stream guard would (correctly) make every second relay wait for the
 * first one's signature to land.
 */
let consumedNonce = 5n;

function programRelaySuccess(): void {
  post.mockImplementation((_path: string, body: unknown) => {
    consumedNonce += BigInt((body as RelayBody).signedOps.length);
    return Promise.resolve({
      headers: HEADERS,
      data: { request_id: "req-1", status: "queued", paid_fee: "0", remaining_fee_allowance: "0" },
    });
  });
  get.mockResolvedValue({
    headers: HEADERS,
    data: {
      id: "req-1",
      user_address: TEST_GASLESS_SIGNER,
      operation_type: "initiateWithdraw",
      payload: {},
      status: "submitted",
      tx_hash: RELAY_TX_HASH,
    },
  });
}

/** The relay body the assertions below read back out of the mocked POST. */
interface RelayBody {
  operationType: string;
  signedOps: {
    callData: Hex;
    signer: string;
    signerAccount: { addr: string };
    replayAttackHeader: { nonce: number };
  }[];
  signatures: string[];
}

/**
 * The two core calls a deallocate-then-withdraw batch hands the dispatcher,
 * built exactly as `callAsSubAccount` builds them (core diamond target, real
 * encoded calldata) so the selectors are the ones the relayable map carries.
 */
function batchCalls(): GaslessDispatchCall[] {
  const target = getChainConfig(GASLESS_TEST_CHAIN).addresses.symmioAddress;
  return [
    {
      target,
      callData: encodeFunctionData({
        abi: symmioAbi,
        functionName: "deallocate",
        args: [1_000_000_000_000_000_000n, UPNL_SIG],
      }),
    },
    {
      target,
      callData: encodeFunctionData({ abi: symmioAbi, functionName: "initiateWithdraw", args: [PARTS, false, "0x"] }),
    },
  ];
}

describe("transparent gasless dispatch", () => {
  beforeEach(() => {
    post.mockReset();
    get.mockReset();
    consumedNonce = 5n;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays on the wallet path when gasless is off (the default)", async () => {
    const { config, readContract, writeContract } = gaslessWriteTestConfig();
    programReads(readContract);

    const hash = await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

    expect(hash).toBe(TEST_GASLESS_TX_HASH);
    expect(writeContract).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
  });

  it("relays a _call-proxied write when the config mode is gasless, returning the broadcast hash", async () => {
    const { config, readContract, writeContract, signTypedData } = gaslessWriteTestConfig({
      execution: { mode: "gasless" },
    });
    programReads(readContract);
    programRelaySuccess();

    const hash = await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

    expect(hash).toBe(RELAY_TX_HASH);
    expect(writeContract).not.toHaveBeenCalled();
    expect(signTypedData).toHaveBeenCalledTimes(1);

    const body = post.mock.calls[0]?.[1] as {
      operationType: string;
      signedOps: { signerAccount: { addr: string }; replayAttackHeader: { nonce: number } }[];
    };
    expect(body.operationType).toBe("initiateWithdraw");
    expect(body.signedOps[0]?.signerAccount.addr).toBe(SUB_ACCOUNT);
    expect(body.signedOps[0]?.replayAttackHeader.nonce).toBe(6);
  });

  it("registers the relay behind the hash it returns, so the caller can follow the request", async () => {
    const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    programReads(readContract);
    programRelaySuccess();

    const hash = await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

    /**
     * The returned hash is only the relayer's first broadcast — without this
     * entry a replacement transaction would leave the caller waiting on a hash
     * that never mines.
     */
    expect(getGaslessWriteRequest(config, { hash })).toEqual({
      requestId: "req-1",
      service: "operations",
      chainId: GASLESS_TEST_CHAIN,
      protocolInstance: "arbitrum-42161-test",
      broadcastHash: RELAY_TX_HASH,
    });
  });

  it("registers nothing for a write that took the wallet path", async () => {
    const { config, readContract, writeContract } = gaslessWriteTestConfig();
    programReads(readContract);
    writeContract.mockResolvedValue(TEST_GASLESS_TX_HASH);

    const hash = await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

    expect(getGaslessWriteRequest(config, { hash })).toBeNull();
  });

  it("relays an atomic two-call batch with strictly sequential nonces", async () => {
    const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    programReads(readContract);
    programRelaySuccess();

    await deallocateAndInitiateWithdraw(config, {
      account: SUB_ACCOUNT,
      amount: 1_000_000_000_000_000_000n,
      parts: PARTS,
      upnlSig: UPNL_SIG,
    });

    const body = post.mock.calls[0]?.[1] as {
      signedOps: { replayAttackHeader: { nonce: number } }[];
      signatures: string[];
    };
    expect(body.signedOps).toHaveLength(2);
    expect(body.signedOps.map((op) => op.replayAttackHeader.nonce)).toEqual([6, 7]);
    expect(body.signatures).toHaveLength(2);
  });

  it("routes named atomic account calls through the dispatcher in one signed batch", async () => {
    const { config, readContract, writeContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    programReads(readContract);
    programRelaySuccess();
    expect(
      await executeAccountCalls(config, {
        account: SUB_ACCOUNT,
        calls: [
          { functionName: "initiateWithdraw", args: [PARTS, false, "0x1234"] },
          { functionName: "finalizeWithdrawRequest", args: [SUB_ACCOUNT, 42n] },
        ],
      }),
    ).toBe(RELAY_TX_HASH);
    expect(post).toHaveBeenCalledTimes(1);
    expect(writeContract).not.toHaveBeenCalled();
    const body = post.mock.calls[0]![1] as RelayBody;
    expect(body.signedOps.map((op) => op.replayAttackHeader.nonce)).toEqual([6, 7]);
    expect(body.signedOps.map((op) => decodeFunctionData({ abi: symmioAbi, data: op.callData }).functionName)).toEqual([
      "initiateWithdraw",
      "finalizeWithdrawRequest",
    ]);
  });

  it("resolves a margin write's billing account to the VA's parent sub-account", async () => {
    const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    programReads(readContract);
    programRelaySuccess();

    const hash = await addMargin(config, { virtualAccount: VIRTUAL_ACCOUNT, amount: 1n, gasless: true });

    expect(hash).toBe(RELAY_TX_HASH);
    const body = post.mock.calls[0]?.[1] as { signedOps: { signerAccount: { addr: string } }[] };
    expect(body.signedOps[0]?.signerAccount.addr).toBe(SUB_ACCOUNT);
  });

  it("refuses a margin write whose virtual account does not exist, before any signature", async () => {
    const { config, readContract, signTypedData } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    programReads(readContract, {
      getVirtualAccount: { accountAddress: VIRTUAL_ACCOUNT, parentAccount: zeroAddress, symbolId: 0n, isExists: false },
    });
    programRelaySuccess();

    await expect(
      addMargin(config, { virtualAccount: VIRTUAL_ACCOUNT, amount: 1n, gasless: true }),
    ).rejects.toMatchObject({ code: "GASLESS_ACCOUNT_UNRESOLVED" });
    expect(signTypedData).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("bills a deposit to the sub-account itself when the target is not a virtual account", async () => {
    const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    /** A plain sub-account: `getVirtualAccount` finds no VA record for it. */
    programReads(readContract, {
      getVirtualAccount: { accountAddress: SUB_ACCOUNT, parentAccount: SUB_ACCOUNT, symbolId: 0n, isExists: false },
    });
    programRelaySuccess();

    const hash = await depositForAccount(config, { account: SUB_ACCOUNT, amount: 1_000_000n, gasless: true });

    expect(hash).toBe(RELAY_TX_HASH);
    const body = post.mock.calls[0]?.[1] as { signedOps: { signerAccount: { addr: string } }[] };
    expect(body.signedOps[0]?.signerAccount.addr).toBe(SUB_ACCOUNT);
  });

  it("bills a deposit into a virtual account to that VA's parent", async () => {
    const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    programReads(readContract);
    programRelaySuccess();

    await depositForAccount(config, { account: VIRTUAL_ACCOUNT, amount: 1_000_000n, gasless: true });

    const body = post.mock.calls[0]?.[1] as { signedOps: { signerAccount: { addr: string } }[] };
    expect(body.signedOps[0]?.signerAccount.addr).toBe(SUB_ACCOUNT);
  });

  it("refuses to relay createSubAccounts without an account to bill and sign under", async () => {
    const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    programReads(readContract);
    programRelaySuccess();

    /**
     * The subaccounts being created do not exist yet, and the action carries no
     * account of its own, so the caller has to name an existing one.
     */
    await expect(
      createSubAccounts(config, {
        affiliate: SUB_ACCOUNT,
        accountsData: [
          {
            name: "Main",
            metadata: "0x",
            symmioCore: SUB_ACCOUNT,
            isolationType: SubAccountIsolationType.MARKET,
            singleVAMode: true,
          },
        ],
        gasless: true,
      }),
    ).rejects.toThrowError(/GASLESS_ACCOUNT_UNRESOLVED|sub-account to relay under/);
    expect(post).not.toHaveBeenCalled();
  });

  it("relays createSubAccounts under the existing sub-account named by gasless.account", async () => {
    const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    programReads(readContract);
    programRelaySuccess();

    await createSubAccounts(config, {
      affiliate: SUB_ACCOUNT,
      accountsData: [
        {
          name: "Main",
          metadata: "0x",
          symmioCore: SUB_ACCOUNT,
          isolationType: SubAccountIsolationType.MARKET,
          singleVAMode: true,
        },
      ],
      gasless: { enabled: true, account: SUB_ACCOUNT },
    });

    const body = post.mock.calls[0]?.[1] as { signedOps: { signerAccount: { addr: string } }[] };
    expect(body.signedOps[0]?.signerAccount.addr).toBe(SUB_ACCOUNT);
  });

  it("throws the typed config error on an explicit gasless: true for an unconfigured chain", async () => {
    const { config, readContract } = gaslessWriteTestConfig();
    programReads(readContract);
    /** Base in this config has no gasless block and runs 0.8.5. */
    await expect(
      initiateWithdraw(config, {
        account: SUB_ACCOUNT,
        parts: PARTS,
        chainId: SymmioSupportedChainId.BASE,
        gasless: true,
      }),
    ).rejects.toThrowError(/GASLESS|gasless/);
  });

  it("falls back to the wallet path on a definitive fee-limit rejection under fallback: wallet", async () => {
    const { config, readContract, writeContract } = gaslessWriteTestConfig({
      execution: { mode: "gasless", fallback: "wallet" },
    });
    programReads(readContract);
    post.mockRejectedValue({
      isAxiosError: true,
      message: "conflict",
      response: { status: 409, statusText: "Conflict", data: { detail: { code: "FEE_POLICY_WOULD_REVERT" } } },
      config: { url: "/gateway/relay-instant", method: "post" },
    });

    const hash = await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

    expect(hash).toBe(TEST_GASLESS_TX_HASH);
    expect(writeContract).toHaveBeenCalledTimes(1);
  });

  it.each([
    {
      label: "a network failure",
      failure: { isAxiosError: true, message: "socket hang up", config: { url: "/gateway/relay-instant" } },
    },
    {
      label: "a 502",
      failure: {
        isAxiosError: true,
        message: "bad gateway",
        response: { status: 502, statusText: "Bad Gateway", data: "error code: 502" },
        config: { url: "/gateway/relay-instant", method: "post" },
      },
    },
    {
      label: "a 503 without the gateway envelope",
      failure: {
        isAxiosError: true,
        message: "unavailable",
        response: { status: 503, statusText: "Service Unavailable", data: {} },
        config: { url: "/gateway/relay-instant", method: "post" },
      },
    },
  ])("never falls back to the wallet after $label — the relay may already have accepted it", async ({ failure }) => {
    vi.useFakeTimers();
    const { config, readContract, writeContract } = gaslessWriteTestConfig({
      execution: { mode: "gasless", fallback: "wallet" },
    });
    programReads(readContract);
    post.mockRejectedValue(failure);

    const pending = initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS }).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(2_000);

    expect(await pending).toMatchObject({ code: "GASLESS_SUBMIT_UNCONFIRMED" });
    expect(writeContract).not.toHaveBeenCalled();
    /** One same-key retry, then the unconfirmed verdict — never a second execution path. */
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("never falls back to the wallet when the gateway refuses the resend of an ambiguous submit", async () => {
    vi.useFakeTimers();
    /** A spent submit budget, as after a real timeout, so the gateway's refusal is final at once. */
    const { config, readContract, writeContract } = gaslessWriteTestConfig({
      execution: { mode: "gasless", fallback: "wallet", submitTimeoutMs: 500 },
    });
    programReads(readContract);
    post
      .mockRejectedValueOnce({
        isAxiosError: true,
        message: "socket hang up",
        config: { url: "/gateway/relay-instant" },
      })
      .mockRejectedValue({
        isAxiosError: true,
        message: "too many requests",
        response: { status: 429, statusText: "Too Many Requests", data: { error: "Rate limit exceeded" } },
        config: { url: "/gateway/relay-instant", method: "post" },
      });

    const pending = initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS }).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(2_000);

    /** The 429 answered the resend only; the first attempt may be executing, so paying again would run it twice. */
    expect(await pending).toMatchObject({ code: "GASLESS_SUBMIT_UNCONFIRMED", status: 429 });
    expect(writeContract).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("does fall back to the wallet on a 429 the gateway dropped before the service saw it", async () => {
    /** A submit budget too small for a retry wait, so the throttle verdict is immediate. */
    const { config, readContract, writeContract } = gaslessWriteTestConfig({
      execution: { mode: "gasless", fallback: "wallet", submitTimeoutMs: 500 },
    });
    programReads(readContract);
    post.mockRejectedValue({
      isAxiosError: true,
      message: "too many requests",
      response: { status: 429, statusText: "Too Many Requests", data: { error: "Rate limit exceeded" } },
      config: { url: "/gateway/relay-instant", method: "post" },
    });

    const hash = await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

    expect(hash).toBe(TEST_GASLESS_TX_HASH);
    expect(writeContract).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("never falls back to the wallet after an idempotency conflict", async () => {
    const { config, readContract, writeContract } = gaslessWriteTestConfig({
      execution: { mode: "gasless", fallback: "wallet" },
    });
    programReads(readContract);
    post.mockRejectedValue({
      isAxiosError: true,
      message: "conflict",
      response: { status: 409, statusText: "Conflict", data: { detail: { code: "IDEMPOTENCY_KEY_CONFLICT" } } },
      config: { url: "/gateway/relay-instant", method: "post" },
    });

    await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS })).rejects.toMatchObject({
      code: "GASLESS_RELAY_SUBMIT_FAILED",
    });
    expect(writeContract).not.toHaveBeenCalled();
  });

  it("throws (no fallback) on the same rejection under the default fallback: error", async () => {
    const { config, readContract, writeContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    programReads(readContract);
    post.mockRejectedValue({
      isAxiosError: true,
      message: "conflict",
      response: { status: 409, statusText: "Conflict", data: { detail: { code: "INSUFFICIENT_ALLOWANCE" } } },
      config: { url: "/gateway/relay-instant", method: "post" },
    });

    await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS })).rejects.toThrowError(
      /GASLESS_RELAY_SUBMIT_FAILED|INSUFFICIENT/,
    );
    expect(writeContract).not.toHaveBeenCalled();
  });

  describe("fee pre-flight", () => {
    /** A `previewFeeQuote` stub that fails with `error`. */
    function failingQuote(error: Error): () => Promise<never> {
      return () => Promise.reject(error);
    }

    it("quotes exactly the operations it then signs, all on wallet 0, before any signature", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
      programReads(readContract);
      programRelaySuccess();

      await deallocateAndInitiateWithdraw(config, {
        account: SUB_ACCOUNT,
        amount: 1_000_000_000_000_000_000n,
        parts: PARTS,
        upnlSig: UPNL_SIG,
      });

      const quoteIndex = readContract.mock.calls.findIndex(
        ([read]) => (read as StubRead).functionName === "previewFeeQuote",
      );
      const quoteRead = readContract.mock.calls[quoteIndex]?.[0] as StubRead;
      const { functionName, args } = decodeFunctionData({ abi: gaslessLayerAbi, data: quoteRead.args?.[0] as Hex });
      expect(functionName).toBe("relayInstantBatch");
      const [signedOps, , , , walletIds] = args as unknown as [
        { replayAttackHeader: { nonce: bigint } }[],
        unknown,
        unknown,
        unknown,
        bigint[],
      ];
      expect(signedOps.map((op) => op.replayAttackHeader.nonce)).toEqual([6n, 7n]);
      expect(walletIds).toEqual([0n, 0n]);
      /** The quote is read before the first signature prompt. */
      expect(readContract.mock.invocationCallOrder[quoteIndex]).toBeLessThan(
        signTypedData.mock.invocationCallOrder[0] as number,
      );
    });

    it("stops before any signature when the daily free quota is exhausted", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
      programReads(readContract, {
        previewFeeQuote: failingQuote(feeQuoteRevert("DailyFreeOpsLimitExceeded", [SUB_ACCOUNT, 5n])),
      });

      await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS })).rejects.toMatchObject({
        code: "GASLESS_FREE_QUOTA_EXHAUSTED",
      });
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });

    it("takes the wallet path, with no signature prompt, when the free quota is exhausted under fallback: wallet", async () => {
      const { config, readContract, writeContract, signTypedData } = gaslessWriteTestConfig({
        execution: { mode: "gasless", fallback: "wallet" },
      });
      programReads(readContract, {
        previewFeeQuote: failingQuote(feeQuoteRevert("DailyFreeOpsLimitExceeded", [SUB_ACCOUNT, 5n])),
      });

      const hash = await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

      expect(hash).toBe(TEST_GASLESS_TX_HASH);
      expect(writeContract).toHaveBeenCalledTimes(1);
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });

    it.each([
      {
        label: "a reverted quote",
        quote: () => failingQuote(feeQuoteRevert("InvalidWalletOperationTarget", [SUB_ACCOUNT, VIRTUAL_ACCOUNT])),
        code: "GASLESS_FEE_QUOTE_REVERTED",
      },
      {
        /** An empty revert, but the empty-calldata interface check comes back with revert data. */
        label: "a batch the GaslessLayer cannot decode",
        quote: () => (read: StubRead) =>
          Promise.reject(
            read.args?.[0] === "0x"
              ? feeQuoteRevert("UnsupportedFeeQuoteCall", ["0x00000000"])
              : feeQuoteRawRevert("0x"),
          ),
        code: "GASLESS_FEE_QUOTE_REVERTED",
      },
      {
        label: "a GaslessLayer without the multi-wallet interface",
        quote: () => failingQuote(feeQuoteRawRevert("0x")),
        code: "GASLESS_LAYER_INTERFACE_UNSUPPORTED",
      },
    ])("throws for $label before any signature, even under fallback: wallet", async ({ quote, code }) => {
      const { config, readContract, writeContract, signTypedData } = gaslessWriteTestConfig({
        execution: { mode: "gasless", fallback: "wallet" },
      });
      programReads(readContract, { previewFeeQuote: quote() });

      await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS })).rejects.toMatchObject({ code });
      expect(signTypedData).not.toHaveBeenCalled();
      expect(writeContract).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });

    it("still signs and relays when the quote read fails for transport reasons", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
      programReads(readContract, {
        previewFeeQuote: failingQuote(asReadContractError(new HttpRequestError({ url: "https://rpc.invalid" }))),
      });
      programRelaySuccess();

      const hash = await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

      expect(hash).toBe(RELAY_TX_HASH);
      expect(signTypedData).toHaveBeenCalledTimes(1);
      expect(post).toHaveBeenCalledTimes(1);
    });

    it("issues no quote read at all when preflightFee is false", async () => {
      const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless", preflightFee: false } });
      programReads(readContract, { previewFeeQuote: failingQuote(feeQuoteRawRevert("0x")) });
      programRelaySuccess();

      await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS })).resolves.toBe(RELAY_TX_HASH);
      expect(countReads(readContract, "previewFeeQuote")).toBe(0);
    });
  });

  it("refuses to relay when the gateway verifies against a different InstantLayer", async () => {
    const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
    programReads(readContract, { instantLayer: "0x9999999999999999999999999999999999999999" });

    await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS })).rejects.toThrowError(
      /GASLESS_CONFIG_INCOHERENT|InstantLayer/,
    );
  });

  it("emits accepted and broadcast events with the request id", async () => {
    const events: { type: string; requestId?: string }[] = [];
    const { config, readContract } = gaslessWriteTestConfig({
      execution: { mode: "gasless", onEvent: (event: GaslessRelayEvent) => events.push(event) },
    });
    programReads(readContract);
    programRelaySuccess();

    await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

    expect(events.map((event) => event.type)).toEqual(["accepted", "broadcast"]);
    /** Everything needed to resume the workflow after a reload, not just the id. */
    expect(events[0]).toMatchObject({
      requestId: "req-1",
      service: "operations",
      chainId: GASLESS_TEST_CHAIN,
      protocolInstance: "arbitrum-42161-test",
      operationType: "initiateWithdraw",
      owner: TEST_GASLESS_SIGNER,
      walletIds: [0n],
    });
    expect((events[0] as { idempotencyKey?: string }).idempotencyKey).toEqual(expect.any(String));
  });

  describe("caller-owned idempotency key", () => {
    const NETWORK_FAILURE = {
      isAxiosError: true,
      message: "socket hang up",
      config: { url: "/gateway/relay-instant" },
    };

    it("relays a keyed write under the caller's key, even when the chain runs in wallet mode", async () => {
      const { config, readContract, writeContract } = gaslessWriteTestConfig();
      programReads(readContract);
      programRelaySuccess();

      const hash = await initiateWithdraw(config, {
        account: SUB_ACCOUNT,
        parts: PARTS,
        gasless: { idempotencyKey: "action-1" },
      });

      expect(hash).toBe(RELAY_TX_HASH);
      expect((post.mock.calls[0]?.[1] as { idempotencyKey: string }).idempotencyKey).toBe("action-1");
      expect(writeContract).not.toHaveBeenCalled();
    });

    it("reuses the caller's key on the once-only resend after an ambiguous failure", async () => {
      vi.useFakeTimers();
      const { config, readContract } = gaslessWriteTestConfig();
      programReads(readContract);
      programRelaySuccess();
      const succeed = post.getMockImplementation()!;
      post.mockRejectedValueOnce(NETWORK_FAILURE).mockImplementation(succeed);

      const pending = initiateWithdraw(config, {
        account: SUB_ACCOUNT,
        parts: PARTS,
        gasless: { idempotencyKey: "action-1" },
      });
      await vi.advanceTimersByTimeAsync(2_000);

      await expect(pending).resolves.toBe(RELAY_TX_HASH);
      const keys = post.mock.calls.map(([, body]) => (body as { idempotencyKey: string }).idempotencyKey);
      expect(keys).toEqual(["action-1", "action-1"]);
    });

    it("never falls back to the wallet, whatever the chain's fallback default says", async () => {
      const { config, readContract, writeContract } = gaslessWriteTestConfig({
        execution: { mode: "gasless", fallback: "wallet" },
      });
      programReads(readContract);
      post.mockRejectedValue({
        isAxiosError: true,
        message: "conflict",
        response: { status: 409, statusText: "Conflict", data: { detail: { code: "FEE_POLICY_WOULD_REVERT" } } },
        config: { url: "/gateway/relay-instant", method: "post" },
      });

      await expect(
        initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS, gasless: { idempotencyKey: "action-1" } }),
      ).rejects.toMatchObject({ code: "GASLESS_RELAY_SUBMIT_FAILED" });
      expect(writeContract).not.toHaveBeenCalled();
    });

    it.each([
      { label: "enabled: false", gasless: { idempotencyKey: "action-1", enabled: false } },
      { label: 'fallback: "wallet"', gasless: { idempotencyKey: "action-1", fallback: "wallet" as const } },
      { label: "an empty key", gasless: { idempotencyKey: "" } },
      { label: "a key longer than 128 characters", gasless: { idempotencyKey: "k".repeat(129) } },
    ])("rejects $label before any read or prompt", async ({ gasless }) => {
      const { config, readContract, signTypedData, writeContract } = gaslessWriteTestConfig({
        execution: { mode: "gasless" },
      });
      programReads(readContract);

      await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS, gasless })).rejects.toMatchObject({
        code: "GASLESS_IDEMPOTENCY_KEY_INVALID",
      });
      expect(readContract).not.toHaveBeenCalled();
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
      expect(writeContract).not.toHaveBeenCalled();
    });

    it("refuses a keyed write whose calldata is not relayable instead of taking the wallet path", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig();
      programReads(readContract);
      const transfer: GaslessDispatchCall = {
        target: SUB_ACCOUNT,
        callData: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [SUB_ACCOUNT, 1n] }),
      };

      await expect(
        maybeRelayAsGasless(config, {
          gasless: { idempotencyKey: "action-1" },
          signerAccount: SUB_ACCOUNT,
          calls: [transfer],
        }),
      ).rejects.toMatchObject({ code: "GASLESS_NOT_RELAYABLE" });
      expect(signTypedData).not.toHaveBeenCalled();
    });

    it("fixes the signature deadline when the call starts, not when it signs", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-10-19T12:00:00Z"));
      const startedAt = Math.floor(Date.now() / 1000);
      const { config, readContract } = gaslessWriteTestConfig();
      /** The fee quote takes a minute to answer, so signing happens a minute after the call started. */
      programReads(readContract, {
        previewFeeQuote: () => new Promise((resolve) => setTimeout(() => resolve(rawFeeQuote(SUB_ACCOUNT)), 60_000)),
      });
      programRelaySuccess();

      const pending = initiateWithdraw(config, {
        account: SUB_ACCOUNT,
        parts: PARTS,
        gasless: { idempotencyKey: "action-1" },
      });
      await vi.advanceTimersByTimeAsync(61_000);
      await pending;

      const body = post.mock.calls[0]?.[1] as { signedOps: { replayAttackHeader: { deadline: number } }[] };
      expect(body.signedOps[0]?.replayAttackHeader.deadline).toBe(startedAt + 20 * 60);
    });

    it("signs again at once under the same key after an unconfirmed submit, with no nonce-stream wait", async () => {
      vi.useFakeTimers();
      const { config, readContract, signTypedData } = gaslessWriteTestConfig();
      programReads(readContract);
      post.mockRejectedValue(NETWORK_FAILURE);

      const first = initiateWithdraw(config, {
        account: SUB_ACCOUNT,
        parts: PARTS,
        gasless: { idempotencyKey: "action-1" },
      }).catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await first).toMatchObject({ code: "GASLESS_SUBMIT_UNCONFIRMED" });
      const promptsBefore = signTypedData.mock.calls.length;

      programRelaySuccess();
      const retry = initiateWithdraw(config, {
        account: SUB_ACCOUNT,
        parts: PARTS,
        gasless: { idempotencyKey: "action-1" },
      });
      /** No two-minute nonce-stream wait: the retry is sent within the first poll interval. */
      await vi.advanceTimersByTimeAsync(1_000);

      await expect(retry).resolves.toBe(RELAY_TX_HASH);
      expect(signTypedData.mock.calls.length).toBeGreaterThan(promptsBefore);
      const bodies = post.mock.calls.map(([, body]) => body as RelayBody & { idempotencyKey: string });
      expect(bodies.at(-1)?.idempotencyKey).toBe("action-1");
      /** The lost attempt never consumed its nonce, so the retry signs the same one and fills that gap. */
      expect(bodies.at(-1)?.signedOps[0]?.replayAttackHeader.nonce).toBe(
        bodies[0]?.signedOps[0]?.replayAttackHeader.nonce,
      );
    });

    it("recovers a lost $100 margin addition without reserving the retry's unused nonce forever", async () => {
      vi.useFakeTimers();
      const { config, readContract, getBlock, signTypedData, writeContract } = gaslessWriteTestConfig();
      programReads(readContract);
      const send = (idempotencyKey: string) =>
        addMargin(config, { virtualAccount: VIRTUAL_ACCOUNT, amount: 100n * 10n ** 18n, gasless: { idempotencyKey } });
      post.mockRejectedValue(NETWORK_FAILURE);
      const lost = send("margin-1").catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(2_500);
      expect(await lost).toMatchObject({ code: "GASLESS_SUBMIT_UNCONFIRMED" });

      // The first request landed at nonce 6. The retry signs 7 but its key returns the original request.
      consumedNonce = 6n;
      post.mockResolvedValue({ headers: HEADERS, data: { request_id: "req-1", status: "succeeded" } });
      get.mockResolvedValue({ headers: HEADERS, data: { id: "req-1", status: "succeeded", tx_hash: null } });
      await expect(send("margin-1")).rejects.toMatchObject({ code: "GASLESS_SUCCEEDED_WITHOUT_TX" });
      const bodies = post.mock.calls.map(([, body]) => body as RelayBody);
      expect(bodies.map((body) => body.signedOps[0]?.replayAttackHeader.nonce)).toEqual([6, 6, 7]);
      expect(getBlock).not.toHaveBeenCalled();

      const deadline = BigInt(Math.floor(Date.now() / 1000) + GASLESS_SIGNATURE_LIFETIME_SECONDS);
      vi.advanceTimersByTime(3_600_000);
      // Local expiry alone and a node at the last executable block both leave nonce 7 uncertain.
      getBlock.mockResolvedValueOnce({ number: 123n, timestamp: deadline });
      await expect(send("margin-2")).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
      expect(signTypedData).toHaveBeenCalledTimes(2);
      expect(post).toHaveBeenCalledTimes(3);

      getBlock.mockResolvedValueOnce({ number: 124n, timestamp: deadline + 61n });
      post.mockResolvedValue({ headers: HEADERS, data: { request_id: "req-2", status: "queued" } });
      get.mockResolvedValue({ headers: HEADERS, data: { id: "req-2", status: "submitted", tx_hash: RELAY_TX_HASH } });
      await expect(send("margin-2")).resolves.toBe(RELAY_TX_HASH);
      expect(readContract).toHaveBeenCalledWith(
        expect.objectContaining({ functionName: "nonces", args: [SUB_ACCOUNT], blockNumber: 124n }),
      );
      expect(post.mock.calls[3]?.[1]).toMatchObject({
        idempotencyKey: "margin-2",
        signedOps: [{ replayAttackHeader: { nonce: 7 } }],
      });
      expect(writeContract).not.toHaveBeenCalled();
    });

    it("follows a request this config saw accepted under the same key, without signing again", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig({
        execution: { queuedPollMs: 5, submittedPollMs: 5, broadcastTimeoutMs: 50 },
      });
      programReads(readContract);
      post.mockResolvedValue({
        headers: HEADERS,
        data: { request_id: "req-1", status: "queued", paid_fee: "0", remaining_fee_allowance: "0" },
      });
      /** Accepted, but not yet broadcast when the first call stops waiting. */
      get.mockResolvedValue({
        headers: HEADERS,
        data: {
          id: "req-1",
          user_address: TEST_GASLESS_SIGNER,
          operation_type: "initiateWithdraw",
          payload: {},
          status: "queued",
          tx_hash: null,
        },
      });

      await expect(
        initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS, gasless: { idempotencyKey: "action-1" } }),
      ).rejects.toMatchObject({ code: "GASLESS_BROADCAST_TIMEOUT" });
      const promptsBefore = signTypedData.mock.calls.length;

      programRelaySuccess();
      const hash = await initiateWithdraw(config, {
        account: SUB_ACCOUNT,
        parts: PARTS,
        gasless: { idempotencyKey: "action-1" },
      });

      expect(hash).toBe(RELAY_TX_HASH);
      expect(signTypedData.mock.calls.length).toBe(promptsBefore);
      expect(post).toHaveBeenCalledTimes(1);
    });
  });

  it("tracks the request under the billing sub-account's owner, not the signing key", async () => {
    const { config, readContract } = gaslessWriteTestConfig(
      { execution: { mode: "gasless" } },
      { signersByFrom: { [SESSION_KEY]: SESSION_KEY } },
    );
    programReads(readContract);
    programRelaySuccess();

    await maybeRelayAsGasless(config, {
      gasless: true,
      from: SESSION_KEY,
      signerAccount: SUB_ACCOUNT,
      calls: batchCalls(),
    });

    const body = post.mock.calls[0]?.[1] as RelayBody & { userAddress: string; walletIds: string[] };
    /** A session key owns nothing; the workflow belongs to the sub-account's owner. */
    expect(body.userAddress).toBe(TEST_GASLESS_SIGNER);
    /** Ordinary InstantLayer operations always relay from wallet 0, one explicit id per op. */
    expect(body.walletIds).toEqual(["0", "0"]);
  });
  describe("signature lifetime", () => {
    const LIVE_VIRTUAL_ACCOUNT = {
      accountAddress: VIRTUAL_ACCOUNT,
      parentAccount: SUB_ACCOUNT,
      symbolId: 1n,
      isExists: true,
    };

    function signedDeadline(): number | undefined {
      const body = post.mock.calls[0]?.[1] as { signedOps: { replayAttackHeader: { deadline: number } }[] };
      return body.signedOps[0]?.replayAttackHeader.deadline;
    }

    function startAt(): number {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-10-26T12:00:00Z"));
      return Math.floor(Date.now() / 1000);
    }

    it("counts a slow virtual-account lookup against the lifetime", async () => {
      const startedAt = startAt();
      const { config, readContract } = gaslessWriteTestConfig();
      programReads(readContract, {
        getVirtualAccount: () => new Promise((resolve) => setTimeout(() => resolve(LIVE_VIRTUAL_ACCOUNT), 120_000)),
      });
      programRelaySuccess();

      const pending = addMargin(config, {
        virtualAccount: VIRTUAL_ACCOUNT,
        amount: 1n,
        gasless: { idempotencyKey: "action-1" },
      });
      await vi.advanceTimersByTimeAsync(121_000);
      await pending;

      expect(signedDeadline()).toBe(startedAt + GASLESS_SIGNATURE_LIFETIME_SECONDS);
    });

    it("counts a slow Muon fetch inside the action against the lifetime", async () => {
      const startedAt = startAt();
      const { config, readContract } = gaslessWriteTestConfig();
      programReads(readContract);
      programRelaySuccess();
      getDeallocateUpnlSig.mockImplementationOnce(
        () => new Promise((resolve) => setTimeout(() => resolve(UPNL_SIG), 120_000)),
      );

      const pending = deallocateAndInitiateWithdraw(config, {
        account: SUB_ACCOUNT,
        amount: 1_000_000_000_000_000_000n,
        parts: PARTS,
        gasless: { idempotencyKey: "action-1" },
      });
      await vi.advanceTimersByTimeAsync(121_000);
      await pending;

      expect(signedDeadline()).toBe(startedAt + GASLESS_SIGNATURE_LIFETIME_SECONDS);
    });

    it("stops before any prompt when the reads used up the lifetime", async () => {
      startAt();
      const { config, readContract, signTypedData, writeContract } = gaslessWriteTestConfig();
      programReads(readContract, {
        getVirtualAccount: () =>
          new Promise((resolve) =>
            setTimeout(() => resolve(LIVE_VIRTUAL_ACCOUNT), GASLESS_SIGNATURE_LIFETIME_SECONDS * 1_000),
          ),
      });
      programRelaySuccess();

      const pending = addMargin(config, {
        virtualAccount: VIRTUAL_ACCOUNT,
        amount: 1n,
        gasless: { idempotencyKey: "action-1" },
      }).catch((err: unknown) => err);
      await vi.advanceTimersByTimeAsync(GASLESS_SIGNATURE_LIFETIME_SECONDS * 1_000 + 1_000);

      expect(await pending).toMatchObject({ code: "GASLESS_SIGNATURE_WINDOW_EXPIRED" });
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
      expect(writeContract).not.toHaveBeenCalled();
    });

    it("lets an unkeyed write with a wallet fallback take the wallet once the lifetime is used up", async () => {
      startAt();
      const { config, readContract, signTypedData, writeContract } = gaslessWriteTestConfig();
      programReads(readContract, {
        getVirtualAccount: () =>
          new Promise((resolve) =>
            setTimeout(() => resolve(LIVE_VIRTUAL_ACCOUNT), GASLESS_SIGNATURE_LIFETIME_SECONDS * 1_000),
          ),
      });
      programRelaySuccess();

      const pending = addMargin(config, {
        virtualAccount: VIRTUAL_ACCOUNT,
        amount: 1n,
        simulateBeforeWrite: false,
        gasless: { enabled: true, fallback: "wallet" },
      });
      await vi.advanceTimersByTimeAsync(GASLESS_SIGNATURE_LIFETIME_SECONDS * 1_000 + 1_000);

      await expect(pending).resolves.toBe(TEST_GASLESS_TX_HASH);
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
      expect(writeContract).toHaveBeenCalledTimes(1);
    });
  });

  describe("delegation pre-flight", () => {
    it("checks the immediate inner AccountLayer selector for a timelock wrapper", async () => {
      const { config, readContract } = gaslessWriteTestConfig(
        { execution: { mode: "gasless" } },
        { signersByFrom: { [SESSION_KEY]: SESSION_KEY } },
      );
      programReads(readContract);
      programRelaySuccess();
      const coreCall = encodeFunctionData({ abi: symmioAbi, functionName: "allocate", args: [1n] });
      const innerCall = encodeFunctionData({
        abi: accountLayerAbi,
        functionName: "_call",
        args: [SUB_ACCOUNT, [coreCall]],
      });
      const wrappedCall = encodeFunctionData({
        abi: accountLayerAbi,
        functionName: "executeTimelockOp",
        args: [[], innerCall],
      });

      await expect(
        maybeRelayAsGasless(config, {
          gasless: true,
          from: SESSION_KEY,
          signerAccount: SUB_ACCOUNT,
          calls: [
            {
              target: getChainConfig(GASLESS_TEST_CHAIN).addresses.accountLayerAddress,
              callData: wrappedCall,
            },
          ],
        }),
      ).resolves.toBe(RELAY_TX_HASH);
      expect(delegationReads(readContract)).toEqual([[SUB_ACCOUNT, SESSION_KEY, ACCOUNT_CALL_SELECTOR]]);
    });

    it("skips every delegation read when the signer is the sub-account's owner", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
      programReads(readContract);
      programRelaySuccess();

      const hash = await maybeRelayAsGasless(config, {
        gasless: true,
        signerAccount: SUB_ACCOUNT,
        calls: batchCalls(),
      });

      expect(hash).toBe(RELAY_TX_HASH);
      /** The owner needs no delegation: the cached owner read is the only extra call. */
      expect(delegationReads(readContract)).toEqual([]);
      expect(signTypedData).toHaveBeenCalledTimes(2);
      const body = post.mock.calls[0]?.[1] as RelayBody;
      expect(body.signedOps.map((op) => op.signer)).toEqual([TEST_GASLESS_SIGNER, TEST_GASLESS_SIGNER]);
    });

    it("relays for a delegated session key, signing as the key under the sub-account's authority", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig(
        { execution: { mode: "gasless" } },
        { signersByFrom: { [SESSION_KEY]: SESSION_KEY } },
      );
      programReads(readContract);
      programRelaySuccess();

      const hash = await maybeRelayAsGasless(config, {
        gasless: true,
        from: SESSION_KEY,
        signerAccount: SUB_ACCOUNT,
        calls: batchCalls(),
      });

      expect(hash).toBe(RELAY_TX_HASH);
      /** One `isDelegationActive` read per distinct selector, for this key under this sub-account. */
      expect(delegationReads(readContract)).toEqual([
        [SUB_ACCOUNT, SESSION_KEY, DEALLOCATE_SELECTOR],
        [SUB_ACCOUNT, SESSION_KEY, INITIATE_WITHDRAW_SELECTOR],
      ]);
      expect(signTypedData).toHaveBeenCalledTimes(2);

      /**
       * The assertion the whole session-key feature rests on: the operation is
       * SIGNED BY THE SESSION KEY while its authority — `signerAccount`, the
       * account the InstantLayer runs the call under — stays the SUB-ACCOUNT.
       */
      const body = post.mock.calls[0]?.[1] as RelayBody;
      expect(body.signedOps.map((op) => op.signer)).toEqual([SESSION_KEY, SESSION_KEY]);
      expect(body.signedOps.map((op) => op.signerAccount.addr)).toEqual([SUB_ACCOUNT, SUB_ACCOUNT]);
      expect(SESSION_KEY).not.toBe(TEST_GASLESS_SIGNER);
    });

    it("throws GASLESS_SIGNER_NOT_DELEGATED before any signature prompt when a selector is missing", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig(
        { execution: { mode: "gasless" } },
        { signersByFrom: { [SESSION_KEY]: SESSION_KEY } },
      );
      programReads(readContract, {
        isDelegationActive: (read: StubRead) => read.args?.[2] !== INITIATE_WITHDRAW_SELECTOR,
      });
      programRelaySuccess();

      const relay = maybeRelayAsGasless(config, {
        gasless: true,
        from: SESSION_KEY,
        signerAccount: SUB_ACCOUNT,
        calls: batchCalls(),
      });

      await expect(relay).rejects.toThrowError(/GASLESS_SIGNER_NOT_DELEGATED|no active InstantLayer delegation/);
      await expect(relay).rejects.toThrowError(new RegExp(INITIATE_WITHDRAW_SELECTOR));
      /** The point of the pre-flight: the user is never prompted for a signature that cannot land. */
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });

    it("returns null instead of throwing for a missing delegation under fallback: wallet", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig(
        { execution: { mode: "gasless" } },
        { signersByFrom: { [SESSION_KEY]: SESSION_KEY } },
      );
      programReads(readContract, {
        isDelegationActive: (read: StubRead) => read.args?.[2] !== INITIATE_WITHDRAW_SELECTOR,
      });

      const hash = await maybeRelayAsGasless(config, {
        gasless: { enabled: true, fallback: "wallet" },
        from: SESSION_KEY,
        signerAccount: SUB_ACCOUNT,
        calls: batchCalls(),
      });

      expect(hash).toBeNull();
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });

    it("issues no delegation reads at all when preflightDelegation is false", async () => {
      const { config, readContract } = gaslessWriteTestConfig(
        { execution: { mode: "gasless", preflightDelegation: false } },
        { signersByFrom: { [SESSION_KEY]: SESSION_KEY } },
      );
      /** Every delegation would read as inactive — the relay proceeds only because the pre-flight is off. */
      programReads(readContract, { isDelegationActive: false });
      programRelaySuccess();

      const hash = await maybeRelayAsGasless(config, {
        gasless: true,
        from: SESSION_KEY,
        signerAccount: SUB_ACCOUNT,
        calls: batchCalls(),
      });

      expect(hash).toBe(RELAY_TX_HASH);
      expect(delegationReads(readContract)).toEqual([]);
      /** The owner is still read once: it is the request's `userAddress`, not a delegation check. */
      expect(countReads(readContract, "getSubAccount")).toBe(1);
    });
  });

  describe("selector gate", () => {
    /** Real calldata whose selector no relayable write carries. */
    const TRANSFER: GaslessDispatchCall = {
      target: SUB_ACCOUNT,
      callData: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [SUB_ACCOUNT, 1n] }),
    };

    it("sends the whole write to the wallet path when gasless is only the config default", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
      programReads(readContract);
      expect(isGaslessRelayableSelector(slice(TRANSFER.callData, 0, 4))).toBe(false);

      const hash = await maybeRelayAsGasless(config, {
        gasless: undefined,
        signerAccount: SUB_ACCOUNT,
        calls: [...batchCalls(), TRANSFER],
      });

      /** One non-relayable call is enough — a relay batch is atomic, so it never splits. */
      expect(hash).toBeNull();
      expect(readContract).not.toHaveBeenCalled();
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });

    it("refuses an explicit gasless write that carries a non-relayable call", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
      programReads(readContract);

      await expect(
        maybeRelayAsGasless(config, { gasless: true, signerAccount: SUB_ACCOUNT, calls: [...batchCalls(), TRANSFER] }),
      ).rejects.toMatchObject({ code: "GASLESS_NOT_RELAYABLE" });
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });

    it("returns null for an explicit gasless write under fallback: wallet", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig();
      programReads(readContract);

      const hash = await maybeRelayAsGasless(config, {
        gasless: { enabled: true, fallback: "wallet" },
        signerAccount: SUB_ACCOUNT,
        calls: [TRANSFER],
      });

      expect(hash).toBeNull();
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });
  });

  describe("recovering a completed write", () => {
    function setup() {
      const onEvent = vi.fn();
      const { config, readContract, signTypedData, writeContract } = gaslessWriteTestConfig({
        execution: { mode: "gasless", onEvent },
      });
      programReads(readContract);
      const send = (idempotencyKey = "action-1") =>
        initiateWithdraw(config, {
          account: SUB_ACCOUNT,
          parts: PARTS,
          gasless: { idempotencyKey },
        });
      return { send, onEvent, signTypedData, writeContract };
    }

    it("keeps an independent success ahead of a late fee rejection, without wallet fallback", async () => {
      const onEvent = vi.fn();
      const { config, readContract, writeContract } = gaslessWriteTestConfig({
        execution: { mode: "gasless", fallback: "wallet", onEvent },
      });
      programReads(readContract);
      post.mockResolvedValue({ headers: HEADERS, data: { request_id: "req-1", status: "queued" } });
      get
        .mockImplementationOnce(async () => {
          await getGaslessRequest(config, { chainId: GASLESS_TEST_CHAIN, requestId: "req-1" });
          return { headers: HEADERS, data: { id: "req-1", status: "rejected", error_code: "INSUFFICIENT_ALLOWANCE" } };
        })
        .mockResolvedValueOnce({ headers: HEADERS, data: { id: "req-1", status: "succeeded", tx_hash: null } });
      await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS })).rejects.toMatchObject({
        code: "GASLESS_SUCCEEDED_WITHOUT_TX",
        responseData: { request_id: "req-1", status: "succeeded" },
      });
      expect(writeContract).not.toHaveBeenCalled();
      expect(post).toHaveBeenCalledTimes(1);
      expect(onEvent).not.toHaveBeenCalledWith(expect.objectContaining({ type: "terminal", status: "rejected" }));
    });

    it.each(["POST", "GET"])("allows a new action immediately after an identified %s failure", async (source) => {
      const { send, onEvent, signTypedData, writeContract } = setup();
      post.mockResolvedValueOnce({
        headers: HEADERS,
        data: { request_id: "req-1", status: source === "POST" ? "failed" : "queued" },
      });
      if (source === "GET")
        get.mockResolvedValueOnce({
          headers: HEADERS,
          data: { id: "req-1", status: "failed", tx_hash: RELAY_TX_HASH },
        });
      await expect(send()).rejects.toMatchObject({
        code: "GASLESS_RELAY_FAILED",
        responseData: { request_id: "req-1", status: "failed" },
      });
      expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "terminal", status: "failed" }));
      expect(onEvent).not.toHaveBeenCalledWith(expect.objectContaining({ type: "broadcast" }));
      expect(get).toHaveBeenCalledTimes(source === "POST" ? 0 : 1);
      expect(post).toHaveBeenCalledTimes(1);
      post.mockResolvedValueOnce({ headers: HEADERS, data: { request_id: "req-2", status: "queued" } });
      get.mockResolvedValueOnce({
        headers: HEADERS,
        data: { id: "req-2", status: "submitted", tx_hash: RELAY_TX_HASH },
      });
      await expect(send("action-2")).resolves.toBe(RELAY_TX_HASH);
      expect(post).toHaveBeenCalledTimes(2);
      expect(signTypedData).toHaveBeenCalledTimes(2);
      expect(writeContract).not.toHaveBeenCalled();
    });

    it.each(["queued", "succeeded"])(
      "keeps a %s acceptance recoverable when status succeeds without a hash",
      async (status) => {
        const { send, onEvent, signTypedData, writeContract } = setup();
        post.mockResolvedValue({ headers: HEADERS, data: { request_id: "req-1", status } });
        get.mockResolvedValueOnce({ headers: HEADERS, data: { id: "req-1", status: "succeeded" } });
        await expect(send()).rejects.toMatchObject({
          code: "GASLESS_SUCCEEDED_WITHOUT_TX",
          responseData: { request_id: "req-1", status: "succeeded", tx_hash: null },
        });
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "accepted", requestId: "req-1", status }));
        expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "terminal", status: "succeeded" }));

        get.mockResolvedValueOnce({
          headers: HEADERS,
          data: { id: "req-1", status: "succeeded", tx_hash: RELAY_TX_HASH },
        });
        await expect(send()).resolves.toBe(RELAY_TX_HASH);
        expect(get).toHaveBeenLastCalledWith("/req-1", expect.anything());
        expect(post).toHaveBeenCalledTimes(1);
        expect(signTypedData).toHaveBeenCalledTimes(1);
        expect(writeContract).not.toHaveBeenCalled();
      },
    );

    it("keeps a replay's success across unavailable, conflicting and unrelated status reads", async () => {
      const { send, onEvent, signTypedData, writeContract } = setup();
      post.mockResolvedValue({ headers: HEADERS, data: { request_id: "req-1", status: "succeeded" } });
      get
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce({ headers: HEADERS, data: { id: "req-1", status: "failed" } })
        .mockResolvedValueOnce({ headers: HEADERS, data: { id: "other", status: "succeeded", tx_hash: RELAY_TX_HASH } })
        .mockResolvedValueOnce({
          headers: HEADERS,
          data: { id: "req-1", status: "submitted", tx_hash: RELAY_TX_HASH },
        });
      for (let attempt = 0; attempt < 4; attempt++) {
        await expect(send()).rejects.toMatchObject({
          code: "GASLESS_SUCCEEDED_WITHOUT_TX",
          responseData: { request_id: "req-1", status: "succeeded", tx_hash: null },
        });
      }
      expect(get).toHaveBeenCalledTimes(4);
      expect(post).toHaveBeenCalledTimes(1);
      expect(signTypedData).toHaveBeenCalledTimes(1);
      expect(onEvent).not.toHaveBeenCalledWith(expect.objectContaining({ type: "broadcast" }));
      expect(writeContract).not.toHaveBeenCalled();
    });
  });

  describe("terminal without a broadcast", () => {
    const ERROR_MESSAGE = "operational-fee allowance exhausted";

    /** Accept the relay, then report a terminal record that never got a transaction. */
    function programTerminal(status: "rejected" | "failed" | "reverted", errorCode: string): void {
      post.mockResolvedValue({
        headers: HEADERS,
        data: { request_id: "req-1", status: "queued", paid_fee: "0", remaining_fee_allowance: "0" },
      });
      get.mockResolvedValue({
        headers: HEADERS,
        data: {
          id: "req-1",
          user_address: TEST_GASLESS_SIGNER,
          operation_type: "initiateWithdraw",
          payload: {},
          status,
          tx_hash: null,
          error_code: errorCode,
          error_message: ERROR_MESSAGE,
        },
      });
    }

    it("throws GASLESS_RELAY_REJECTED carrying the stored record, and reports the terminal", async () => {
      const events: GaslessRelayEvent[] = [];
      const { config, readContract, writeContract } = gaslessWriteTestConfig({
        execution: { mode: "gasless", onEvent: (event: GaslessRelayEvent) => events.push(event) },
      });
      programReads(readContract);
      programTerminal("rejected", "INSUFFICIENT_ALLOWANCE");

      const error = await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS }).catch((err: unknown) => err);

      expect(error).toBeInstanceOf(SymmApiError);
      expect(error).toMatchObject({
        code: "GASLESS_RELAY_REJECTED",
        responseData: {
          request_id: "req-1",
          status: GaslessRequestStatus.REJECTED,
          error_code: "INSUFFICIENT_ALLOWANCE",
          error_message: ERROR_MESSAGE,
        },
      });
      expect((error as SymmApiError).message).toContain(ERROR_MESSAGE);
      /** Consumers read the vendor cause off the error instead of parsing its message. */
      expect(parseGaslessErrorDetail(error)?.code).toBe("INSUFFICIENT_ALLOWANCE");
      expect(writeContract).not.toHaveBeenCalled();
      expect(events.map((event) => event.type)).toEqual(["accepted", "terminal"]);
      expect(events[1]).toMatchObject({ requestId: "req-1", status: GaslessRequestStatus.REJECTED, txHash: null });
    });

    it("falls back to the wallet for a confirmed fee-limit rejection under fallback: wallet — nothing was broadcast", async () => {
      const { config, readContract, writeContract } = gaslessWriteTestConfig({
        execution: { mode: "gasless", fallback: "wallet" },
      });
      programReads(readContract);
      programTerminal("rejected", "INSUFFICIENT_ALLOWANCE");

      const hash = await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

      expect(hash).toBe(TEST_GASLESS_TX_HASH);
      expect(writeContract).toHaveBeenCalledTimes(1);
    });

    it.each([
      {
        label: "a rejection with a non-fee cause",
        status: "rejected",
        errorCode: "SIMULATION_REVERTED",
        code: "GASLESS_RELAY_REJECTED",
      },
      {
        label: "a revert with an omitted transaction hash",
        status: "reverted",
        errorCode: "EXECUTION_REVERTED",
        code: "GASLESS_RELAY_REVERTED",
      },
      {
        label: "a failure, even with a fee-limit code",
        status: "failed",
        errorCode: "INSUFFICIENT_ALLOWANCE",
        code: "GASLESS_RELAY_FAILED",
      },
    ] as const)(
      "never falls back after acceptance for $label, even under fallback: wallet",
      async ({ status, errorCode, code }) => {
        const { config, readContract, writeContract } = gaslessWriteTestConfig({
          execution: { mode: "gasless", fallback: "wallet" },
        });
        programReads(readContract);
        programTerminal(status, errorCode);

        await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS })).rejects.toMatchObject({ code });
        expect(writeContract).not.toHaveBeenCalled();
      },
    );
  });

  describe("per-config caches", () => {
    const SUB_ACCOUNT_RECORD = {
      accountAddress: SUB_ACCOUNT,
      owner: TEST_GASLESS_SIGNER,
      name: "Main",
      isExists: true,
      singleVAMode: false,
      affiliate: SUB_ACCOUNT,
      symmioCore: SUB_ACCOUNT,
    };

    it("probes gateway coherence once per config and chain", async () => {
      const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
      programReads(readContract);
      programRelaySuccess();

      await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });
      await initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS });

      expect(post).toHaveBeenCalledTimes(2);
      expect(countReads(readContract, "instantLayer")).toBe(1);
    });

    it("probes again after a transient coherence-read failure instead of caching it", async () => {
      const { config, readContract } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
      const registryInstantLayer = getChainConfig(GASLESS_TEST_CHAIN).addresses.instantLayerAddress;
      let probes = 0;
      programReads(readContract, {
        instantLayer: () => (probes++ === 0 ? Promise.reject(new Error("rpc timeout")) : registryInstantLayer),
      });
      programRelaySuccess();

      await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS })).rejects.toThrow("rpc timeout");
      await expect(initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS })).resolves.toBe(RELAY_TX_HASH);
      expect(probes).toBe(2);
    });

    it("rejects a concurrent write that joined an in-flight probe of an incoherent gateway", async () => {
      const { config, readContract, signTypedData } = gaslessWriteTestConfig({ execution: { mode: "gasless" } });
      let answerProbe!: (instantLayer: Address) => void;
      const probe = new Promise<Address>((resolve) => {
        answerProbe = resolve;
      });
      programReads(readContract, { instantLayer: () => probe });
      programRelaySuccess();

      const writes = Promise.allSettled([
        initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS }),
        initiateWithdraw(config, { account: SUB_ACCOUNT, parts: PARTS }),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 0));
      /** Both writes are parked on the one in-flight probe. */
      expect(countReads(readContract, "instantLayer")).toBe(1);

      answerProbe("0x9999999999999999999999999999999999999999");
      const settled = await writes;

      /** A cached copy that swallowed the rejection would wave the second write through to a signature. */
      expect(settled.map((write) => write.status)).toEqual(["rejected", "rejected"]);
      for (const write of settled) {
        expect((write as PromiseRejectedResult).reason).toMatchObject({ code: "GASLESS_CONFIG_INCOHERENT" });
      }
      expect(signTypedData).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });

    it("reads a sub-account's owner once across relays signed by a session key", async () => {
      const { config, readContract } = gaslessWriteTestConfig(
        { execution: { mode: "gasless" } },
        { signersByFrom: { [SESSION_KEY]: SESSION_KEY } },
      );
      programReads(readContract);
      programRelaySuccess();
      const relay = () =>
        maybeRelayAsGasless(config, {
          gasless: true,
          from: SESSION_KEY,
          signerAccount: SUB_ACCOUNT,
          calls: batchCalls(),
        });

      await relay();
      await relay();

      expect(post).toHaveBeenCalledTimes(2);
      expect(countReads(readContract, "getSubAccount")).toBe(1);
    });

    it("reads the owner again after a transient failure instead of caching it", async () => {
      const { config, readContract } = gaslessWriteTestConfig(
        { execution: { mode: "gasless" } },
        { signersByFrom: { [SESSION_KEY]: SESSION_KEY } },
      );
      let ownerReads = 0;
      programReads(readContract, {
        getSubAccount: () => (ownerReads++ === 0 ? Promise.reject(new Error("rpc timeout")) : SUB_ACCOUNT_RECORD),
      });
      programRelaySuccess();
      const relay = () =>
        maybeRelayAsGasless(config, {
          gasless: true,
          from: SESSION_KEY,
          signerAccount: SUB_ACCOUNT,
          calls: batchCalls(),
        });

      await expect(relay()).rejects.toThrow("rpc timeout");
      await expect(relay()).resolves.toBe(RELAY_TX_HASH);
      expect(ownerReads).toBe(2);
    });
  });
});
