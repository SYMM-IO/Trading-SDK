import { AxiosError, AxiosHeaders } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChainConfig, SymmioSupportedChainId } from "../../core/chains";
import { mockConfig } from "../../shared/test/mock-config";

const getClaimSummaryV2ClaimSummaryGet = vi.hoisted(() => vi.fn());

vi.mock("../types/generated/listing-backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../types/generated/listing-backend")>()),
  getClaimSummaryV2ClaimSummaryGet,
}));

import { getClaimSummary } from "./get-claim-summary";

const LISTING_URL = getChainConfig(SymmioSupportedChainId.ARBITRUM).listing?.url;

const EMPTY = {
  latest_operation_id: null,
  minimum_claim_usdc: "0",
  claim_fee_usdc: "0",
  total_outstanding_reward: "0",
  total_reserved_reward: "0",
  total_claimable_reward: "0",
  total_eligible_reward: "0",
  total_fee: "0",
  total_net_amount: "0",
  total: 0,
  start: 0,
  size: 100,
  items: [],
};

describe("getClaimSummary", () => {
  beforeEach(() => {
    getClaimSummaryV2ClaimSummaryGet.mockReset();
  });

  it("asks for the largest page by default, with the bearer token", async () => {
    const { config } = mockConfig();
    getClaimSummaryV2ClaimSummaryGet.mockResolvedValue({ data: EMPTY });

    await expect(getClaimSummary(config, { accessToken: "TOKEN123" })).resolves.toMatchObject({
      latestOperationId: null,
      totalEligibleReward: 0n,
      count: 0,
      items: [],
    });
    expect(getClaimSummaryV2ClaimSummaryGet).toHaveBeenCalledWith(
      { start: 0, size: 100 },
      { baseURL: LISTING_URL, headers: { Authorization: "Bearer TOKEN123" } },
    );
  });

  it("passes a requested page through", async () => {
    const { config } = mockConfig();
    getClaimSummaryV2ClaimSummaryGet.mockResolvedValue({ data: EMPTY });

    await getClaimSummary(config, { accessToken: "t", start: 100, size: 20 });

    expect(getClaimSummaryV2ClaimSummaryGet).toHaveBeenCalledWith({ start: 100, size: 20 }, expect.anything());
  });

  it.each([404, 422])("keeps the %i status of a deployment that does not serve the summary", async (status) => {
    const { config } = mockConfig();
    getClaimSummaryV2ClaimSummaryGet.mockRejectedValue(
      new AxiosError("Refused", "ERR_BAD_REQUEST", undefined, undefined, {
        status,
        statusText: "Refused",
        data: { detail: "Refused" },
        headers: {},
        config: { headers: new AxiosHeaders() },
      }),
    );

    await expect(getClaimSummary(config, { accessToken: "t" })).rejects.toMatchObject({
      code: "FETCH_CLAIM_SUMMARY_FAILED",
      status,
    });
  });

  it("rejects a malformed body instead of returning an empty summary", async () => {
    const { config } = mockConfig();
    getClaimSummaryV2ClaimSummaryGet.mockResolvedValue({ data: { items: [] } });

    await expect(getClaimSummary(config, { accessToken: "t" })).rejects.toMatchObject({
      code: "FETCH_CLAIM_SUMMARY_FAILED",
    });
  });

  it("throws LISTING_NOT_CONFIGURED before any request when the chain has no listing backend", async () => {
    const { config } = mockConfig();

    await expect(
      getClaimSummary(config, { chainId: SymmioSupportedChainId.BASE, accessToken: "t" }),
    ).rejects.toMatchObject({ code: "LISTING_NOT_CONFIGURED" });
    expect(getClaimSummaryV2ClaimSummaryGet).not.toHaveBeenCalled();
  });
});
