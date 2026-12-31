import { AxiosError, AxiosHeaders } from "axios";
import type { PublicClient } from "viem";
import { describe, expect, it, vi } from "vitest";
import { getDefaultSolver, SymmioSupportedChainId } from "../../core/chains";
import { createConfig } from "../../core/config";
import { SymmApiError, SymmError } from "../../shared/errors/symm-error";

const genFn = vi.hoisted(() => vi.fn());

vi.mock("../types/generated/enigma-solver", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../types/generated/enigma-solver")>();
  return { ...actual, getInfo: genFn };
});

import { getSolverInfo } from "./get-solver-info";

const ARBITRUM = SymmioSupportedChainId.ARBITRUM;
const BASE = SymmioSupportedChainId.BASE;
const config = createConfig({
  getClient: () => ({}) as PublicClient,
  symmioConfig: {
    [SymmioSupportedChainId.ARBITRUM]: {
      addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
    },
  },
});

describe("getSolverInfo", () => {
  it("preserves the exact optional instant-open minimum and forwards cancellation", async () => {
    const signal = new AbortController().signal;
    genFn.mockResolvedValue({ data: { min_instant_open_collateral_usd: "0.000000000000000123" } });
    const result = await getSolverInfo(config, { chainId: ARBITRUM, signal });
    expect(result.minInstantOpenCollateralUsd).toBe("0.000000000000000123");
    expect(genFn).toHaveBeenLastCalledWith({ baseURL: getDefaultSolver(ARBITRUM).url, signal });
  });

  it.each([undefined, null, 0, {}, false])("does not invent a minimum for invalid wire value %j", async (value) => {
    genFn.mockResolvedValue({ data: { min_instant_open_collateral_usd: value } });
    expect((await getSolverInfo(config, { chainId: ARBITRUM })).minInstantOpenCollateralUsd).toBeUndefined();
  });

  it("exposes deployment-specific timelock metadata without changing fee fields", async () => {
    genFn.mockResolvedValue({
      data: {
        static_solver_fee_open: "0.5",
        timelock_approval: {
          unlocker: "0x1111111111111111111111111111111111111111",
          min_timelock_delay_seconds: 600,
          validity_seconds: 60,
          request_domain: {
            name: "SymmioTimelockApprovalRequest",
            version: "1",
            chainId: "42161",
            verifyingContract: config.getChainConfig(ARBITRUM).addresses.accountLayerAddress,
          },
        },
      },
    });
    expect(await getSolverInfo(config, { chainId: ARBITRUM })).toMatchObject({
      staticSolverFeeOpen: "0.5",
      timelockApproval: { minTimelockDelaySeconds: 600, validitySeconds: 60, requestDomain: { chainId: "42161" } },
    });
  });
  it("preserves fees when the solver explicitly disables timelocks with null metadata", async () => {
    genFn.mockResolvedValue({
      data: {
        timelock_enabled: false,
        timelock_approval: null,
        static_solver_fee_open: "0.1",
        static_solver_fee_close: "0.2",
      },
    });
    expect(await getSolverInfo(config, { chainId: ARBITRUM })).toEqual({
      staticSolverFeeOpen: "0.1",
      staticSolverFeeClose: "0.2",
      swapGasFees: [],
    });
  });
  it.each([
    { timelock_approval: null },
    { timelock_enabled: true, timelock_approval: null },
    { timelock_enabled: false, timelock_approval: {} },
  ])("rejects explicitly malformed timelock metadata %j instead of reporting unsupported", async (data) => {
    genFn.mockResolvedValue({ data });
    await expect(getSolverInfo(config, { chainId: ARBITRUM })).rejects.toMatchObject({
      code: "INVALID_TIMELOCK_METADATA",
    });
  });
  it("fetches from the solver base URL and maps the wire fields to camelCase", async () => {
    genFn.mockResolvedValue({ data: { static_solver_fee_open: "0.5", static_solver_fee_close: "0.25" } });

    const info = await getSolverInfo(config, { chainId: ARBITRUM });

    expect(genFn).toHaveBeenCalledWith({ baseURL: getDefaultSolver(ARBITRUM).url });
    expect(info).toEqual({ staticSolverFeeOpen: "0.5", staticSolverFeeClose: "0.25", swapGasFees: [] });
  });

  it("maps the per-chain swap gas fees, keeping chain 0 and the amounts exactly as sent", async () => {
    genFn.mockResolvedValue({
      data: {
        static_solver_fee_open: "0.1",
        static_solver_fee_close: "0.1",
        swap_gas_fees: [
          { chain_id: 0, fee: "0.02" },
          { chain_id: 8453, fee: "0.020000000000000001" },
        ],
      },
    });

    const info = await getSolverInfo(config, { chainId: ARBITRUM });

    // The base amounts stay the base amounts: nothing is added here.
    expect(info).toEqual({
      staticSolverFeeOpen: "0.1",
      staticSolverFeeClose: "0.1",
      swapGasFees: [
        { chainId: 0, fee: "0.02" },
        { chainId: 8453, fee: "0.020000000000000001" },
      ],
    });
  });

  it.each([undefined, null, []])("returns an empty swap gas fee list for wire value %j", async (value) => {
    genFn.mockResolvedValue({ data: { swap_gas_fees: value } });
    expect((await getSolverInfo(config, { chainId: ARBITRUM })).swapGasFees).toEqual([]);
  });

  it("drops a swap gas fee row that names no chain and keeps a row with no usable amount", async () => {
    genFn.mockResolvedValue({
      data: {
        swap_gas_fees: [{ fee: "0.02" }, { chain_id: null, fee: "0.03" }, { chain_id: 56 }, { chain_id: 146, fee: 5 }],
      },
    });
    // A chain without a readable amount must not look like "no fee on this chain".
    expect((await getSolverInfo(config, { chainId: ARBITRUM })).swapGasFees).toEqual([
      { chainId: 56, fee: "" },
      { chainId: 146, fee: "" },
    ]);
  });

  it("keeps omitted wire fields undefined", async () => {
    genFn.mockResolvedValue({ data: {} });

    const info = await getSolverInfo(config, { chainId: ARBITRUM });

    expect(info.staticSolverFeeOpen).toBeUndefined();
    expect(info.staticSolverFeeClose).toBeUndefined();
  });

  it("throws UNSUPPORTED_BY_SOLVER for a non-enigma solver before hitting the wire", async () => {
    genFn.mockClear();

    await expect(getSolverInfo(config, { chainId: BASE, solverId: "rasa" })).rejects.toMatchObject({
      code: "UNSUPPORTED_BY_SOLVER",
    });
    expect(genFn).not.toHaveBeenCalled();
  });

  it("wraps axios failures in SymmApiError with FETCH_SOLVER_INFO_FAILED", async () => {
    genFn.mockRejectedValue(
      new AxiosError("boom", "ERR_BAD_RESPONSE", { headers: new AxiosHeaders() }, undefined, undefined),
    );

    const err = await getSolverInfo(config, { chainId: ARBITRUM }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SymmApiError);
    expect((err as SymmApiError).code).toBe("FETCH_SOLVER_INFO_FAILED");
  });

  it("wraps non-axios failures in SymmError with FETCH_SOLVER_INFO_FAILED", async () => {
    genFn.mockRejectedValue(new Error("parse exploded"));

    const err = await getSolverInfo(config, { chainId: ARBITRUM }).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(SymmError);
    expect((err as SymmError).code).toBe("FETCH_SOLVER_INFO_FAILED");
  });
});
