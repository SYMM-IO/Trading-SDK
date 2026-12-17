import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getChainConfig, SymmioSupportedChainId } from "../../core/chains";
import { SymmApiError, SymmError } from "../../shared/errors/symm-error";
import { mockConfig } from "../../shared/test/mock-config";
import { ListingDepositChainId } from "../types";

const refundV2MarketRefundPost = vi.hoisted(() => vi.fn());

vi.mock("../types/generated/listing-backend", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../types/generated/listing-backend")>();
  return {
    ...actual,
    refundV2MarketRefundPost,
  };
});

import { isRefundInProgressError } from "./is-refund-in-progress-error";
import { refundMarket } from "./refund-market";

const LISTING_URL = getChainConfig(SymmioSupportedChainId.ARBITRUM).listing?.url;

const REQUIRED = {
  accessToken: "TOKEN123",
  marketAddress: "0xToken",
  depositChain: ListingDepositChainId.HYPER_EVM,
  recipientAddress: "0xRecipient",
} as const;

describe("refundMarket", () => {
  beforeEach(() => {
    refundV2MarketRefundPost.mockReset();
  });

  it("posts the mapped body with the bearer token and returns the accepted refund id", async () => {
    const { config } = mockConfig();
    refundV2MarketRefundPost.mockResolvedValue({ status: 202, data: { refund_id: "refund-1" } });

    await expect(refundMarket(config, { ...REQUIRED })).resolves.toEqual({ refundId: "refund-1" });

    expect(refundV2MarketRefundPost).toHaveBeenCalledWith(
      {
        market_address: "0xToken",
        deposit_chain: ListingDepositChainId.HYPER_EVM,
        recipient_address: "0xRecipient",
      },
      expect.objectContaining({
        baseURL: LISTING_URL,
        headers: { Authorization: "Bearer TOKEN123" },
      }),
    );
  });

  it.each([
    ["a synchronous 200 { tx_hash } body", { status: 200, data: { tx_hash: "0xpaid" } }],
    ["a 202 without refund_id", { status: 202, data: {} }],
    ["a blank refund_id", { status: 202, data: { refund_id: " " } }],
    ["an empty body", { status: 202, data: null }],
  ])("rejects %s with REFUND_MARKET_FAILED instead of an accepted refund", async (_, response) => {
    const { config } = mockConfig();
    refundV2MarketRefundPost.mockResolvedValue(response);

    const error = await refundMarket(config, { ...REQUIRED }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(SymmError);
    expect(error).toMatchObject({ code: "REFUND_MARKET_FAILED" });
  });

  it.each([
    [54, true],
    [51, false],
    [63, false],
  ])("keeps a 409 refusal's error_code %i for the caller", async (errorCode, inProgress) => {
    const { config } = mockConfig();
    const request = {
      url: "/v2/market/refund",
      method: "post",
      headers: new AxiosHeaders(),
    } as InternalAxiosRequestConfig;
    const data = { error_code: errorCode, error_message: "Refused", error_detail: null };
    const failed = {
      status: 409,
      statusText: "Conflict",
      data,
      headers: {},
      config: request,
    } as unknown as AxiosResponse;
    refundV2MarketRefundPost.mockRejectedValue(
      new AxiosError("Request failed with status code 409", AxiosError.ERR_BAD_REQUEST, request, {}, failed),
    );

    const error = await refundMarket(config, { ...REQUIRED }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(SymmApiError);
    expect(error).toMatchObject({ code: "REFUND_MARKET_FAILED", status: 409, responseData: data });
    expect(isRefundInProgressError(error)).toBe(inProgress);
  });

  it("throws LISTING_NOT_CONFIGURED before any request when the chain has no listing backend", async () => {
    const { config } = mockConfig();

    await expect(refundMarket(config, { ...REQUIRED, chainId: SymmioSupportedChainId.BASE })).rejects.toMatchObject({
      code: "LISTING_NOT_CONFIGURED",
    });
    await expect(refundMarket(config, { ...REQUIRED, chainId: SymmioSupportedChainId.BASE })).rejects.toBeInstanceOf(
      SymmError,
    );
    expect(refundV2MarketRefundPost).not.toHaveBeenCalled();
  });
});
