import type { Query } from "@tanstack/query-core";
import { describe, expect, it, vi } from "vitest";
import { mockConfig } from "../../shared/test/mock-config";
import {
  PoolClaimAllItemStatus,
  PoolClaimAllStatus,
  type PoolClaimAllItem,
  type PoolClaimAllOperation,
} from "../types";
import {
  claimAllProfitsMutationOptions,
  getClaimAllOperationQueryKey,
  getClaimAllOperationQueryOptions,
  type GetClaimAllOperationQueryKey,
} from "./query";

type OperationQuery = Query<PoolClaimAllOperation, Error, PoolClaimAllOperation, GetClaimAllOperationQueryKey>;

function operation(
  status: PoolClaimAllStatus,
  processing = 0,
  items: PoolClaimAllItemStatus[] = [],
): PoolClaimAllOperation {
  return {
    status,
    processing,
    items: items.map((itemStatus) => ({ status: itemStatus }) as PoolClaimAllItem),
  } as PoolClaimAllOperation;
}

/** What the factory's interval answers for a query in this state. */
function interval(data: PoolClaimAllOperation | undefined, error: unknown = null) {
  const { config } = mockConfig();
  const { refetchInterval } = getClaimAllOperationQueryOptions(config, { accessToken: "t", operationId: "op" });
  if (typeof refetchInterval !== "function") throw new Error("the factory polls through a function");
  return refetchInterval({ state: { data, error } } as unknown as OperationQuery);
}

describe("claimAllProfitsMutationOptions", () => {
  it("prevents the query client from sending a claim again", () => {
    const { config } = mockConfig();

    expect(claimAllProfitsMutationOptions(config)).toHaveProperty("retry", false);
  });

  it("binds the config so the caller only supplies variables", async () => {
    const { config } = mockConfig();
    const claimAllProfits = vi
      .spyOn(await import("./claim-all-profits"), "claimAllProfits")
      .mockResolvedValue(operation(PoolClaimAllStatus.PROCESSING));
    const variables = { accessToken: "t", accountAddress: "0xSub", idempotencyKey: "key", expectedFee: 0n };

    const options = claimAllProfitsMutationOptions(config);
    await options.mutationFn(variables);

    expect(options.mutationKey).toEqual(["claimAllProfits"]);
    expect(claimAllProfits).toHaveBeenCalledWith(config, variables);
    claimAllProfits.mockRestore();
  });
});

describe("getClaimAllOperationQueryOptions", () => {
  it("keys on the operation and page, never on the token", () => {
    const key = getClaimAllOperationQueryKey({ accessToken: "secret", operationId: "op", start: 100 });

    expect(key).toEqual(["getClaimAllOperation", { operationId: "op", start: 100 }]);
    expect(getClaimAllOperationQueryKey({ accessToken: "secret", operationId: "op", userAddress: "0xA" })).toEqual([
      "getClaimAllOperation",
      { operationId: "op", userAddress: "0xA" },
    ]);
  });

  it("reads the operation and the page it was asked for", async () => {
    const { config } = mockConfig();
    const getClaimAllOperation = vi
      .spyOn(await import("./get-claim-all-operation"), "getClaimAllOperation")
      .mockResolvedValue(operation(PoolClaimAllStatus.PROCESSING));
    const parameters = { chainId: 42161, accessToken: "t", operationId: "op", start: 20, size: 10 } as const;

    await getClaimAllOperationQueryOptions(config, parameters).queryFn();

    expect(getClaimAllOperation).toHaveBeenCalledWith(config, parameters);
    getClaimAllOperation.mockRestore();
  });

  it("stays off until there is a token and an operation", () => {
    const { config } = mockConfig();

    expect(getClaimAllOperationQueryOptions(config, { accessToken: "t", operationId: "op" }).enabled).toBe(true);
    expect(getClaimAllOperationQueryOptions(config, { accessToken: "", operationId: "op" }).enabled).toBe(false);
    expect(getClaimAllOperationQueryOptions(config, { accessToken: "t", operationId: "" }).enabled).toBe(false);
  });

  it("polls every 5 s while a claim is moving, and stops when the operation settles", () => {
    const { PROCESSING, DELAYED, COMPLETED } = PoolClaimAllItemStatus;

    expect(interval(operation(PoolClaimAllStatus.PROCESSING, 2, [PROCESSING, DELAYED, COMPLETED]))).toBe(5_000);
    for (const status of [
      PoolClaimAllStatus.COMPLETED,
      PoolClaimAllStatus.PARTIAL,
      PoolClaimAllStatus.FAILED,
      PoolClaimAllStatus.SKIPPED,
    ]) {
      expect(interval(operation(status))).toBe(false);
    }
  });

  it("slows to 60 s when every remaining claim waits for manual review", () => {
    const { DELAYED, COMPLETED } = PoolClaimAllItemStatus;

    expect(interval(operation(PoolClaimAllStatus.PROCESSING, 1, [DELAYED, COMPLETED]))).toBe(60_000);
    // 11 delayed claims read 10 at a time: `processing` counts the other page too.
    expect(interval(operation(PoolClaimAllStatus.PROCESSING, 11, Array(10).fill(DELAYED)))).toBe(60_000);
  });

  it("keeps following a running claim through failed reads, but more slowly", () => {
    const running = operation(PoolClaimAllStatus.PROCESSING, 1, [PoolClaimAllItemStatus.PROCESSING]);

    expect(interval(running, { status: 500 })).toBe(60_000);
    expect(interval(running, { status: 429, retryAfterMs: 120_000 })).toBe(120_000);
    expect(interval(undefined, { status: 503 })).toBe(60_000);
  });

  it("does not poll an operation that does not exist, or one still loading", () => {
    expect(interval(undefined, { status: 404 })).toBe(false);
    expect(interval(undefined)).toBe(false);
  });

  it("lets the caller's interval win", () => {
    const { config } = mockConfig();
    const options = getClaimAllOperationQueryOptions(config, {
      accessToken: "t",
      operationId: "op",
      query: { refetchInterval: 1_000 },
    });

    expect(options.refetchInterval).toBe(1_000);
  });
});
