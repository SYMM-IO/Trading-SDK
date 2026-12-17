import { describe, expect, it } from "vitest";
import { normalizeListingNotification } from "./watch-listing-notifications";
it("projects a listing deposit and ignores unrelated documents", () => {
  const frame = {
    app_name: "listing",
    address: "0xowner",
    secondary_identifier: "market-1",
    data: { event: "deposit_received", id: "evt-listing-1" },
  };
  expect(normalizeListingNotification(frame)).toEqual({
    kind: "deposit_received",
    channel: "listing",
    account: "0xowner",
    marketId: "market-1",
    eventId: "evt-listing-1",
  });
  expect(normalizeListingNotification({ ...frame, data: { event: "other" } })).toBeUndefined();
});

it("preserves replay time and exact token amounts for an insufficient deposit toast", () => {
  expect(
    normalizeListingNotification({
      address: "owner",
      app_name: "listing",
      successful: false,
      data: {
        event: "insufficient_deposit",
        sent_time: "1720000000",
        chain_id: "42161",
        token_ticker: "MAD",
        deposited_amount_1e18: "12345678901234567890",
        minimum_required_amount_1e18: "25000000000000000000",
        listing_fee_amount_1e18: "0",
        token_contract_address: "token",
        deposit_amount_1e18: "1000000000000000000",
      },
    }),
  ).toMatchObject({
    kind: "insufficient_deposit",
    timestamp: 1720000000000,
    chainId: 42161,
    tokenTicker: "MAD",
    depositedAmount1e18: "12345678901234567890",
    minimumRequiredAmount1e18: "25000000000000000000",
    depositAmount1e18: "1000000000000000000",
    listingFeeAmount1e18: "0",
    successful: false,
    tokenContractAddress: "token",
  });
});

it.each([false, true])("reads a failure from nested details (JSON encoded: %s)", (encoded) => {
  const details = {
    notification_event: "pool_creation_failed",
    failure_message: "Pool rejected",
    error_code: "403",
    eventId: "retry-1",
    retry_count: 0,
    retry_limit: 3,
  };
  expect(
    normalizeListingNotification({
      address: "owner",
      app_name: "listing",
      data: { event: "generic", details: encoded ? JSON.stringify(details) : details },
    }),
  ).toMatchObject({
    kind: "pool_creation_failed",
    errorMessage: "Pool rejected",
    errorCode: 403,
    eventId: "retry-1",
    retryCount: 0,
    retryLimit: 3,
  });
});

const REFUND_ID = "4f1c2a8e-0000-4000-8000-000000000001";
const refundEvents = [
  {
    event: "refund_completed",
    successful: true,
    details: { refund_id: REFUND_ID, amount: "123450000", tx_hash: "0xrefund", status: "completed" },
    expected: {
      kind: "refund_completed",
      successful: true,
      refundId: REFUND_ID,
      refundAmount: "123450000",
      refundStatus: "completed",
      refundTransactionHash: "0xrefund",
    },
  },
  {
    event: "refund_failed",
    successful: false,
    details: { refund_id: REFUND_ID, amount: "123450000", status: "failed" },
    expected: {
      kind: "refund_failed",
      successful: false,
      refundId: REFUND_ID,
      refundAmount: "123450000",
      refundStatus: "failed",
    },
  },
  {
    event: "refund_manual_review",
    successful: false,
    details: { refund_id: REFUND_ID, amount: "123450000", status: "manual_review" },
    expected: {
      kind: "refund_manual_review",
      successful: false,
      refundId: REFUND_ID,
      refundAmount: "123450000",
      refundStatus: "manual_review",
    },
  },
] as const;

describe.each(refundEvents)("$event", ({ event, successful, details, expected }) => {
  it.each([false, true])("reads the refund outcome from details (JSON encoded: %s)", (encoded) => {
    const result = normalizeListingNotification({
      address: "0xowner",
      app_name: "listing",
      data: {
        event,
        market_id: "market-1",
        token_contract_address: "0xToken",
        deposit_chain: 1,
        token_name: "Token",
        token_ticker: "TKN",
        token_decimal: 18,
        successful,
        details: encoded ? JSON.stringify(details) : details,
      },
    });
    expect(result).toMatchObject({
      ...expected,
      account: "0xowner",
      channel: "listing",
      marketId: "market-1",
      tokenContractAddress: "0xToken",
      chainId: 1,
      tokenName: "Token",
      tokenTicker: "TKN",
      tokenDecimal: 18,
    });
    if (!("refundTransactionHash" in expected)) expect(result?.refundTransactionHash).toBeUndefined();
  });
});

describe("refund notification fields", () => {
  it("prefers details over top-level values and falls back to top-level ones", () => {
    expect(
      normalizeListingNotification({
        address: "owner",
        app_name: "listing",
        data: {
          event: "refund_completed",
          refund_id: "top-level-id",
          amount: "1",
          tx_hash: "0xtop",
          status: "completed",
          details: { refund_id: REFUND_ID, amount: "2" },
        },
      }),
    ).toMatchObject({
      refundId: REFUND_ID,
      refundAmount: "2",
      refundTransactionHash: "0xtop",
      refundStatus: "completed",
    });
  });

  it("sets refundStatus only for a known outcome", () => {
    const result = normalizeListingNotification({
      address: "owner",
      app_name: "listing",
      data: { event: "refund_failed", details: { refund_id: REFUND_ID, status: "exploded" } },
    });
    expect(result?.kind).toBe("refund_failed");
    expect(result?.refundStatus).toBeUndefined();
  });

  it("keeps a raw amount exact and drops one that cannot be", () => {
    const amount = (value: unknown) =>
      normalizeListingNotification({
        address: "owner",
        app_name: "listing",
        data: { event: "refund_failed", details: { refund_id: REFUND_ID, amount: value } },
      })?.refundAmount;
    expect(amount("123450000000000000000000000")).toBe("123450000000000000000000000");
    expect(amount(123450000)).toBe("123450000");
    expect(amount(" 42 ")).toBe("42");
    // A JSON number past 2^53 has already lost digits; never pass it on.
    expect(amount(1.2345e26)).toBeUndefined();
    for (const bad of ["1.5", "1e3", "-1", "", -1, 1.5, true]) expect(amount(bad)).toBeUndefined();
  });

  it("leaves every refund field unset on a non-refund kind", () => {
    const result = normalizeListingNotification({
      address: "owner",
      app_name: "listing",
      data: {
        event: "deposit_received",
        refund_id: "top-level-id",
        details: { refund_id: REFUND_ID, amount: "5", tx_hash: "0xabc", status: "completed" },
      },
    });
    expect(result?.kind).toBe("deposit_received");
    for (const key of ["refundId", "refundAmount", "refundStatus", "refundTransactionHash"] as const) {
      expect(result).not.toHaveProperty(key, expect.anything());
    }
  });

  it("still drops an unknown event", () => {
    expect(
      normalizeListingNotification({
        address: "owner",
        app_name: "listing",
        data: { event: "refund_exploded", details: { refund_id: REFUND_ID, status: "completed" } },
      }),
    ).toBeUndefined();
  });
});
