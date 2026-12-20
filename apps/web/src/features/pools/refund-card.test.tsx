import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REFUND_POLL_MS, REFUND_WATCH_LIMIT_MS, RefundCard } from "./refund-card";

const WALLET_A = "0x00000000000000000000000000000000000000aa";
const WALLET_B = "0x00000000000000000000000000000000000000bb";
const SOLANA_RECIPIENT = "7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV";

const mocks = vi.hoisted(() => ({
  position: vi.fn(),
  refund: vi.fn(),
  invalidate: vi.fn(),
  account: { address: "" },
  scope: { contractAddress: "0xPool", market: { chainId: 42161 } },
}));

vi.mock("@symmio/trading-react", () => ({
  usePoolPosition: mocks.position,
  useRefundMarket: mocks.refund,
  useSymmioChainId: () => 42161,
  invalidateRefundReads: mocks.invalidate,
  isRefundInProgressError: (error: { code?: number }) => error.code === 54,
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("wagmi", () => ({ useAccount: () => mocks.account }));
vi.mock("../solvers/solver-target", () => ({ useSolverKindActive: () => true }));
vi.mock("./listing-auth-context", () => ({
  useListingAuth: () => ({ accessToken: "token", signIn: vi.fn(), isSigningIn: false }),
}));
vi.mock("./pool-scope", () => ({ usePoolScope: () => mocks.scope }));
vi.mock("../inspector/method-card", () => ({
  MethodCard: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));

const UNIT = 10n ** 18n;
type Amount = bigint | null;

const refetch = vi.fn();
function position(refundableToken: Amount, refundingToken: Amount, refundedToken: Amount, isLoading = false) {
  mocks.position.mockReturnValue({
    data: isLoading ? undefined : { refundableToken, refundingToken, refundedToken },
    isLoading,
    refetch,
  });
}

type Answer = { refundId: string } | { code: number; kind: string; message: string } | "none";
let answer: Answer;
let mutate: ReturnType<typeof vi.fn>;

const submit = () => screen.getByTestId("refund-submit") as HTMLButtonElement;
const lastInterval = () => mocks.position.mock.calls.at(-1)?.[0].refetchInterval;
const shown = (testId: string) => screen.queryByTestId(testId) !== null;

beforeEach(() => {
  mocks.account.address = WALLET_A;
  mocks.scope.contractAddress = "0xPool";
  mocks.scope.market = { chainId: 42161 };
  answer = { refundId: "refund-1" };
  mutate = vi.fn((_variables, options: { onSuccess: (data: unknown) => void; onError: (error: unknown) => void }) => {
    if (answer === "none") return;
    if ("refundId" in answer) options.onSuccess(answer);
    else options.onError(answer);
  });
  mocks.refund.mockReturnValue({ mutate, isPending: false });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

/** Render, then request a refund of one rejected token. */
function requestRefund(refundedBefore = 0n) {
  position(UNIT, 0n, refundedBefore);
  const view = render(<RefundCard />);
  fireEvent.click(submit());
  return view;
}

describe("RefundCard amounts", () => {
  it("shows the amounts and offers Refund for rejected deposits, without polling", () => {
    position(2n * UNIT, 0n, 0n);
    render(<RefundCard />);
    expect(screen.getByTestId("refund-refundable").textContent).toContain("2");
    expect(submit().disabled).toBe(false);
    expect(submit().textContent).toBe("Refund");
    expect(lastInterval()).toBe(false);
  });

  it("disables Refund with nothing to refund", () => {
    position(0n, 0n, UNIT);
    render(<RefundCard />);
    expect(submit().disabled).toBe(true);
    expect(screen.getByTestId("refund-idle").textContent).toContain("no rejected deposit");
  });

  it("disables Refund and polls the history while a refund is in progress", () => {
    position(0n, UNIT, 0n);
    render(<RefundCard />);
    expect(submit().disabled).toBe(true);
    expect(submit().textContent).toBe("Refund in progress");
    expect(lastInterval()).toBe(REFUND_POLL_MS);
  });

  it("refuses to send while the amounts are still loading", () => {
    position(null, null, null, true);
    render(<RefundCard />);
    expect(submit().disabled).toBe(true);
    expect(screen.getByTestId("refund-idle").textContent).toContain("Reading your deposits");
  });

  it("keeps an incomplete history unknown, even with an earlier payout, and offers to read it again", () => {
    position(null, null, 5n * UNIT);
    render(<RefundCard />);
    expect(submit().disabled).toBe(true);
    fireEvent.click(screen.getByTestId("refund-read-again"));
    expect(refetch).toHaveBeenCalledOnce();
  });
});

describe("RefundCard follows a request", () => {
  it("keeps Refund disabled and polling through a stale read, then a failed read", () => {
    const view = requestRefund();
    expect(mutate).toHaveBeenCalledOnce();
    expect(shown("refund-success")).toBe(true);
    // Stale: the history still shows the deposit rejected.
    position(UNIT, 0n, 0n);
    view.rerender(<RefundCard />);
    expect(submit().disabled).toBe(true);
    expect(submit().textContent).toBe("Refund in progress");
    expect(lastInterval()).toBe(REFUND_POLL_MS);
    expect(shown("refund-failed")).toBe(false);
    // Failed read: the amounts become unknown.
    position(null, null, null);
    view.rerender(<RefundCard />);
    expect(submit().disabled).toBe(true);
    expect(lastInterval()).toBe(REFUND_POLL_MS);
  });

  it("treats 409 / 54 as an accepted request", () => {
    answer = { code: 54, kind: "api", message: "Refund already in progress" };
    requestRefund();
    expect(shown("refund-in-progress")).toBe(true);
    expect(shown("refund-error")).toBe(false);
    expect(submit().disabled).toBe(true);
    expect(lastInterval()).toBe(REFUND_POLL_MS);
  });

  it("reports the payment, refreshes the other views once and stops polling", () => {
    const view = requestRefund();
    position(0n, UNIT, 0n);
    view.rerender(<RefundCard />);
    position(0n, 0n, UNIT);
    view.rerender(<RefundCard />);
    expect(shown("refund-paid")).toBe(true);
    expect(mocks.invalidate).toHaveBeenCalledOnce();
    expect(lastInterval()).toBe(false);
  });

  it("reports a payment that landed before the first refresh", () => {
    const view = requestRefund();
    position(0n, 0n, UNIT);
    view.rerender(<RefundCard />);
    expect(shown("refund-paid")).toBe(true);
    expect(mocks.invalidate).toHaveBeenCalledOnce();
  });

  it("does not count an earlier payout as this request's payment", () => {
    const view = requestRefund(5n * UNIT);
    position(0n, UNIT, 5n * UNIT);
    view.rerender(<RefundCard />);
    position(UNIT, 0n, 5n * UNIT);
    view.rerender(<RefundCard />);
    expect(shown("refund-paid")).toBe(false);
    expect(shown("refund-failed")).toBe(true);
  });

  it("reports a failed payment when the deposits go back to rejected, and refreshes the other views", () => {
    const view = requestRefund();
    position(0n, UNIT, 0n);
    view.rerender(<RefundCard />);
    position(UNIT, 0n, 0n);
    view.rerender(<RefundCard />);
    expect(shown("refund-failed")).toBe(true);
    expect(mocks.invalidate).toHaveBeenCalledOnce();
    expect(submit().disabled).toBe(false);
  });

  it("shows a refused retry after a failed payment, not the old failure", () => {
    const view = requestRefund();
    position(0n, UNIT, 0n);
    view.rerender(<RefundCard />);
    position(UNIT, 0n, 0n);
    view.rerender(<RefundCard />);
    answer = { code: 51, kind: "api", message: "Refunds are paused" };
    fireEvent.click(submit());
    expect(shown("refund-failed")).toBe(false);
    expect(screen.getByTestId("refund-error").textContent).toContain("Refunds are paused");
    // A refused request is not followed.
    expect(lastInterval()).toBe(false);
  });

  it("stops after the watch window and lets the user check again", () => {
    vi.useFakeTimers();
    const view = requestRefund();
    position(0n, UNIT, 0n);
    view.rerender(<RefundCard />);
    act(() => vi.advanceTimersByTime(REFUND_WATCH_LIMIT_MS));
    expect(shown("refund-unresolved")).toBe(true);
    expect(lastInterval()).toBe(false);
    fireEvent.click(screen.getByTestId("refund-check-again"));
    expect(refetch).toHaveBeenCalledOnce();
    expect(lastInterval()).toBe(REFUND_POLL_MS);
  });

  it("follows a new request sent after the watch window ended", () => {
    vi.useFakeTimers();
    answer = { refundId: "refund-1" };
    const view = requestRefund();
    // The history never shows the first request as refunding.
    view.rerender(<RefundCard />);
    act(() => vi.advanceTimersByTime(REFUND_WATCH_LIMIT_MS));
    expect(shown("refund-unresolved")).toBe(true);
    expect(submit().disabled).toBe(false);

    answer = { refundId: "refund-2" };
    fireEvent.click(submit());
    expect(mutate).toHaveBeenCalledTimes(2);
    expect(submit().disabled).toBe(true);
    expect(lastInterval()).toBe(REFUND_POLL_MS);
    expect(shown("refund-unresolved")).toBe(false);
    expect(screen.getByTestId("refund-success").textContent).toContain("refund-2");
  });
});

describe("RefundCard scope", () => {
  it("does not carry a request or its outcome to another wallet", () => {
    answer = "none";
    const view = requestRefund();
    mocks.account.address = WALLET_B;
    position(UNIT, 0n, 4n * UNIT);
    view.rerender(<RefundCard />);
    expect(shown("refund-paid")).toBe(false);
    expect(submit().disabled).toBe(false);
  });

  it("does not show a request id under another pool", () => {
    const view = requestRefund();
    expect(shown("refund-success")).toBe(true);
    mocks.scope.contractAddress = "0xOtherPool";
    position(UNIT, 0n, 0n);
    view.rerender(<RefundCard />);
    expect(shown("refund-success")).toBe(false);
    expect(submit().disabled).toBe(false);
  });

  it("asks for a Solana recipient on a Solana pool", () => {
    mocks.scope.market = { chainId: 0 };
    position(UNIT, 0n, 0n);
    render(<RefundCard />);
    expect(submit().disabled).toBe(true);
    const field = screen.getByTestId("refund-recipient");
    fireEvent.change(field, { target: { value: WALLET_A } });
    expect(submit().disabled).toBe(true);
    fireEvent.change(field, { target: { value: SOLANA_RECIPIENT } });
    expect(submit().disabled).toBe(false);
    fireEvent.click(submit());
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({ depositChain: 0, recipientAddress: SOLANA_RECIPIENT });
  });
});
