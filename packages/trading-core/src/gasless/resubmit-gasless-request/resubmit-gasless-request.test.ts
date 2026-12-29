import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  blocksGaslessNonceStream,
  getGaslessPendingAcceptance,
  readGaslessStreamNonce,
  submitOnGaslessNonceStreams,
} from "../nonce-lock";
import { GASLESS_TEST_CHAIN, TEST_GASLESS, gaslessTestConfig } from "../test/config";
import { GaslessRequestStatus } from "../types";
import type { GaslessUnconfirmedSubmit } from "../unconfirmed-submit";

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));

vi.mock("axios", () => ({
  default: { post, get },
  isAxiosError: (err: unknown) => Boolean((err as { isAxiosError?: boolean })?.isAxiosError),
}));

import { resubmitGaslessRequest } from "./resubmit-gasless-request";

const OWNER = "0x1111111111111111111111111111111111111111" as const;
const DEPOSIT_ADDRESS = "0x5555555555555555555555555555555555555555" as const;
const HEADERS = { "x-gaslessq-protocol-instance": TEST_GASLESS.protocolInstance };

/** The body of a relay submit, exactly as `relayInstantOperations` serialized it. */
const RELAY_BODY = {
  idempotencyKey: "key-1",
  userAddress: OWNER,
  operationType: "addMargin",
  signedOps: [{ signer: OWNER }],
  signatures: [`0x${"ab".repeat(65)}`],
  walletIds: ["0", "2"],
};

const RELAY_SUBMIT: GaslessUnconfirmedSubmit = {
  chainId: GASLESS_TEST_CHAIN,
  service: "operations",
  path: "/gateway/relay-instant",
  body: RELAY_BODY,
  idempotencyKey: "key-1",
};

const DEPOSIT_SUBMIT: GaslessUnconfirmedSubmit = {
  chainId: GASLESS_TEST_CHAIN,
  service: "deposits",
  path: "/deposit-settlements/existing-account",
  body: { idempotencyKey: "dep-key", owner: OWNER, walletId: "1", subAccount: OWNER },
  idempotencyKey: "dep-key",
};

