import { PoolClaimAllStatus } from "@symmio/trading-core";
import { useQueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useEffect, useRef, type PropsWithChildren } from "react";
import { describe, expect, it, vi } from "vitest";
import { createMockSymmioConfig, createTestQueryClient, TestProviders } from "../test/test-utils";

/** Answers of the listing service. The query keys, the switches and the polling are the real ones. */
const service = vi.hoisted(() => ({ summary: vi.fn(), operation: vi.fn(), claimAll: vi.fn() }));

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return {
    ...actual,
    getClaimSummaryQueryOptions: (...args: Parameters<typeof actual.getClaimSummaryQueryOptions>) => ({
      ...actual.getClaimSummaryQueryOptions(...args),
      queryFn: async () => service.summary(args[1].accessToken),
    }),
    getClaimAllOperationQueryOptions: (...args: Parameters<typeof actual.getClaimAllOperationQueryOptions>) => ({
      ...actual.getClaimAllOperationQueryOptions(...args),
      queryFn: async () => service.operation(args[1].accessToken, args[1].operationId),
    }),
    claimAllProfitsMutationOptions: () => ({ mutationKey: ["claimAllProfits"], mutationFn: service.claimAll }),
  };
});

import { useClaimAllOperation } from "./use-claim-all-operation";
import { useClaimAllProfits } from "./use-claim-all-profits";
import { useClaimSummary } from "./use-claim-summary";

const { config } = createMockSymmioConfig();

interface Session {
  /** The signed-in wallet; it doubles as its token here. */
  wallet: string;
}

/** The example of `useClaimAllOperation`, with the wallet named in the cache. */
function useNamedWallet({ wallet }: Session) {
  const claimAll = useClaimAllProfits({ config });
  const { data: summary } = useClaimSummary({ config, accessToken: wallet, userAddress: wallet });
  const operationId = claimAll.data?.operationId ?? summary?.latestOperationId ?? "";
  const { data: operation } = useClaimAllOperation({ config, accessToken: wallet, userAddress: wallet, operationId });
  return { claimAll, summary, operation };
}

/** The same example without a name for the wallet: everything is reset when it changes. */
function useResetOnSwitch({ wallet }: Session) {
  const queryClient = useQueryClient();
  const claimAll = useClaimAllProfits({ config });
  const { data: summary } = useClaimSummary({ config, accessToken: wallet });
  const operationId = claimAll.data?.operationId ?? summary?.latestOperationId ?? "";
  const { data: operation } = useClaimAllOperation({ config, accessToken: wallet, operationId });

  const { reset } = claimAll;
  const signedIn = useRef(wallet);
  useEffect(() => {
    if (signedIn.current === wallet) return;
    signedIn.current = wallet;
    reset();
    void queryClient.resetQueries({ queryKey: ["getClaimSummary"] });
    void queryClient.resetQueries({ queryKey: ["getClaimAllOperation"] });
  }, [wallet, queryClient, reset]);
  return { claimAll, summary, operation };
}

describe("the documented Claim All example when another wallet signs in", () => {
  it.each([
    { name: "a key per wallet and userAddress", useExample: useNamedWallet, keyed: true },
    { name: "a reset of the mutation and the reads", useExample: useResetOnSwitch, keyed: false },
  ])("follows the new wallet's claim with $name", async ({ useExample, keyed }) => {
    service.summary.mockImplementation((token: string) => ({ latestOperationId: `operation-${token}` }));
    service.operation.mockImplementation((_token: string, operationId: string) => ({
      operationId,
      status: PoolClaimAllStatus.COMPLETED,
    }));
    service.claimAll.mockResolvedValue({ operationId: "operation-A" });
    const queryClient = createTestQueryClient();

    let session: Session = { wallet: "A" };
    const seen: (string | undefined)[] = [];
    const { result, rerender } = renderHook(
      () => {
        const example = useExample(session);
        if (session.wallet === "B") seen.push(example.operation?.operationId);
        return example;
      },
      {
        wrapper: ({ children }: PropsWithChildren) => (
          <TestProviders queryClient={queryClient}>
            <div key={keyed ? session.wallet : "same"}>{children}</div>
          </TestProviders>
        ),
      },
    );
    await waitFor(() => expect(result.current.summary).toBeDefined());
    await act(async () => {
      await result.current.claimAll.mutateAsync({
        accessToken: "A",
        accountAddress: "0xAccount",
        idempotencyKey: "key",
        expectedFee: 0n,
      });
    });
    await waitFor(() => expect(result.current.operation?.operationId).toBe("operation-A"));

    session = { wallet: "B" };
    rerender();
    await waitFor(() => expect(result.current.operation?.operationId).toBe("operation-B"));
    if (keyed) {
      expect(service.operation).not.toHaveBeenCalledWith("B", "operation-A");
      expect(seen).not.toContain("operation-A");
    }
  });
});
