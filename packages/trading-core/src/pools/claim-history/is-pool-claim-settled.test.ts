import { expect, it } from "vitest";
import type { PoolClaimStatus } from "../types";
import { isPoolClaimSettled } from "./is-pool-claim-settled";

// The service's own strings, so a wrong enum value fails here too.
it.each([
  ["processing", false],
  ["delayed", false],
  ["completed", true],
  ["failed", true],
  ["something-new", false],
])("%s settled: %s", (status, settled) => {
  expect(isPoolClaimSettled({ status: status as PoolClaimStatus })).toBe(settled);
});
