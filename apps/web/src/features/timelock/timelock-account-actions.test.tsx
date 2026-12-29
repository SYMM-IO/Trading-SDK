import { SymmioRequestError } from "@symmio/trading-react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TimelockAccountActions } from "./timelock-account-actions";
import type { TimelockContext } from "./use-timelock-context";

const submit = vi.hoisted(() => vi.fn());
vi.mock("@symmio/trading-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@symmio/trading-react")>()),
  useAddMargin: () => ({ mutateAsync: submit }),
  useRemoveMargin: () => ({ mutateAsync: submit }),
  useAllocate: () => ({}),
  useDeallocate: () => ({}),
  useDeleteSubAccount: () => ({}),
  useTimelockApprovalProvider: () => ({}),
}));
vi.mock("../gasless/gasless-write-mode-store", () => ({ useGaslessWriteOption: () => ({ gasless: true }) }));
vi.mock("./timelock-recovery", () => ({
  withTimelockAttemptLock: (_key: string, action: () => Promise<void>) => action(),
  clearRejectedApprovalAttempt: vi.fn(),
  recoveryTransactionHash: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each(["addMargin", "removeMargin"])("offers hash lookup for a successful protected %s", async (method) => {
  const context = {
    ready: true,
    chainId: 42161,
    capability: {},
    config: { getClient: () => ({ getBlock: async () => ({ timestamp: 100n }) }) },
  } as unknown as TimelockContext;
  submit.mockRejectedValueOnce(
    new SymmioRequestError({
      kind: "api",
      code: "GASLESS_SUCCEEDED_WITHOUT_TX",
      message: "Request req-1 succeeded.",
      responseData: { request_id: "req-1", status: "succeeded" },
    }),
  );
  render(
    <TimelockAccountActions
      account="0x0000000000000000000000000000000000000001"
      context={context}
      method={method}
      onMethodChange={vi.fn()}
      onBusyChange={vi.fn()}
      recovery={null}
      saveRecovery={vi.fn()}
      storageKey="test"
    />,
  );
  fireEvent.change(screen.getByPlaceholderText("0.00"), { target: { value: "1" } });
  fireEvent.click(screen.getByRole("button", { name: "Request approval and execute" }));
  expect(await screen.findByRole("link", { name: "Check request status" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  expect(submit).toHaveBeenCalledOnce();
});