describe("resubmitGaslessRequest", () => {
  beforeEach(() => {
    post.mockReset();
    get.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("resends the recorded bytes, unchanged, under the recorded key", async () => {
    const { config } = gaslessTestConfig();
    post.mockResolvedValue({ headers: HEADERS, data: { request_id: "req-1", status: "queued" } });

    const receipt = await resubmitGaslessRequest(config, RELAY_SUBMIT);

    expect(post).toHaveBeenCalledTimes(1);
    const [path, body] = post.mock.calls[0] ?? [];
    expect(path).toBe("/gateway/relay-instant");
    /** A protected copy preserves the exact JSON while excluding mutations during async reads/persistence. */
    expect(JSON.stringify(body)).toBe(JSON.stringify(RELAY_BODY));
    expect(receipt).toMatchObject({
      requestId: "req-1",
      status: GaslessRequestStatus.QUEUED,
      idempotencyKey: "key-1",
      owner: OWNER,
      protocolInstance: TEST_GASLESS.protocolInstance,
    });
    expect((receipt as { walletIds: readonly bigint[] }).walletIds).toEqual([0n, 2n]);
  });

  async function lostBatch(callerOwnedKey = true) {
    const { config } = gaslessTestConfig();
    const streams = [
      { key: "instant", signedNonce: 6n },
      { key: "wallet", signedNonce: 3n },
    ];
    const lost = { code: "GASLESS_SUBMIT_UNCONFIRMED", responseData: RELAY_SUBMIT };
    await expect(
      submitOnGaslessNonceStreams(
        config,
        streams,
        {
          chainId: GASLESS_TEST_CHAIN,
          service: "operations",
          idempotencyKey: "key-1",
          callerOwnedKey,
          deadline: BigInt(Math.floor(Date.now() / 1000) + 600),
        },
        async () => {
          throw lost;
        },
        blocksGaslessNonceStream,
      ),
    ).rejects.toBe(lost);
    return { config, streams };
  }

  it("links only a byte-identical replay under the original key, including while a stream is waiting", async () => {
    vi.useFakeTimers();
    const { config, streams } = await lostBatch();
    post.mockResolvedValue({ headers: HEADERS, data: { request_id: "req-1", status: "failed" } });

    await resubmitGaslessRequest(config, { ...RELAY_SUBMIT, body: { ...RELAY_BODY, signatures: [] } });
    await resubmitGaslessRequest(config, { ...RELAY_SUBMIT, idempotencyKey: "other" });
    expect(getGaslessPendingAcceptance(config, ["instant", "wallet"], "key-1")).toBeNull();

    // Another action is already waiting for one of the two streams.
    const waiting = readGaslessStreamNonce(config, "instant", async () => 5n, "fresh");
    await vi.advanceTimersByTimeAsync(1);
    const replay = await resubmitGaslessRequest(config, JSON.parse(JSON.stringify(RELAY_SUBMIT)));
    for (const { key } of streams) {
      expect(getGaslessPendingAcceptance(config, [key], "key-1")).toEqual(replay);
    }
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(waiting).resolves.toBe(5n);
    await expect(readGaslessStreamNonce(config, "wallet", async () => 2n, "fresh")).resolves.toBe(2n);
  });

  it.each([
    { status: "succeeded", duringRetry: false },
    { status: "failed", duringRetry: false },
    { status: "succeeded", duringRetry: true },
  ])(
    "keeps an earlier exact replay reporting $status across a second ambiguous attempt (duringRetry=$duringRetry)",
    async ({ status, duringRetry }) => {
      vi.useFakeTimers();
      const { config, streams } = await lostBatch();
      const other = { ...RELAY_SUBMIT, body: { ...RELAY_BODY, signatures: [`0x${"bc".repeat(65)}`] } };
      const lost = { code: "GASLESS_SUBMIT_UNCONFIRMED", responseData: other };
      post.mockResolvedValue({ headers: HEADERS, data: { request_id: "req-1", status } });
      get.mockResolvedValue({ headers: HEADERS, data: { id: "req-1", status, tx_hash: null } });
      await expect(
        submitOnGaslessNonceStreams(
          config,
          streams.map(({ key, signedNonce }) => ({ key, signedNonce: signedNonce + 1n })),
          {
            chainId: GASLESS_TEST_CHAIN,
            service: "operations",
            idempotencyKey: "key-1",
            callerOwnedKey: true,
            deadline: BigInt(Math.floor(Date.now() / 1000) + 600),
          },
          async () => {
            if (duringRetry) await resubmitGaslessRequest(config, RELAY_SUBMIT);
            throw lost;
          },
          blocksGaslessNonceStream,
        ),
      ).rejects.toBe(lost);
      if (!duringRetry) await resubmitGaslessRequest(config, RELAY_SUBMIT);
      if (status === "succeeded") vi.advanceTimersByTime(700_000);
      for (const { key, signedNonce } of streams) {
        expect(getGaslessPendingAcceptance(config, [key], "key-1")).toMatchObject({ requestId: "req-1", status });
        const next = readGaslessStreamNonce(config, key, async () => signedNonce - 1n, "fresh");
        if (status === "succeeded") await expect(next).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
        else await expect(next).resolves.toBe(signedNonce - 1n);
      }
    },
  );

  it("frees a recovered queued request when a later replay reports failed for the same ID", async () => {
    const { config } = await lostBatch();
    post
      .mockResolvedValueOnce({ headers: HEADERS, data: { request_id: "req-1", status: "queued" } })
      .mockResolvedValueOnce({ headers: HEADERS, data: { request_id: "req-1", status: "failed" } });

    const queued = await resubmitGaslessRequest(config, RELAY_SUBMIT);
    // Mutating the public receipt is not a service verdict.
    queued.status = GaslessRequestStatus.FAILED;
    const lookup = () => getGaslessPendingAcceptance(config, ["instant"], "key-1");
    expect(lookup()?.status).toBe(GaslessRequestStatus.QUEUED);
    await resubmitGaslessRequest(config, RELAY_SUBMIT);
    expect(lookup()?.status).toBe(GaslessRequestStatus.FAILED);
    await expect(readGaslessStreamNonce(config, "instant", async () => 5n, "fresh")).resolves.toBe(5n);
  });

  it.each([true, false])(
    "preserves successful POST nonce evidence after replay with callerOwnedKey=%s",
    async (callerOwnedKey) => {
      const { config } = await lostBatch(callerOwnedKey);
      post.mockResolvedValue({ headers: HEADERS, data: { request_id: "req-1", status: "succeeded" } });
      get.mockResolvedValue({ headers: HEADERS, data: { id: "req-1", status: "succeeded", tx_hash: null } });
      await resubmitGaslessRequest(config, RELAY_SUBMIT);
      expect(getGaslessPendingAcceptance(config, ["instant"], "key-1")?.status).toBe(GaslessRequestStatus.SUCCEEDED);

      const next = readGaslessStreamNonce(config, "instant", async () => 5n, "fresh");
      if (callerOwnedKey) await expect(next).rejects.toMatchObject({ code: "GASLESS_NONCE_STREAM_BUSY" });
      else await expect(next).resolves.toBe(6n);
      expect(get).toHaveBeenCalledTimes(callerOwnedKey ? 1 : 0);
    },
  );

  it("verifies a deposit replay against the wallet it was recorded for, reading the address first", async () => {
    const { config, readContract } = gaslessTestConfig();
    readContract.mockResolvedValue(DEPOSIT_ADDRESS);
    post.mockResolvedValue({
      headers: HEADERS,
      data: { request_id: "dep-1", status: "queued", wallet_id: "1", deposit_address: DEPOSIT_ADDRESS },
    });

    const receipt = await resubmitGaslessRequest(config, DEPOSIT_SUBMIT);

    expect(readContract).toHaveBeenCalled();
    expect(receipt).toMatchObject({ requestId: "dep-1", walletId: 1n, owner: OWNER, idempotencyKey: "dep-key" });
  });

  it("refuses a deposit replay whose acceptance names another wallet", async () => {
    const { config, readContract } = gaslessTestConfig();
    readContract.mockResolvedValue(DEPOSIT_ADDRESS);
    post.mockResolvedValue({
      headers: HEADERS,
      data: { request_id: "dep-1", status: "queued", wallet_id: "7", deposit_address: DEPOSIT_ADDRESS },
    });

    await expect(resubmitGaslessRequest(config, DEPOSIT_SUBMIT)).rejects.toMatchObject({
      code: "GASLESS_DEPOSIT_WALLET_MISMATCH",
    });
  });

  it("refuses a record that is not a submit this SDK produced", async () => {
    const { config } = gaslessTestConfig();

    await expect(resubmitGaslessRequest(config, { ...RELAY_SUBMIT, body: "not a body" })).rejects.toMatchObject({
      code: "GASLESS_RESUBMIT_BODY_INVALID",
    });
    await expect(
      resubmitGaslessRequest(config, { ...RELAY_SUBMIT, body: { ...RELAY_BODY, userAddress: undefined } }),
    ).rejects.toMatchObject({ code: "GASLESS_RESUBMIT_BODY_INVALID" });
    expect(post).not.toHaveBeenCalled();
  });

  it("reports a replay that is itself inconclusive as unconfirmed again", async () => {
    vi.useFakeTimers();
    const { config } = gaslessTestConfig();
    post.mockRejectedValue({
      isAxiosError: true,
      message: "socket hang up",
      config: { url: "/gateway/relay-instant" },
    });

    const replay = resubmitGaslessRequest(config, RELAY_SUBMIT).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(2_000);

    expect(await replay).toMatchObject({ code: "GASLESS_SUBMIT_UNCONFIRMED" });
    expect(post).toHaveBeenCalledTimes(2);
  });
});
