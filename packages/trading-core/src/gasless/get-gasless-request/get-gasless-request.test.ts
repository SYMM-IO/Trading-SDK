import { beforeEach, describe, expect, it, vi } from "vitest";
import { SymmApiError } from "../../shared/errors/symm-error";
import { confirmGaslessRequest } from "../confirm-gasless-request/confirm-gasless-request";
import { readGaslessStreamNonce, submitOnGaslessNonceStream } from "../nonce-lock";
import { GASLESS_TEST_CHAIN, TEST_GASLESS, TEST_GASLESS_TX_HASH, gaslessTestConfig } from "../test/config";
import { GaslessRequestStatus } from "../types";
import { waitForGaslessRequest } from "../wait-for-gasless-request/wait-for-gasless-request";

const get = vi.hoisted(() => vi.fn());

vi.mock("axios", () => ({
  default: { get },
  isAxiosError: (err: unknown) => Boolean((err as { isAxiosError?: boolean })?.isAxiosError),
}));

import { getGaslessRequest } from "./get-gasless-request";

const HEADERS = { "x-gaslessq-protocol-instance": TEST_GASLESS.protocolInstance };

async function acceptedRequest(status: GaslessRequestStatus) {
  const { config } = gaslessTestConfig();
  await submitOnGaslessNonceStream(
    config,
    "stream",
    {
      signedNonce: 6n,
      deadline: BigInt(Math.floor(Date.now() / 1000) + 600),
      chainId: GASLESS_TEST_CHAIN,
      service: "operations",
      idempotencyKey: "key-1",
      callerOwnedKey: true,
    },
    async () => ({
      requestId: "req-1",
      status,
      idempotencyKey: "key-1",
      protocolInstance: null,
      owner: TEST_GASLESS.gaslessLayerAddress,
      walletIds: [0n],
      paidFee: null,
      remainingFeeAllowance: null,
    }),
    () => true,
  );
  return config;
}

