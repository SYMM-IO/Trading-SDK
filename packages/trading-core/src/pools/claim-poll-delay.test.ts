import { environmentManager, QueryClient, QueryObserver } from "@tanstack/query-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SymmApiError } from "../shared/errors/symm-error";
import { mockConfig } from "../shared/test/mock-config";
import { getClaimAllOperationQueryOptions } from "./claim-all/query";
import { getPoolClaimQueryOptions } from "./claim-history/pool-claim-query";

const read = vi.hoisted(() => vi.fn());
vi.mock("./claim-all/get-claim-all-operation", () => ({ getClaimAllOperation: read }));
vi.mock("./claim-history/get-pool-claim", () => ({ getPoolClaim: read }));

const { config } = mockConfig();
const operationOptions = (query?: { retry?: number }) =>
  getClaimAllOperationQueryOptions(config, { accessToken: "t", operationId: "operation-1", query });
const claimOptions = (query?: { retry?: number }) =>
  getPoolClaimQueryOptions(config, { accessToken: "t", claimRequestId: "claim-1", query });

function failure(status: number, retryAfterMs: number | null = null) {
  return new SymmApiError({
    code: "READ_FAILED",
    message: "Refused",
    status,
    statusText: "",
    responseData: null,
    url: "/v2/claim",
    method: "get",
    retryAfterMs,
  });
}

describe.each([
  ["getClaimAllOperationQueryOptions", operationOptions],
  ["getPoolClaimQueryOptions", claimOptions],
] as const)("%s after a failed read", (_name, build) => {
  let stop = () => {};
  function follow(options = build()) {
    const client = new QueryClient();
    stop = new QueryObserver(client, options as never).subscribe(() => {});
  }

  beforeEach(() => {
    vi.useFakeTimers();
    // Query does not poll in Node, which it takes for a server.
    environmentManager.setIsServer(() => false);
  });
  afterEach(() => {
    stop();
    environmentManager.setIsServer(() => true);
    read.mockReset();
    vi.useRealTimers();
  });

  it("asks once, then waits as long as the service asked", async () => {
    read.mockRejectedValue(failure(429, 120_000));
    follow();
    await vi.advanceTimersByTimeAsync(119_000);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([401, 422])("does not repeat a %i before the next poll", async (status) => {
    read.mockRejectedValue(failure(status));
    follow();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("respects a Retry-After on a server error", async () => {
    read.mockRejectedValue(failure(503, 90_000));
    follow();
    await vi.advanceTimersByTimeAsync(89_000);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a lost connection", failure(0)],
    ["a timeout", failure(408)],
    ["a server error", failure(502)],
    ["an error without a status", new Error("boom")],
  ])("tries again quickly after %s, then slows down", async (_reason, error) => {
    read.mockRejectedValue(error);
    follow();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("finds a claim that cannot be read yet right after it was accepted", async () => {
    read.mockRejectedValueOnce(failure(404)).mockResolvedValue({ status: "completed", items: [] });
    follow();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("gives up on a claim that does not exist", async () => {
    read.mockRejectedValue(failure(404));
    follow();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("leaves the retries to the caller when asked", async () => {
    read.mockRejectedValue(failure(502));
    follow(build({ retry: 1 }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
