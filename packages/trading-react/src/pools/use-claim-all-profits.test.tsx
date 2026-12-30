import { SymmApiError } from "@symmio/trading-core";
import { useQuery } from "@tanstack/react-query";
import { act, waitFor } from "@testing-library/react";
import { arbitrum, base } from "viem/chains";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { createMockSymmioConfig, createTestQueryClient, renderHookWithProviders } from "../test/test-utils";

const claimAllProfitsMutationOptions = vi.hoisted(() => vi.fn());

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return { ...actual, claimAllProfitsMutationOptions };
});

import { useClaimAllProfits } from "./use-claim-all-profits";

const ACCEPTED = { operationId: "operation-1", status: "processing" };

const VARIABLES = {
  accessToken: "eyJhbGc.header.sig",
  accountAddress: "0xSubAccount",
  idempotencyKey: "8d5f1b0e-54f7-4d9e-9a51-0f3f6f3d8f10",
  expectedFee: 100000000000000000n,
} as const;

const REFRESHED = [["getClaimSummary"], ["getUserProfit"], ["getClaimHistory"]];

function mockMutationFn(mutationFn: ReturnType<typeof vi.fn>) {
  claimAllProfitsMutationOptions.mockReturnValue({ mutationKey: ["claimAllProfits"], mutationFn });
}

function refusal(status: number, errorCode: number) {
  return new SymmApiError({
    code: "CLAIM_ALL_PROFITS_FAILED",
    message: "Refused",
    status,
    statusText: "",
    responseData: { error_code: errorCode },
    url: "/v2/claim/all",
    method: "post",
  });
}

describe("useClaimAllProfits", () => {
  afterEach(() => {
    claimAllProfitsMutationOptions.mockReset();
  });

  it("forwards the variables and defaults chainId to the connected chain", async () => {
    const { config } = createMockSymmioConfig();
    const mutationFn = vi.fn().mockResolvedValue(ACCEPTED);
    mockMutationFn(mutationFn);

    const { result } = renderHookWithProviders(() => useClaimAllProfits({ config }));
    await act(async () => {
      await result.current.mutateAsync(VARIABLES);
      await result.current.mutateAsync({ ...VARIABLES, chainId: base.id });
    });

    expect(mutationFn).toHaveBeenNthCalledWith(1, { ...VARIABLES, chainId: arbitrum.id });
    expect(mutationFn).toHaveBeenNthCalledWith(2, { ...VARIABLES, chainId: base.id });
  });

  async function settle(mutationFn: ReturnType<typeof vi.fn>) {
    const { config } = createMockSymmioConfig();
    mockMutationFn(mutationFn);
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHookWithProviders(() => useClaimAllProfits({ config }), { queryClient });
    await act(async () => {
      await result.current.mutateAsync(VARIABLES).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.isIdle).toBe(false));
    return invalidate.mock.calls.map(([filters]) => filters?.queryKey);
  }

  it("refreshes the claim reads once the claim is accepted", async () => {
    expect(await settle(vi.fn().mockResolvedValue(ACCEPTED))).toEqual(REFRESHED);
  });

  it("reads the fee again too when it changed (409 / 64), so the new one can be confirmed", async () => {
    expect(await settle(vi.fn().mockRejectedValue(refusal(409, 64)))).toEqual([...REFRESHED, ["getListingConfig"]]);
  });

  it.each(["getClaimHistory", "getListingConfig"])("stays pending for the new fee, and not for %s", async (other) => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockRejectedValue(refusal(409, 64)));
    let fee = "old";
    const readSummary = vi.fn(() => new Promise((resolve) => setTimeout(() => resolve(fee), 20)));
    const readOther = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockReturnValue(new Promise(() => {}));
    const shownOnceRefused: unknown[] = [];
    const { result } = renderHookWithProviders(() => {
      const claim = useClaimAllProfits({ config });
      const { data: shown } = useQuery({ queryKey: ["getClaimSummary"], queryFn: readSummary });
      useQuery({ queryKey: [other], queryFn: readOther });
      if (claim.isError) shownOnceRefused.push(shown);
      return { claim, shown };
    });
    await waitFor(() => expect(result.current.shown).toBe("old"));

    fee = "new";
    act(() => result.current.claim.mutate(VARIABLES));
    await waitFor(() => expect(result.current.claim.isError).toBe(true));
    expect(shownOnceRefused[0]).toBe("new");
    expect(readOther).toHaveBeenCalledTimes(2);
    expect(readSummary).toHaveBeenCalledTimes(2);
  });

  it.each([0, 408, 500, 503])("refreshes them after a %i: the claim may have been accepted", async (status) => {
    expect(await settle(vi.fn().mockRejectedValue(refusal(status, 0)))).toEqual(REFRESHED);
  });

  it.each([
    [409, 65],
    [409, 51],
    [429, 25],
  ])("refreshes nothing on %i / %i", async (status, code) => {
    expect(await settle(vi.fn().mockRejectedValue(refusal(status, code)))).toEqual([]);
  });

  it("sends a request once: a failure is not retried behind the caller's back", async () => {
    const mutationFn = vi.fn().mockRejectedValue(new Error("timeout"));
    await settle(mutationFn);
    expect(mutationFn).toHaveBeenCalledTimes(1);
  });

  it("normalizes a rejected mutationFn to a SymmioRequestError", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockRejectedValue(refusal(409, 64)));

    const { result } = renderHookWithProviders(() => useClaimAllProfits({ config }));
    let error: unknown;
    await act(async () => {
      error = await result.current.mutateAsync(VARIABLES).catch((e: unknown) => e);
    });

    expect((error as SymmioRequestError).kind).toBe("api");
    expect(error).toMatchObject({ status: 409, responseData: { error_code: 64 } });
  });
});
