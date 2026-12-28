import { describe, expect, it } from "vitest";
import {
  ListingDepositChainId,
  PoolClaimAllItemStatus,
  PoolClaimAllStatus,
  PoolClaimFailureReason,
  PoolClaimSkipReason,
} from "../types";
import {
  ClaimAllResponseSchemaStatus,
  ClaimProfitStatus,
  ClaimSkipReason,
  type ClaimAllPoolSchema,
  type ClaimAllResponseSchema,
} from "../types/generated/listing-backend";
import { isClaimAllSettled } from "./is-claim-all-settled";
import { toClaimAllOperation } from "./to-claim-all-operation";

const PAID: ClaimAllPoolSchema = {
  wallet_id: "wallet-1",
  market_id: "market-1",
  token_contract_address: "0xToken",
  token_ticker: "DEMO",
  deposit_chain: 8453,
  claim_request_id: "claim-1",
  status: ClaimProfitStatus.completed,
  reason: null,
  amount: "5300000000000000000",
  fee: "100000000000000000",
  net_amount: "5200000000000000000",
  transaction_hash: "0xabc",
};

const RAW: ClaimAllResponseSchema = {
  operation_id: "operation-1",
  payout_claim_id: "claim-1",
  transaction_hash: "0xabc",
  total_fee: "100000000000000000",
  total_net_amount: "5200000000000000000",
  create_time: 1_800_000_000,
  account_address: "0xSubAccount",
  claim_fee_usdc: "100000000000000000",
  status: ClaimAllResponseSchemaStatus.partial,
  processing: 0,
  succeeded: 1,
  failed: 1,
  skipped: 1,
  total: 3,
  start: 0,
  size: 100,
  items: [
    PAID,
    {
      ...PAID,
      market_id: "market-2",
      claim_request_id: null,
      status: "skipped",
      reason: ClaimSkipReason.claim_below_minimum,
      amount: "0",
      fee: "0",
      net_amount: "0",
      transaction_hash: null,
    },
    {
      ...PAID,
      market_id: "market-3",
      status: ClaimProfitStatus.failed,
      reason: "reservation_failed",
      fee: "0",
      net_amount: "0",
      transaction_hash: null,
      error_code: 66,
      error_message: "Claim reservation failed",
    },
  ],
};

describe("toClaimAllOperation", () => {
  it("maps the operation, its counts and every kind of pool result", () => {
    const operation = toClaimAllOperation(RAW);

    expect(operation).toMatchObject({
      operationId: "operation-1",
      payoutClaimId: "claim-1",
      transactionHash: "0xabc",
      totalFee: 100_000_000_000_000_000n,
      totalNetAmount: 5_200_000_000_000_000_000n,
      claimFeeUsdc: 100_000_000_000_000_000n,
      accountAddress: "0xSubAccount",
      status: PoolClaimAllStatus.PARTIAL,
      processing: 0,
      succeeded: 1,
      failed: 1,
      skipped: 1,
      count: 3,
      time: 1_800_000_000,
    });
    expect(operation.items).toEqual([
      {
        walletId: "wallet-1",
        marketId: "market-1",
        tokenContractAddress: "0xToken",
        tokenTicker: "DEMO",
        depositChain: ListingDepositChainId.BASE,
        claimRequestId: "claim-1",
        status: PoolClaimAllItemStatus.COMPLETED,
        reason: null,
        amount: 5_300_000_000_000_000_000n,
        fee: 100_000_000_000_000_000n,
        netAmount: 5_200_000_000_000_000_000n,
        transactionHash: "0xabc",
        errorCode: null,
        errorMessage: null,
      },
      expect.objectContaining({
        status: PoolClaimAllItemStatus.SKIPPED,
        reason: PoolClaimSkipReason.CLAIM_BELOW_MINIMUM,
        claimRequestId: null,
      }),
      expect.objectContaining({
        status: PoolClaimAllItemStatus.FAILED,
        reason: PoolClaimFailureReason.RESERVATION_FAILED,
        errorCode: 66,
        errorMessage: "Claim reservation failed",
      }),
    ]);
  });

  it("fails on a body without an operation id: it is not an accepted claim", () => {
    expect(() => toClaimAllOperation({ ...RAW, operation_id: "" })).toThrowError("operation_id");
    expect(() => toClaimAllOperation({} as ClaimAllResponseSchema)).toThrowError("operation_id");
  });

  it("fails instead of reporting a zero payout when an amount is malformed", () => {
    expect(() => toClaimAllOperation({ ...RAW, total_net_amount: "" })).toThrowError("total_net_amount");
  });
});

describe("isClaimAllSettled", () => {
  it.each([
    [PoolClaimAllStatus.PROCESSING, false],
    [PoolClaimAllStatus.COMPLETED, true],
    [PoolClaimAllStatus.PARTIAL, true],
    [PoolClaimAllStatus.FAILED, true],
    [PoolClaimAllStatus.SKIPPED, true],
  ])("%s → %s", (status, settled) => {
    expect(isClaimAllSettled({ status })).toBe(settled);
  });

  it("does not call a status it does not know settled", () => {
    expect(isClaimAllSettled({ status: "queued" as PoolClaimAllStatus })).toBe(false);
  });
});
