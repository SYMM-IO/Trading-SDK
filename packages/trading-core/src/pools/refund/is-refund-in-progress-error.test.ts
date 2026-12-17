import { describe, expect, it } from "vitest";
import { SymmApiError } from "../../shared/errors/symm-error";
import { isRefundInProgressError } from "./is-refund-in-progress-error";

function apiError(status: number, responseData: unknown) {
  return new SymmApiError({
    code: "REFUND_MARKET_FAILED",
    message: "Refused",
    status,
    statusText: "",
    responseData,
    url: "/v2/market/refund",
    method: "post",
  });
}

describe("isRefundInProgressError", () => {
  it("is true only for 409 with error_code 54", () => {
    expect(isRefundInProgressError(apiError(409, { error_code: 54 }))).toBe(true);
    // React's normalized error carries the same two fields.
    expect(isRefundInProgressError({ status: 409, responseData: { error_code: 54 } })).toBe(true);
  });

  it.each([
    ["another 409 code", apiError(409, { error_code: 51 })],
    ["code 54 on another status", apiError(400, { error_code: 54 })],
    ["a string code", apiError(409, { error_code: "54" })],
    ["no body", apiError(409, undefined)],
    ["a plain Error", new Error("network")],
    ["null", null],
    ["a string", "409"],
  ])("is false for %s", (_, error) => {
    expect(isRefundInProgressError(error)).toBe(false);
  });
});
