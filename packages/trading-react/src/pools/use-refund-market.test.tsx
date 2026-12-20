import { ListingDepositChainId, SymmApiError } from "@symmio/trading-core";
import { act, waitFor } from "@testing-library/react";
import { arbitrum, base } from "viem/chains";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { createMockSymmioConfig, createTestQueryClient, renderHookWithProviders } from "../test/test-utils";

const refundMarketMutationOptions = vi.hoisted(() => vi.fn());

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return { ...actual, refundMarketMutationOptions };
});

import { useRefundMarket } from "./use-refund-market";

const RECEIPT = { refundId: "refund-1" };

const VARIABLES = {
  accessToken: "eyJhbGc.header.sig",
  marketAddress: "0xToken",
  depositChain: ListingDepositChainId.HYPER_EVM,
  recipientAddress: "0xRecipient",
} as const;

function mockMutationFn(mutationFn: ReturnType<typeof vi.fn>) {
  refundMarketMutationOptions.mockReturnValue({ mutationKey: ["refundMarket"], mutationFn });
}

describe("useRefundMarket", () => {
  afterEach(() => {
    refundMarketMutationOptions.mockReset();
  });

  it("forwards the variables and defaults chainId to the connected chain", async () => {
    const { config } = createMockSymmioConfig();
    const mutationFn = vi.fn().mockResolvedValue(RECEIPT);
    mockMutationFn(mutationFn);

    const { result } = renderHookWithProviders(() => useRefundMarket({ config }));

    await act(async () => {
      await result.current.mutateAsync(VARIABLES);
    });

    expect(mutationFn).toHaveBeenCalledWith({ ...VARIABLES, chainId: arbitrum.id });
  });

  it("forwards an explicit chainId override unchanged", async () => {
    const { config } = createMockSymmioConfig();
    const mutationFn = vi.fn().mockResolvedValue(RECEIPT);
    mockMutationFn(mutationFn);

    const { result } = renderHookWithProviders(() => useRefundMarket({ config }));

    await act(async () => {
      await result.current.mutateAsync({ ...VARIABLES, chainId: base.id });
    });

    expect(mutationFn).toHaveBeenCalledWith({ ...VARIABLES, chainId: base.id });
  });

  function refusal(errorCode: number) {
    return new SymmApiError({
      code: "REFUND_MARKET_FAILED",
      message: "Refused",
      status: 409,
      statusText: "Conflict",
      responseData: { error_code: errorCode },
      url: "/v2/market/refund",
      method: "post",
    });
  }

  const REFRESHED = [["getUserTransactions"], ["getPoolTransactions"], ["getUserListingMarkets"]];

  async function settle(mutationFn: ReturnType<typeof vi.fn>) {
    const { config } = createMockSymmioConfig();
    mockMutationFn(mutationFn);
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHookWithProviders(() => useRefundMarket({ config }), { queryClient });
    await act(async () => {
      await result.current.mutateAsync(VARIABLES).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isIdle).toBe(false));
    return invalidate.mock.calls.map(([filters]) => filters?.queryKey);
  }

  it("refreshes the transaction lists and pools view once the refund is accepted", async () => {
    expect(await settle(vi.fn().mockResolvedValue(RECEIPT))).toEqual(REFRESHED);
  });

  it("refreshes them too when a refund is already in progress (409 / 54)", async () => {
    expect(await settle(vi.fn().mockRejectedValue(refusal(54)))).toEqual(REFRESHED);
  });

  it("refreshes nothing on any other refusal", async () => {
    expect(await settle(vi.fn().mockRejectedValue(refusal(51)))).toEqual([]);
  });

  it("normalizes a rejected mutationFn to a SymmioRequestError", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockRejectedValue(new Error("refund failed")));

    const { result } = renderHookWithProviders(() => useRefundMarket({ config }));

    let error: unknown;
    await act(async () => {
      try {
        await result.current.mutateAsync(VARIABLES);
      } catch (e) {
        error = e;
      }
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((error as SymmioRequestError).kind).toBe("unknown");
  });
});
