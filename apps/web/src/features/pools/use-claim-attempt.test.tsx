import type { SymmioRequestError } from "@symmio/trading-react";
import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useClaimAttempt } from "./use-claim-attempt";

function keyAfter(...outcomes: (number | null)[]) {
  const { result } = renderHook(() => useClaimAttempt());
  const first = result.current.keyFor("0xAccount", 1n);
  for (const status of outcomes) {
    result.current.settle(status === null ? null : ({ status } as SymmioRequestError));
  }
  return { first, next: result.current.keyFor("0xAccount", 1n) };
}

// Status 0 is the SDK's "no answer came back".
it.each([0, 500, 503, 401, 408, 429])("keeps the key after a %i: the claim may have been accepted", (status) => {
  const { first, next } = keyAfter(status);
  expect(next).toBe(first);
});

it("keeps the key of a lost request when its retry hits the rate limit", () => {
  const { first, next } = keyAfter(0, 429);
  expect(next).toBe(first);
});

it.each([null, 400, 409, 422])("starts a new claim after %s", (status) => {
  const { first, next } = keyAfter(status);
  expect(next).not.toBe(first);
});
