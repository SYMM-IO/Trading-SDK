import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ClaimHistoryCard } from "./claim-history-card";

const mocks = vi.hoisted(() => ({ history: vi.fn() }));

vi.mock("@symmio/trading-react", () => ({
  useClaimHistory: mocks.history,
  isPoolClaimSettled: ({ status }: { status: string }) => status === "completed" || status === "failed",
}));
vi.mock("../solvers/solver-target", () => ({ useSolverKindActive: () => true }));
vi.mock("./listing-auth-context", () => ({ useListingAuth: () => ({ accessToken: "token-a" }) }));
vi.mock("./pool-scope", () => ({ usePoolScope: () => ({ contractAddress: "" }) }));
vi.mock("./sign-in-note", () => ({ SignInNote: () => null }));
vi.mock("../inspector/method-card", () => ({
  MethodCard: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));

const page = (...statuses: string[]) => ({
  count: statuses.length,
  items: statuses.map((status, index) => ({
    claimRequestId: `claim-${index}`,
    accountAddress: "0x00000000000000000000000000000000000000aa",
    amount: 10n ** 18n,
    transactionHash: null,
    time: 1_800_000_000,
    status,
  })),
});
const refetch = vi.fn();
const answer = (data: object | undefined, error: object | null = null) =>
  mocks.history.mockReturnValue({ data, error, isPending: false, isFetching: false, refetch });

const shown = (testId: string) => screen.queryByTestId(testId) !== null;

beforeEach(() => answer(page("completed")));
afterEach(cleanup);

it.each([
  { statuses: ["completed", "failed"], error: null, delay: false },
  { statuses: [], error: null, delay: false },
  { statuses: ["completed", "processing", "delayed"], error: null, delay: 5_000 },
  { statuses: ["delayed"], error: null, delay: 60_000 },
  { statuses: ["processing"], error: new Error("down"), delay: 60_000 },
])("reads a page with $statuses again after $delay ms", ({ statuses, error, delay }) => {
  render(<ClaimHistoryCard />);
  const { refetchInterval } = mocks.history.mock.lastCall![0].query;
  expect(refetchInterval({ state: { data: page(...statuses), error } })).toBe(delay);
});

it("keeps the rows when they cannot be read again, says so, and tries again", () => {
  answer(page("processing"), { status: 500, kind: "api", message: "down" });
  render(<ClaimHistoryCard />);
  expect(screen.getByTestId("claim-history-table").textContent).toContain("Processing");
  expect(shown("claim-history-error")).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refetch).toHaveBeenCalledOnce();
});

it("reports a history that never loaded", () => {
  answer(undefined, { status: 500, kind: "api", message: "down" });
  render(<ClaimHistoryCard />);
  expect(screen.getByTestId("claim-history-error").textContent).toContain("down");
  expect(shown("claim-history-table")).toBe(false);
});
