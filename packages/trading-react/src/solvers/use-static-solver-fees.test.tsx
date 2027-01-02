import { SymmError } from "@symmio/trading-core";
import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockSymmioConfig, renderHookWithProviders } from "../test/test-utils";

const getStaticSolverFeesQueryOptions = vi.hoisted(() => vi.fn());

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return { ...actual, getStaticSolverFeesQueryOptions };
});

import { useStaticSolverFees } from "./use-static-solver-fees";

function mockOptions(queryFn: () => Promise<unknown>) {
  getStaticSolverFeesQueryOptions.mockReturnValue({
    queryKey: ["getStaticSolverFees", {}],
    enabled: true,
    retry: false,
    queryFn,
  });
}

const FEES = [{ marketId: 1, staticSolverFeeOpen: "0.12", staticSolverFeeClose: "0.12" }];

describe("useStaticSolverFees", () => {
  afterEach(() => {
    getStaticSolverFeesQueryOptions.mockReset();
  });

  it("wires the markets, chain and solver into the core query options and returns the final fees", async () => {
    const { config } = createMockSymmioConfig();
    mockOptions(vi.fn().mockResolvedValue(FEES));
    const markets = [{ id: 1 }];

    const { result } = renderHookWithProviders(() =>
      useStaticSolverFees({ config, chainId: 42161, solverId: "enigma", markets }),
    );

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual(FEES);
    expect(getStaticSolverFeesQueryOptions).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ chainId: 42161, solverId: "enigma", markets }),
    );
  });

  it("passes supplied solver info and market chains through, so core does not read them again", async () => {
    const { config } = createMockSymmioConfig();
    mockOptions(vi.fn().mockResolvedValue(FEES));
    const markets = [{ id: 1, chainId: 0 }];
    const solverInfo = { staticSolverFeeOpen: "0.1", swapGasFees: [{ chainId: 0, fee: "0.02" }] };

    renderHookWithProviders(() => useStaticSolverFees({ config, markets, solverInfo }));

    await waitFor(() => expect(getStaticSolverFeesQueryOptions).toHaveBeenCalled());
    expect(getStaticSolverFeesQueryOptions).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ markets, solverInfo }),
    );
  });

  it("defaults chainId to the connected chain when omitted", async () => {
    const { config } = createMockSymmioConfig();
    mockOptions(vi.fn().mockResolvedValue(FEES));

    renderHookWithProviders(() => useStaticSolverFees({ config, markets: [{ id: 1 }] }));

    await waitFor(() => expect(getStaticSolverFeesQueryOptions).toHaveBeenCalled());
    expect(getStaticSolverFeesQueryOptions).toHaveBeenCalledWith(
      config,
      expect.objectContaining({ chainId: expect.any(Number) }),
    );
  });

  it("reports a failed read as a normalized error, not as zero fees", async () => {
    const { config } = createMockSymmioConfig();
    mockOptions(vi.fn().mockRejectedValue(new SymmError("api", "FETCH_SOLVER_INFO_FAILED", "solver down")));

    const { result } = renderHookWithProviders(() => useStaticSolverFees({ config, markets: [{ id: 1 }] }));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toMatchObject({ name: "SymmioRequestError", code: "FETCH_SOLVER_INFO_FAILED" });
    expect(result.current.data).toBeUndefined();
  });
});