describe("getGaslessRequest", () => {
  beforeEach(() => {
    get.mockReset();
  });

  it("uses a matching standalone failed status immediately on the next action", async () => {
    const config = await acceptedRequest(GaslessRequestStatus.QUEUED);
    get.mockResolvedValue({ headers: HEADERS, data: { id: "req-1", status: "failed" } });
    await getGaslessRequest(config, { chainId: GASLESS_TEST_CHAIN, requestId: "req-1" });
    await expect(readGaslessStreamNonce(config, "stream", async () => 5n, "key-2")).resolves.toBe(5n);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("keeps a successful acceptance on a contradictory confirmation, then reads its hash", async () => {
    const config = await acceptedRequest(GaslessRequestStatus.SUCCEEDED);
    const onUpdate = vi.fn();
    const parameters = { chainId: GASLESS_TEST_CHAIN, requestId: "req-1", onUpdate, timeoutMs: 1 };
    get.mockResolvedValueOnce({ headers: HEADERS, data: { id: "req-1", status: "failed" } }).mockResolvedValueOnce({
      headers: HEADERS,
      data: { id: "req-1", status: "succeeded", tx_hash: TEST_GASLESS_TX_HASH },
    });
    await expect(confirmGaslessRequest(config, parameters)).rejects.toMatchObject({
      code: "GASLESS_SUCCEEDED_WITHOUT_TX",
      responseData: { request_id: "req-1", status: "succeeded" },
    });
    expect(onUpdate).not.toHaveBeenCalled();
    await expect(confirmGaslessRequest(config, parameters)).resolves.toMatchObject({ txHash: TEST_GASLESS_TX_HASH });
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("reuses a successful final hash for confirmation even if the next read is stale", async () => {
    const { config } = gaslessTestConfig();
    const parameters = { chainId: GASLESS_TEST_CHAIN, requestId: "req-1" };
    get
      .mockResolvedValueOnce({
        headers: HEADERS,
        data: { id: "req-1", status: "succeeded", tx_hash: TEST_GASLESS_TX_HASH },
      })
      .mockResolvedValueOnce({ headers: HEADERS, data: { id: "req-1", status: "failed" } });
    await getGaslessRequest(config, parameters);
    const onUpdate = vi.fn();
    await expect(confirmGaslessRequest(config, { ...parameters, onUpdate })).resolves.toMatchObject({
      txHash: TEST_GASLESS_TX_HASH,
    });
    expect(onUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ status: "succeeded", txHash: TEST_GASLESS_TX_HASH }),
    );
    expect(get).toHaveBeenCalledTimes(1);
  });

  it.each([null, TEST_GASLESS_TX_HASH])(
    "reports a concurrently observed success once when the original GET fails (hash %s)",
    async (txHash) => {
      const { config } = gaslessTestConfig();
      const parameters = { chainId: GASLESS_TEST_CHAIN, requestId: "req-1" };
      const onUpdate = vi.fn();
      get
        .mockImplementationOnce(async () => {
          await getGaslessRequest(config, parameters);
          return { headers: HEADERS, data: { id: "other", status: "queued" } };
        })
        .mockResolvedValueOnce({ headers: HEADERS, data: { id: "req-1", status: "succeeded", tx_hash: txHash } });

      const confirmation = confirmGaslessRequest(config, { ...parameters, onUpdate });
      if (txHash) await expect(confirmation).resolves.toMatchObject({ txHash });
      else await expect(confirmation).rejects.toMatchObject({ code: "GASLESS_SUCCEEDED_WITHOUT_TX" });
      expect(onUpdate).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ requestId: "req-1", status: "succeeded", txHash }),
      );
    },
  );

  it("waits for a usable broadcast hash while a request is submitted", async () => {
    const { config } = gaslessTestConfig();
    const data = { id: "req-1", status: "submitted" };
    get
      .mockResolvedValueOnce({ headers: HEADERS, data: { ...data, tx_hash: "0x" } })
      .mockResolvedValueOnce({ headers: HEADERS, data: { ...data, tx_hash: TEST_GASLESS_TX_HASH } });
    await expect(
      waitForGaslessRequest(config, {
        chainId: GASLESS_TEST_CHAIN,
        requestId: "req-1",
        until: "broadcast",
        submittedPollMs: 0,
      }),
    ).resolves.toMatchObject({ status: "submitted", txHash: TEST_GASLESS_TX_HASH });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it.each(["", "0x", "0xabc", `0x${"a".repeat(63)}`, `0x${"z".repeat(64)}`, 123])(
    "keeps success recoverable when the hash is malformed (%s)",
    async (txHash) => {
      const { config } = gaslessTestConfig();
      const parameters = { chainId: GASLESS_TEST_CHAIN, requestId: "req-1" };
      const data = { id: "req-1", status: "succeeded" };
      get
        .mockResolvedValueOnce({ headers: HEADERS, data: { ...data, tx_hash: txHash } })
        .mockResolvedValueOnce({ headers: HEADERS, data: { ...data, tx_hash: TEST_GASLESS_TX_HASH } });
      await expect(confirmGaslessRequest(config, parameters)).rejects.toMatchObject({
        code: "GASLESS_SUCCEEDED_WITHOUT_TX",
        responseData: { request_id: "req-1", status: "succeeded", tx_hash: null },
      });
      await expect(confirmGaslessRequest(config, parameters)).resolves.toMatchObject({ txHash: TEST_GASLESS_TX_HASH });
    },
  );

  it.each([
    { id: "other", status: "failed" },
    { status: "succeeded", tx_hash: TEST_GASLESS_TX_HASH },
    { request_id: "req-1", deposit_address: "0xvault", status: "succeeded" },
  ])("rejects a status outside the requested service and ID: %j", async (data) => {
    const { config } = gaslessTestConfig();
    get.mockResolvedValue({ headers: HEADERS, data });
    await expect(getGaslessRequest(config, { chainId: GASLESS_TEST_CHAIN, requestId: "req-1" })).rejects.toMatchObject({
      code: "GASLESS_STATUS_FETCH_FAILED",
    });
  });

  it("fetches the operations record and normalizes it", async () => {
    const { config } = gaslessTestConfig();
    get.mockResolvedValue({
      headers: HEADERS,
      data: {
        id: "req-1",
        user_address: "0xuser",
        operation_type: "initiateWithdraw",
        payload: {},
        status: "submitted",
        tx_hash: TEST_GASLESS_TX_HASH,
        error_code: null,
        error_message: null,
        idempotency_key: "key-1",
        created_at: "2026-09-04T00:00:00Z",
        updated_at: "2026-09-04T00:00:01Z",
      },
    });

    const request = await getGaslessRequest(config, { chainId: GASLESS_TEST_CHAIN, requestId: "req-1" });

    expect(get).toHaveBeenCalledWith(
      "/req-1",
      expect.objectContaining({
        baseURL: `${TEST_GASLESS.url}/v1/instances/${TEST_GASLESS.protocolInstance}/operations`,
        headers: expect.objectContaining({ Authorization: `Bearer ${TEST_GASLESS.apiKey}` }),
      }),
    );
    expect(request).toEqual({
      service: "operations",
      requestId: "req-1",
      status: GaslessRequestStatus.SUBMITTED,
      txHash: TEST_GASLESS_TX_HASH,
      errorCode: null,
      errorMessage: null,
      operationType: "initiateWithdraw",
      accountId: null,
      feeAmountRaw: null,
      idempotencyKey: "key-1",
      owner: "0xuser",
      walletIds: [],
      createdAt: "2026-09-04T00:00:00Z",
      updatedAt: "2026-09-04T00:00:01Z",
    });
  });

  it("maps a stored batch's wallet ids, and a historical row without them to zeros", async () => {
    const { config } = gaslessTestConfig();
    get.mockResolvedValue({
      headers: HEADERS,
      data: {
        id: "req-2",
        user_address: "0xuser",
        operation_type: "gaslessqWalletExecute",
        account_id: "0xaccount",
        fee_amount_raw: "1500",
        payload: { wallet_ids: ["0", "2"] },
        status: "queued",
      },
    });

    const selected = await getGaslessRequest(config, { chainId: GASLESS_TEST_CHAIN, requestId: "req-2" });
    expect(selected.walletIds).toEqual([0n, 2n]);
    expect(selected.service === "operations" && selected.accountId).toBe("0xaccount");
    expect(selected.service === "operations" && selected.feeAmountRaw).toBe(1_500n);

    get.mockResolvedValue({
      headers: HEADERS,
      data: {
        id: "req-3",
        user_address: "0xuser",
        operation_type: "addMargin",
        payload: { signed_ops: [{}, {}] },
        status: "queued",
      },
    });

    const historical = await getGaslessRequest(config, { chainId: GASLESS_TEST_CHAIN, requestId: "req-3" });
    expect(historical.walletIds).toEqual([0n, 0n]);
  });

  it("normalizes a deposits record (request_id key) when service is deposits", async () => {
    const { config } = gaslessTestConfig();
    get.mockResolvedValue({
      headers: HEADERS,
      data: {
        request_id: "dep-1",
        wallet_address: "0xwallet",
        deposit_address: "0xvault",
        payload: {},
        status: "rejected",
        error_code: "DEPOSIT_BELOW_MINIMUM",
        error_message: "underfunded",
      },
    });

    const request = await getGaslessRequest(config, {
      chainId: GASLESS_TEST_CHAIN,
      requestId: "dep-1",
      service: "deposits",
    });

    expect(get).toHaveBeenCalledWith(
      "/dep-1",
      expect.objectContaining({
        baseURL: `${TEST_GASLESS.url}/v1/instances/${TEST_GASLESS.protocolInstance}/deposits`,
      }),
    );
    expect(request.requestId).toBe("dep-1");
    expect(request.status).toBe(GaslessRequestStatus.REJECTED);
    expect(request.errorCode).toBe("DEPOSIT_BELOW_MINIMUM");
    expect(request.service).toBe("deposits");
    expect(request.service === "deposits" && request.depositAddress).toBe("0xvault");
    /** `wallet_address` is the owner, and a record without `wallet_id` means wallet 0. */
    expect(request.owner).toBe("0xwallet");
    expect(request.service === "deposits" && request.walletId).toBe(0n);
    expect(request.walletIds).toEqual([0n]);
  });

  it("reads a deposits record's wallet id and raw amounts", async () => {
    const { config } = gaslessTestConfig();
    get.mockResolvedValue({
      headers: HEADERS,
      data: {
        request_id: "dep-2",
        tx_hash: "0x",
        wallet_id: "3",
        wallet_address: "0xwallet",
        deposit_address: "0xvault",
        account_name: "Main",
        amount_raw: "50000",
        fee_raw: "30000",
        credited_raw: "20000",
        payload: {},
        status: "succeeded",
      },
    });

    const request = await getGaslessRequest(config, {
      chainId: GASLESS_TEST_CHAIN,
      requestId: "dep-2",
      service: "deposits",
    });

    expect(request.service === "deposits" && request.walletId).toBe(3n);
    expect(request.txHash).toBeNull();
    expect(request.walletIds).toEqual([3n]);
    expect(request.service === "deposits" && request.accountName).toBe("Main");
    expect(request.service === "deposits" && request.amountRaw).toBe(50_000n);
    expect(request.service === "deposits" && request.feeRaw).toBe(30_000n);
    expect(request.service === "deposits" && request.creditedRaw).toBe(20_000n);
  });

  it("throws on an unknown status value instead of polling forever", async () => {
    const { config } = gaslessTestConfig();
    get.mockResolvedValue({
      headers: HEADERS,
      data: { id: "req-1", user_address: "0x", operation_type: "x", payload: {}, status: "mystery" },
    });

    await expect(getGaslessRequest(config, { chainId: GASLESS_TEST_CHAIN, requestId: "req-1" })).rejects.toThrowError(
      /GASLESS_STATUS_UNKNOWN|mystery/,
    );
  });

  it("fails closed when the response reports a different protocol instance", async () => {
    const { config } = gaslessTestConfig();
    get.mockResolvedValue({
      headers: { "x-gaslessq-protocol-instance": "arbitrum-42161-other" },
      data: { id: "req-1", user_address: "0x", operation_type: "x", payload: {}, status: "queued" },
    });

    await expect(getGaslessRequest(config, { chainId: GASLESS_TEST_CHAIN, requestId: "req-1" })).rejects.toMatchObject({
      code: "GASLESS_INSTANCE_MISMATCH",
    });
  });

  it("normalizes HTTP failures into SymmApiError with the status preserved", async () => {
    const { config } = gaslessTestConfig();
    get.mockRejectedValue({
      isAxiosError: true,
      message: "not found",
      response: { status: 404, statusText: "Not Found", data: { detail: { code: "NOT_FOUND" } } },
      config: { url: "/req-1", method: "get" },
    });

    const promise = getGaslessRequest(config, { chainId: GASLESS_TEST_CHAIN, requestId: "req-1" });
    await expect(promise).rejects.toBeInstanceOf(SymmApiError);
    await promise.catch((err: SymmApiError) => {
      expect(err.status).toBe(404);
      expect(err.code).toBe("GASLESS_STATUS_FETCH_FAILED");
    });
  });
});
