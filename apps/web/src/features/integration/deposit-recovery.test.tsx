import { SubAccountIsolationType } from "@symmio/trading-core";
import type { UseCollateralBalanceReturnType } from "@symmio/trading-react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DepositFlow } from "./deposit-flow";
import { InstantOpenFlow } from "./instant-open-flow";

const state = vi.hoisted(() => ({
  isolation: 0,
  deposit: { error: { code: "GASLESS_SUCCEEDED_WITHOUT_TX", message: "Request req-1 succeeded." } },
}));

vi.mock("@symmio/trading-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@symmio/trading-react")>()),
  useSymmioConfig: () => ({
    getChainConfig: () => ({ addresses: { collateralDecimals: 6 } }),
    listSolverIds: () => ["test"],
    getDefaultSolverId: () => "test",
  }),
  useSymmioChainId: () => 42161,
  useSubAccount: () => ({ data: { isolationType: state.isolation } }),
  useInstantTradeRequiredSelectors: () => [],
  useIsDelegationActive: () => ({}),
  useGrantDelegation: () => ({}),
  useAccountBalanceOf: () => ({ data: 0n }),
  useAccountBalanceInfo: () => ({ data: { allocatedBalance: 0n } }),
  useCollateralAllowance: () => ({ data: 1n }),
  useCollateralBalance: () => ({}),
  useApproveCollateral: () => ({}),
  useDeposit: () => state.deposit,
  useDepositAndAllocate: () => state.deposit,
}));
vi.mock("../session-keys/use-session-key", () => ({ useSessionKey: () => ({}) }));
vi.mock("../timelock/use-timelock-context", () => ({ useTimelockContext: () => ({ unsupported: true }) }));
vi.mock("../inspector/wallet-panel", () => ({ WalletPanel: () => null }));
vi.mock("../magic-sidebar/magic-watch-button", () => ({ MagicWatchButton: () => null }));
vi.mock("./open-position-step", () => ({ OpenPositionStep: () => null }));

const props = {
  ready: true,
  subAccount: "0x0000000000000000000000000000000000000001",
  onSelectSubAccount: vi.fn(),
} as const;

afterEach(cleanup);

it.each([SubAccountIsolationType.CUSTOM, SubAccountIsolationType.MARKET_DIRECTION])(
  "offers hash lookup for successful instant funding with isolation %s",
  (isolation) => {
    state.isolation = isolation;
    render(<InstantOpenFlow {...props} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("link", { name: "Check request status" }).getAttribute("href")).toBe(
      "/gasless#gasless-request",
    );
  },
);

it("shows a completed deposit in the wizard while its hash is pending", () => {
  render(<DepositFlow {...props} decimals={6} balance={{ data: 0n } as UseCollateralBalanceReturnType} />);
  expect(screen.getByTestId("flow-gauge").textContent).toContain("Deposit succeeded");
  expect(screen.getByRole("link", { name: "Check request status" })).toBeTruthy();
});
