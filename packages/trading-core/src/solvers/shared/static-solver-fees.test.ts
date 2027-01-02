import { describe, expect, it } from "vitest";
import { calculateStaticSolverFees } from "./static-solver-fees";

const SWAP_GAS_FEES = [
  { chainId: 0, fee: "0.03" },
  { chainId: 8453, fee: "0.02" },
];
const INFO = { staticSolverFeeOpen: "0.1", staticSolverFeeClose: "0.15", swapGasFees: SWAP_GAS_FEES };

describe("calculateStaticSolverFees", () => {
  it("adds the swap gas fee of the market's token chain to both legs", () => {
    expect(calculateStaticSolverFees(INFO, 8453)).toEqual({
      staticSolverFeeOpen: "0.12",
      staticSolverFeeClose: "0.17",
    });
  });

  it("treats chain 0 as a real chain", () => {
    expect(calculateStaticSolverFees(INFO, 0)).toEqual({ staticSolverFeeOpen: "0.13", staticSolverFeeClose: "0.18" });
  });

  it.each([
    ["a market with no chain", null],
    ["a chain with no row", 42161],
  ])("returns the base amounts unchanged for %s", (_, marketChainId) => {
    expect(calculateStaticSolverFees(INFO, marketChainId)).toEqual({
      staticSolverFeeOpen: "0.1",
      staticSolverFeeClose: "0.15",
    });
  });

  it("returns the base amounts when the solver publishes no per-chain rows", () => {
    const base = { staticSolverFeeOpen: "0.1", staticSolverFeeClose: "0.1" };
    expect(calculateStaticSolverFees({ ...base, swapGasFees: [] }, 8453)).toEqual(base);
    expect(calculateStaticSolverFees(base, 8453)).toEqual(base);
  });

  it("counts a missing base amount as zero and still adds the swap gas fee", () => {
    expect(calculateStaticSolverFees({}, null)).toEqual({ staticSolverFeeOpen: "0", staticSolverFeeClose: "0" });
    expect(calculateStaticSolverFees({ swapGasFees: SWAP_GAS_FEES }, 8453)).toEqual({
      staticSolverFeeOpen: "0.02",
      staticSolverFeeClose: "0.02",
    });
  });

  it("adds exactly at 18 decimals and with large whole parts", () => {
    const info = {
      staticSolverFeeOpen: "0.100000000000000001",
      staticSolverFeeClose: "123456789012.999999999999999999",
      swapGasFees: [{ chainId: 1, fee: "0.020000000000000001" }],
    };
    expect(calculateStaticSolverFees(info, 1)).toEqual({
      staticSolverFeeOpen: "0.120000000000000002",
      staticSolverFeeClose: "123456789013.02",
    });
  });

  it.each(["-0.1", "1e-3", " 0.1", "0.1 ", "abc", "", ".5", "0.1234567890123456789", "NaN"])(
    "rejects the malformed base amount %j",
    (value) => {
      expect(() => calculateStaticSolverFees({ staticSolverFeeOpen: value }, null)).toThrowError(
        expect.objectContaining({ kind: "validation", code: "INVALID_SOLVER_STATIC_FEE" }),
      );
      expect(() => calculateStaticSolverFees({ staticSolverFeeClose: value }, null)).toThrowError(
        expect.objectContaining({ code: "INVALID_SOLVER_STATIC_FEE" }),
      );
    },
  );

  it("rejects a malformed amount on the market's own chain and names the chain", () => {
    const info = { ...INFO, swapGasFees: [{ chainId: 8453, fee: "" }] };
    expect(() => calculateStaticSolverFees(info, 8453)).toThrowError(/swapGasFees\[chainId=8453\]\.fee/);
  });

  it("ignores a malformed amount on a chain the market is not on", () => {
    const info = { ...INFO, swapGasFees: [...SWAP_GAS_FEES, { chainId: 56, fee: "oops" }] };
    expect(calculateStaticSolverFees(info, 8453).staticSolverFeeOpen).toBe("0.12");
  });
});
