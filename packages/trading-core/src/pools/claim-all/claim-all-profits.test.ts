import { AxiosError, AxiosHeaders } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChainConfig, SymmioSupportedChainId } from "../../core/chains";
import { mockConfig } from "../../shared/test/mock-config";
import { PoolClaimAllStatus } from "../types";

const { claimAllV2ClaimAllPost, getClaimAllV2ClaimAllOperationIdGet } = vi.hoisted(() => ({
  claimAllV2ClaimAllPost: vi.fn(),
  getClaimAllV2ClaimAllOperationIdGet: vi.fn(),
}));

vi.mock("../types/generated/listing-backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../types/generated/listing-backend")>()),
  claimAllV2ClaimAllPost,
  getClaimAllV2ClaimAllOperationIdGet,
}));

import { claimAllProfits } from "./claim-all-profits";
import { getClaimAllOperation } from "./get-claim-all-operation";

const LISTING_URL = getChainConfig(SymmioSupportedChainId.ARBITRUM).listing?.url;
const AUTHED = { baseURL: LISTING_URL, headers: { Authorization: "Bearer TOKEN123" } };

const REQUIRED = {
  accessToken: "TOKEN123",
  accountAddress: "0xSubAccount",
  idempotencyKey: "8d5f1b0e-54f7-4d9e-9a51-0f3f6f3d8f10",
  expectedFee: 100_000_000_000_000_000n,
} as const;

const OPERATION = {
  operation_id: "operation-1",
  payout_claim_id: "claim-1",
  transaction_hash: null,
  total_fee: "100000000000000000",
  total_net_amount: "5200000000000000000",
  create_time: 1_800_000_000,
  account_address: "0xSubAccount",
  claim_fee_usdc: "100000000000000000",
  status: "processing",
  processing: 2,
  succeeded: 0,
  failed: 0,
  skipped: 0,
  total: 2,
  start: 0,
  size: 100,
  items: [],
};

function refusal(status: number, data: unknown, headers: Record<string, string> = {}) {
  return new AxiosError("Refused", "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    statusText: "",
    data,
    headers,
    config: { headers: new AxiosHeaders() },
  });
}

beforeEach(() => {
  claimAllV2ClaimAllPost.mockReset();
  getClaimAllV2ClaimAllOperationIdGet.mockReset();
});

describe("claimAllProfits", () => {
  it("sends one request with the confirmed fee and the caller's key", async () => {
    const { config } = mockConfig();
    claimAllV2ClaimAllPost.mockResolvedValue({ data: OPERATION });

    await expect(claimAllProfits(config, REQUIRED)).resolves.toMatchObject({
      operationId: "operation-1",
      status: PoolClaimAllStatus.PROCESSING,
      count: 2,
    });
    expect(claimAllV2ClaimAllPost).toHaveBeenCalledExactlyOnceWith(
      {
        account_address: "0xSubAccount",
        idempotency_key: REQUIRED.idempotencyKey,
        expected_fee: "100000000000000000",
      },
      AUTHED,
    );
  });

  it("sends a confirmed zero fee explicitly", async () => {
    const { config } = mockConfig();
    claimAllV2ClaimAllPost.mockResolvedValue({ data: OPERATION });

    await claimAllProfits(config, { ...REQUIRED, expectedFee: 0n });

    expect(claimAllV2ClaimAllPost.mock.calls[0]?.[0]).toMatchObject({ expected_fee: "0" });
  });

  it("surfaces the service's code and the daily limit's wait time", async () => {
    const { config } = mockConfig();
    claimAllV2ClaimAllPost.mockRejectedValue(refusal(429, { error_code: 25 }, { "retry-after": "3600" }));

    await expect(claimAllProfits(config, REQUIRED)).rejects.toMatchObject({
      code: "CLAIM_ALL_PROFITS_FAILED",
      status: 429,
      responseData: { error_code: 25 },
      retryAfterMs: 3_600_000,
    });
  });

  it("does not treat a success without an operation id as accepted", async () => {
    const { config } = mockConfig();
    claimAllV2ClaimAllPost.mockResolvedValue({ data: {} });

    await expect(claimAllProfits(config, REQUIRED)).rejects.toMatchObject({ code: "CLAIM_ALL_PROFITS_FAILED" });
  });

  it("throws LISTING_NOT_CONFIGURED before any request when the chain has no listing backend", async () => {
    const { config } = mockConfig();

    await expect(claimAllProfits(config, { ...REQUIRED, chainId: SymmioSupportedChainId.BASE })).rejects.toMatchObject({
      code: "LISTING_NOT_CONFIGURED",
    });
    expect(claimAllV2ClaimAllPost).not.toHaveBeenCalled();
  });
});

describe("getClaimAllOperation", () => {
  it("reads one page of the operation with the bearer token", async () => {
    const { config } = mockConfig();
    getClaimAllV2ClaimAllOperationIdGet.mockResolvedValue({ data: { ...OPERATION, status: "completed" } });

    await expect(
      getClaimAllOperation(config, { accessToken: "TOKEN123", operationId: "operation-1", start: 100 }),
    ).resolves.toMatchObject({ status: PoolClaimAllStatus.COMPLETED });
    expect(getClaimAllV2ClaimAllOperationIdGet).toHaveBeenCalledWith("operation-1", { start: 100, size: 100 }, AUTHED);
  });

  it("keeps the 404 of an operation the caller does not own", async () => {
    const { config } = mockConfig();
    getClaimAllV2ClaimAllOperationIdGet.mockRejectedValue(refusal(404, { error_code: 39 }));

    await expect(getClaimAllOperation(config, { accessToken: "t", operationId: "x" })).rejects.toMatchObject({
      code: "FETCH_CLAIM_ALL_OPERATION_FAILED",
      status: 404,
    });
  });
});
