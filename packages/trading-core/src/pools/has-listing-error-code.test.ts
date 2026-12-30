import { describe, expect, it } from "vitest";
import { SymmApiError } from "../shared/errors/symm-error";
import { isClaimFeeChangedError } from "./claim/is-claim-fee-changed-error";
import { isClaimInProgressError } from "./claim/is-claim-in-progress-error";

function apiError(status: number, responseData: unknown) {
  return new SymmApiError({
    code: "CLAIM_ALL_PROFITS_FAILED",
    message: "Refused",
    status,
    statusText: "",
    responseData,
    url: "/v2/claim/all",
    method: "post",
  });
}

describe.each([
  ["isClaimFeeChangedError", isClaimFeeChangedError, 64],
  ["isClaimInProgressError", isClaimInProgressError, 52],
])("%s", (_, predicate, code) => {
  it(`is true only for 409 with error_code ${code}`, () => {
    expect(predicate(apiError(409, { error_code: code }))).toBe(true);
    // React's normalized error carries the same two fields.
    expect(predicate({ status: 409, responseData: { error_code: code } })).toBe(true);
  });

  // A 409 has several meanings on this service: paused (51), claim in progress (52),
  // fee changed (64), idempotency-key conflict (65).
  it.each([51, 52, 63, 64, 65].filter((other) => other !== code))("is false for 409 / %i", (other) => {
    expect(predicate(apiError(409, { error_code: other }))).toBe(false);
  });

  it.each([
    ["the code on another status", apiError(400, { error_code: code })],
    ["a string code", apiError(409, { error_code: String(code) })],
    ["no body", apiError(409, undefined)],
    ["a plain Error", new Error("network")],
    ["null", null],
  ])("is false for %s", (_name, error) => {
    expect(predicate(error)).toBe(false);
  });
});
