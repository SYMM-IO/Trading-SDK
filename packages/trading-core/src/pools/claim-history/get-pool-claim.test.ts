import { AxiosError, AxiosHeaders } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChainConfig, SymmioSupportedChainId } from "../../core/chains";
import { mockConfig } from "../../shared/test/mock-config";
import { PoolClaimStatus } from "../types";

const getClaimProfitV2ClaimClaimRequestIdGet = vi.hoisted(() => vi.fn());

vi.mock("../types/generated/listing-backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../types/generated/listing-backend")>()),
  getClaimProfitV2ClaimClaimRequestIdGet,
}));

import { getPoolClaim } from "./get-pool-claim";

const PARAMETERS = { accessToken: "TOKEN123", claimRequestId: "claim-1" } as const;

beforeEach(() => {
  getClaimProfitV2ClaimClaimRequestIdGet.mockReset();
});

describe("getPoolClaim", () => {
  it("reads one claim by id with the bearer token", async () => {
    const { config } = mockConfig();
    getClaimProfitV2ClaimClaimRequestIdGet.mockResolvedValue({
      data: {
        claim_request_id: "claim-1",
        wallet_id: 7,
        market_id: 42,
        account_address: "0xSubAccount",
        status: "completed",
        amount: "5300000000000000000",
        fee: "100000000000000000",
        net_amount: "5200000000000000000",
        transaction_hash: "0xHash",
        create_time: 1_800_000_000,
      },
    });

    await expect(getPoolClaim(config, PARAMETERS)).resolves.toMatchObject({
      claimRequestId: "claim-1",
      status: PoolClaimStatus.COMPLETED,
      amount: 5_300_000_000_000_000_000n,
      netAmount: 5_200_000_000_000_000_000n,
      transactionHash: "0xHash",
    });
    expect(getClaimProfitV2ClaimClaimRequestIdGet).toHaveBeenCalledWith("claim-1", {
      baseURL: getChainConfig(SymmioSupportedChainId.ARBITRUM).listing?.url,
      headers: { Authorization: "Bearer TOKEN123" },
    });
  });

  it("keeps the 404 of a claim the caller does not own", async () => {
    const { config } = mockConfig();
    getClaimProfitV2ClaimClaimRequestIdGet.mockRejectedValue(
      new AxiosError("Refused", "ERR_BAD_REQUEST", undefined, undefined, {
        status: 404,
        statusText: "",
        data: { error_code: 39 },
        headers: {},
        config: { headers: new AxiosHeaders() },
      }),
    );

    await expect(getPoolClaim(config, PARAMETERS)).rejects.toMatchObject({
      code: "GET_POOL_CLAIM_FAILED",
      status: 404,
    });
  });
});
