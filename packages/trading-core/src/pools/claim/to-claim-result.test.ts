import { describe, expect, it } from "vitest";
import { PoolClaimStatus } from "../types";
import { toClaimResult } from "./to-claim-result";

const RESPONSE = {
  status: "processing" as const,
  amount: "5300000000000000000",
  fee: "100000000000000000",
  net_amount: "5200000000000000000",
  claim_request_id: "claim-123",
  transaction_hash: null,
};

describe("toClaimResult", () => {
  it("maps an accepted claim, reading the amounts as 1e18 integers", () => {
    expect(toClaimResult({ ...RESPONSE })).toEqual({
      status: PoolClaimStatus.PROCESSING,
      amountClaimed: 5_300_000_000_000_000_000n,
      fee: 100_000_000_000_000_000n,
      netAmount: 5_200_000_000_000_000_000n,
      claimRequestId: "claim-123",
      transactionHash: null,
    });
  });

  it("keeps the fee and the net amount unknown on a service that reports neither", () => {
    const { status, amount, claim_request_id } = RESPONSE;

    expect(toClaimResult({ status, amount, claim_request_id })).toMatchObject({
      fee: null,
      netAmount: null,
      transactionHash: null,
    });
  });

  it("defaults a missing amount to 0n", () => {
    expect(toClaimResult({ ...RESPONSE, amount: "" }).amountClaimed).toBe(0n);
  });
});
