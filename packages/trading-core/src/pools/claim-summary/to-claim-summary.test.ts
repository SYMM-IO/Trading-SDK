import { describe, expect, it } from "vitest";
import { ListingDepositChainId, PoolClaimSkipReason, PoolClaimStatus } from "../types";
import {
  ClaimProfitStatus,
  ClaimSkipReason,
  type ClaimSummaryPoolSchema,
  type ClaimSummarySchema,
} from "../types/generated/listing-backend";
import { toClaimSummary } from "./to-claim-summary";

const ELIGIBLE: ClaimSummaryPoolSchema = {
  wallet_id: "wallet-1",
  market_id: "market-1",
  token_contract_address: "0xToken",
  token_ticker: "DEMO",
  deposit_chain: 8453,
  claim_request_id: null,
  operation_id: null,
  claim_status: null,
  outstanding_reward: "5300000000000000000",
  reserved_reward: "0",
  claimable_reward: "5300000000000000000",
  eligible: true,
  reason: null,
  fee: "100000000000000000",
  net_amount: "5200000000000000000",
};

const CLAIMING: ClaimSummaryPoolSchema = {
  ...ELIGIBLE,
  market_id: "market-2",
  claim_request_id: "claim-2",
  operation_id: "operation-1",
  claim_status: ClaimProfitStatus.processing,
  reserved_reward: "2000000000000000000",
  claimable_reward: "0",
  eligible: false,
  reason: ClaimSkipReason.claim_in_progress,
  fee: "0",
  net_amount: "0",
};

const RAW: ClaimSummarySchema = {
  latest_operation_id: "operation-1",
  minimum_claim_usdc: "0",
  claim_fee_usdc: "100000000000000000",
  total_outstanding_reward: "10600000000000000000",
  total_reserved_reward: "2000000000000000000",
  total_claimable_reward: "5300000000000000000",
  total_eligible_reward: "5300000000000000000",
  total_fee: "100000000000000000",
  total_net_amount: "5200000000000000000",
  total: 120,
  start: 0,
  size: 100,
  items: [ELIGIBLE, CLAIMING],
};

describe("toClaimSummary", () => {
  it("reads every amount as a 1e18 integer and keeps the all-page totals", () => {
    expect(toClaimSummary(RAW)).toEqual({
      latestOperationId: "operation-1",
      minimumClaimUsdc: 0n,
      claimFeeUsdc: 100_000_000_000_000_000n,
      totalOutstandingReward: 10_600_000_000_000_000_000n,
      totalReservedReward: 2_000_000_000_000_000_000n,
      totalClaimableReward: 5_300_000_000_000_000_000n,
      totalEligibleReward: 5_300_000_000_000_000_000n,
      totalFee: 100_000_000_000_000_000n,
      totalNetAmount: 5_200_000_000_000_000_000n,
      count: 120,
      items: [
        {
          walletId: "wallet-1",
          marketId: "market-1",
          tokenContractAddress: "0xToken",
          tokenTicker: "DEMO",
          depositChain: ListingDepositChainId.BASE,
          claimRequestId: null,
          operationId: null,
          claimStatus: null,
          outstandingReward: 5_300_000_000_000_000_000n,
          reservedReward: 0n,
          claimableReward: 5_300_000_000_000_000_000n,
          eligible: true,
          reason: null,
          fee: 100_000_000_000_000_000n,
          netAmount: 5_200_000_000_000_000_000n,
        },
        expect.objectContaining({
          claimRequestId: "claim-2",
          operationId: "operation-1",
          claimStatus: PoolClaimStatus.PROCESSING,
          eligible: false,
          reason: PoolClaimSkipReason.CLAIM_IN_PROGRESS,
        }),
      ],
    });
  });

  it.each(Object.values(ClaimSkipReason))("keeps the skip reason %s", (reason) => {
    const summary = toClaimSummary({ ...RAW, items: [{ ...CLAIMING, reason }] });

    expect(summary.items[0]?.reason).toBe(reason);
    expect(Object.values(PoolClaimSkipReason)).toContain(summary.items[0]?.reason);
  });

  it.each(["total_eligible_reward", "claim_fee_usdc", "total_net_amount"] as const)(
    "fails instead of reporting zero when %s is not a decimal",
    (field) => {
      expect(() => toClaimSummary({ ...RAW, [field]: undefined as unknown as string })).toThrowError(field);
      expect(() => toClaimSummary({ ...RAW, [field]: "soon" })).toThrowError(field);
    },
  );
});
