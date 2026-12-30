import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ClaimSummaryCard } from "./claim-summary-card";

const UNIT = 10n ** 18n;

const mocks = vi.hoisted(() => ({ summary: vi.fn() }));

vi.mock("@symmio/trading-react", () => ({ useClaimSummary: mocks.summary }));
vi.mock("../solvers/solver-target", () => ({ useSolverKindActive: () => true }));
vi.mock("./listing-auth-context", () => ({ useListingAuth: () => ({ accessToken: "token-a" }) }));
vi.mock("./sign-in-note", () => ({ SignInNote: () => null }));
vi.mock("../inspector/method-card", () => ({
  MethodCard: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));

const POOL = {
  tokenContractAddress: "0xPool",
  depositChain: 8453,
  claimableReward: UNIT,
  reservedReward: 0n,
  claimStatus: null,
  eligible: true,
  reason: null,
};
const SUMMARY = {
  claimFeeUsdc: 0n,
  totalEligibleReward: 5n * UNIT,
  totalClaimableReward: 8n * UNIT,
  totalReservedReward: 2n * UNIT,
  count: 0,
  items: [] as object[],
};
const refetch = vi.fn();
const answer = (data: object | undefined, error: object | null = null) =>
  mocks.summary.mockReturnValue({ data, error, isFetching: false, isPlaceholderData: false, refetch });

const shown = (testId: string) => screen.queryByTestId(testId) !== null;

beforeEach(() => answer(SUMMARY));
afterEach(cleanup);

it("shows the totals, and which pools are left out and why", () => {
  answer({
    ...SUMMARY,
    count: 3,
    items: [
      { ...POOL, walletId: "1", tokenTicker: "IN" },
      { ...POOL, walletId: "2", tokenTicker: "LOW", eligible: false, reason: "claim_below_minimum" },
      { ...POOL, walletId: "3", tokenTicker: "BUSY", eligible: false, reason: null, claimStatus: "delayed" },
    ],
  });
  render(<ClaimSummaryCard />);
  expect(screen.getByTestId("claim-summary-eligible").textContent).toContain("5");
  expect(screen.getByTestId("claim-summary-claimable").textContent).toContain("8");
  expect(screen.getByTestId("claim-summary-reserved").textContent).toContain("2");
  const rows = screen.getByTestId("claim-summary-table").textContent;
  for (const text of ["Included", "Below the claim minimum", "Not included", "In review"]) expect(rows).toContain(text);
});

it("says there are no positions, without a pager", () => {
  render(<ClaimSummaryCard />);
  expect(screen.getByTestId("claim-summary-table").textContent).toContain("You have no pool positions.");
  expect(shown("claim-summary-table-pagination")).toBe(false);
});

it("asks the service for the next page", () => {
  answer({ ...SUMMARY, count: 25, items: [{ ...POOL, walletId: "1", tokenTicker: "ONE" }] });
  render(<ClaimSummaryCard />);
  expect(mocks.summary).toHaveBeenLastCalledWith(expect.objectContaining({ start: 0, size: 10 }));
  fireEvent.click(screen.getByRole("button", { name: /next page/i }));
  expect(mocks.summary).toHaveBeenLastCalledWith(expect.objectContaining({ start: 10, size: 10 }));
});

it("leaves a way back when the next page cannot be read", () => {
  answer({ ...SUMMARY, count: 25, items: [{ ...POOL, walletId: "1", tokenTicker: "ONE" }] });
  const view = render(<ClaimSummaryCard />);
  fireEvent.click(screen.getByRole("button", { name: /next page/i }));

  answer(undefined, { status: 500, kind: "api", message: "down" });
  view.rerender(<ClaimSummaryCard />);
  expect(shown("claim-summary-error")).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: /previous page/i }));
  expect(mocks.summary).toHaveBeenLastCalledWith(expect.objectContaining({ start: 0, size: 10 }));
});

it("keeps the last summary when it cannot be read again, says so, and tries again", () => {
  answer(SUMMARY, { status: 500, kind: "api", message: "down" });
  render(<ClaimSummaryCard />);
  expect(shown("claim-summary-eligible")).toBe(true);
  expect(shown("claim-summary-error")).toBe(false);
  expect(screen.getByTestId("claim-summary-stale").textContent).toContain("could not be refreshed");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refetch).toHaveBeenCalledOnce();
});

it("never reads a loading or failed answer as zero", () => {
  answer(undefined);
  const view = render(<ClaimSummaryCard />);
  expect(shown("claim-summary-loading")).toBe(true);

  answer(undefined, { status: 500, kind: "api", message: "down" });
  view.rerender(<ClaimSummaryCard />);
  expect(screen.getByTestId("claim-summary-error").textContent).toContain("down");
  expect(shown("claim-summary-eligible")).toBe(false);
});

it.each([404, 422])("reads a %i as not offered here", (status) => {
  answer(undefined, { status, kind: "api", message: "Not Found" });
  render(<ClaimSummaryCard />);
  expect(shown("claim-summary-unavailable")).toBe(true);
  expect(shown("claim-summary-error")).toBe(false);
});

it("keeps saying so while the summary is read again, until there is one", () => {
  answer(undefined, { status: 422, kind: "api", message: "Unprocessable" });
  const view = render(<ClaimSummaryCard />);
  answer(undefined);
  view.rerender(<ClaimSummaryCard />);
  expect(shown("claim-summary-unavailable")).toBe(true);
  expect(shown("claim-summary-loading")).toBe(false);

  answer(SUMMARY);
  view.rerender(<ClaimSummaryCard />);
  expect(shown("claim-summary-unavailable")).toBe(false);
  expect(shown("claim-summary-eligible")).toBe(true);
});
