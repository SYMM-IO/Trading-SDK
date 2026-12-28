import { describe, expect, it } from "vitest";
import { PoolClaimStatus } from "../types";
import {
  ClaimProfitStatus,
  type GetClaimResponseSchema,
  type SearchClaimsResponseSchema,
} from "../types/generated/listing-backend";
import { toPoolClaim, toPoolClaimHistoryPage } from "./to-pool-claim";

const RECORD: GetClaimResponseSchema = {
  claim_request_id: "claim-123",
  wallet_id: "wallet-uuid",
  market_id: "market-uuid",
  amount: "5300000000000000000",
  fee: "100000000000000000",
  net_amount: "5200000000000000000",
  status: ClaimProfitStatus.completed,
  account_address: "0xSubAccount",
  create_time: 1_700_000_000,
  transaction_hash: "0xabc",
};

describe("toPoolClaim", () => {
  it("maps a record, reading the amounts as 1e18 integers", () => {
    expect(toPoolClaim({ ...RECORD })).toEqual({
      claimRequestId: "claim-123",
      walletId: "wallet-uuid",
      marketId: "market-uuid",
      accountAddress: "0xSubAccount",
      status: PoolClaimStatus.COMPLETED,
      amount: 5_300_000_000_000_000_000n,
      fee: 100_000_000_000_000_000n,
      netAmount: 5_200_000_000_000_000_000n,
      transactionHash: "0xabc",
      time: 1_700_000_000,
    });
  });

  it("defaults a missing amount to 0n and a missing hash to null", () => {
    const result = toPoolClaim({ ...RECORD, amount: "", transaction_hash: null });
    expect(result.amount).toBe(0n);
    expect(result.transactionHash).toBeNull();
  });
});

describe("toPoolClaim compatibility", () => {
  it("keeps the fee and the net amount unknown on a service that reports neither", () => {
    expect(toPoolClaim({ ...RECORD, fee: undefined, net_amount: undefined })).toMatchObject({
      fee: null,
      netAmount: null,
    });
  });

  it.each(Object.values(ClaimProfitStatus))("keeps the status %s", (status) => {
    expect(toPoolClaim({ ...RECORD, status }).status).toBe(status);
    expect(Object.values(PoolClaimStatus)).toContain(status);
  });
});

describe("toPoolClaimHistoryPage", () => {
  it("maps the envelope to count + items", () => {
    const raw: SearchClaimsResponseSchema = { total: 7, data: [RECORD] };
    const page = toPoolClaimHistoryPage(raw);
    expect(page.count).toBe(7);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.claimRequestId).toBe("claim-123");
  });

  it("tolerates an absent data array", () => {
    expect(toPoolClaimHistoryPage({ total: 0 } as SearchClaimsResponseSchema)).toEqual({ count: 0, items: [] });
  });
});
