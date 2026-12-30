import { ListingDepositChainId, PoolClaimStatus, SymmApiError } from "@symmio/trading-core";
import { useQuery } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { arbitrum, base } from "viem/chains";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { createMockSymmioConfig, createTestQueryClient, renderHookWithProviders } from "../test/test-utils";

const claimProfitMutationOptions = vi.hoisted(() => vi.fn());

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return { ...actual, claimProfitMutationOptions };
});

import { useClaimProfit } from "./use-claim-profit";

const RECEIPT = {
  status: PoolClaimStatus.PROCESSING,
  amountClaimed: 1000000000000000000n,
  fee: null,
  netAmount: null,
  claimRequestId: "claim-1",
  transactionHash: null,
};

const VARIABLES = {
  accessToken: "eyJhbGc.header.sig",
  tokenContractAddress: "0x800822d361335b4d5F352Dac293cA4128b5B605f",
  depositChain: ListingDepositChainId.HYPER_EVM,
  accountAddress: "0xf55534BBf9011ca7Ad84b804fdA9E7f4bE18Fe8A",
  amount: 1000000000000000000n,
} as const;

function mockMutationFn(mutationFn: ReturnType<typeof vi.fn>) {
  claimProfitMutationOptions.mockReturnValue({ mutationKey: ["claimProfit"], mutationFn });
}

describe("useClaimProfit", () => {
  afterEach(() => {
    claimProfitMutationOptions.mockReset();
  });

  it("forwards the variables and defaults chainId to the connected chain", async () => {
    const { config } = createMockSymmioConfig();
    const mutationFn = vi.fn().mockResolvedValue(RECEIPT);
    mockMutationFn(mutationFn);

    const { result } = renderHookWithProviders(() => useClaimProfit({ config }));

    await act(async () => {
      await result.current.mutateAsync(VARIABLES);
    });

    expect(mutationFn).toHaveBeenCalledWith({ ...VARIABLES, chainId: arbitrum.id });
  });

  it("forwards an explicit chainId override unchanged", async () => {
    const { config } = createMockSymmioConfig();
    const mutationFn = vi.fn().mockResolvedValue(RECEIPT);
    mockMutationFn(mutationFn);

    const { result } = renderHookWithProviders(() => useClaimProfit({ config }));

    await act(async () => {
      await result.current.mutateAsync({ ...VARIABLES, chainId: base.id });
    });

    expect(mutationFn).toHaveBeenCalledWith({ ...VARIABLES, chainId: base.id });
  });

  async function settle(mutationFn: ReturnType<typeof vi.fn>) {
    const { config } = createMockSymmioConfig();
    mockMutationFn(mutationFn);
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHookWithProviders(() => useClaimProfit({ config }), { queryClient });
    await act(async () => {
      await result.current.mutateAsync(VARIABLES).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isIdle).toBe(false));
    return invalidate.mock.calls.map(([filters]) => filters?.queryKey);
  }

  function refusal(errorCode: number, status = 409) {
    return new SymmApiError({
      code: "CLAIM_PROFIT_FAILED",
      message: "Refused",
      status,
      statusText: "",
      responseData: { error_code: errorCode },
      url: "/v2/claim",
      method: "post",
    });
  }

  const REFRESHED = [["getClaimSummary"], ["getUserProfit"], ["getClaimHistory"]];

  it("refreshes the claim reads once the claim is accepted", async () => {
    expect(await settle(vi.fn().mockResolvedValue(RECEIPT))).toEqual(REFRESHED);
  });

  it("refreshes them too when a claim is already in progress (409 / 52)", async () => {
    expect(await settle(vi.fn().mockRejectedValue(refusal(52)))).toEqual(REFRESHED);
  });

  it.each([0, 408, 500, 503])("refreshes them after a %i: the claim may have been accepted", async (status) => {
    expect(await settle(vi.fn().mockRejectedValue(refusal(0, status)))).toEqual(REFRESHED);
  });

  it("reads the fee again too when it changed (409 / 64), so the new one can be confirmed", async () => {
    expect(await settle(vi.fn().mockRejectedValue(refusal(64)))).toEqual([...REFRESHED, ["getListingConfig"]]);
  });

  it("stays pending while the new fee is read, and waits for no other read", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockRejectedValue(refusal(64)));
    let fee = "old";
    const readHistory = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockReturnValue(new Promise(() => {}));
    const shownOnceRefused: unknown[] = [];
    const { result } = renderHookWithProviders(() => {
      const claim = useClaimProfit({ config });
      const { data: shown } = useQuery({
        queryKey: ["getListingConfig"],
        queryFn: () => new Promise((resolve) => setTimeout(() => resolve(fee), 20)),
      });
      useQuery({ queryKey: ["getClaimHistory"], queryFn: readHistory });
      if (claim.isError) shownOnceRefused.push(shown);
      return { claim, shown };
    });
    await waitFor(() => expect(result.current.shown).toBe("old"));

    fee = "new";
    act(() => result.current.claim.mutate(VARIABLES));
    await waitFor(() => expect(result.current.claim.isError).toBe(true));
    expect(shownOnceRefused[0]).toBe("new");
    expect(readHistory).toHaveBeenCalledTimes(2);
  });

  it("refreshes them when the request itself is refused (400): the reward may have changed", async () => {
    expect(await settle(vi.fn().mockRejectedValue(refusal(26, 400)))).toEqual(REFRESHED);
  });

  it("refreshes nothing on any other refusal", async () => {
    expect(await settle(vi.fn().mockRejectedValue(refusal(51)))).toEqual([]);
    expect(await settle(vi.fn().mockRejectedValue(refusal(25, 429)))).toEqual([]);
  });

  it("normalizes a rejected mutationFn to a SymmioRequestError", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockRejectedValue(new Error("claim failed")));

    const { result } = renderHookWithProviders(() => useClaimProfit({ config }));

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
