import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REFUND_POLL_MS, RefundCard } from "./refund-card";

const mocks = vi.hoisted(() => ({ position: vi.fn(), refund: vi.fn() }));

vi.mock("@symmio/trading-react", () => ({ usePoolPosition: mocks.position, useRefundMarket: mocks.refund }));
vi.mock("wagmi", () => ({ useAccount: () => ({ address: "0x00000000000000000000000000000000000000aa" }) }));
vi.mock("../solvers/solver-target", () => ({ useSolverKindActive: () => true }));
vi.mock("./listing-auth-context", () => ({
  useListingAuth: () => ({ accessToken: "token", signIn: vi.fn(), isSigningIn: false }),
}));
vi.mock("./pool-scope", () => ({ usePoolScope: () => ({ contractAddress: "0xPool", market: { chainId: 42161 } }) }));
vi.mock("../inspector/method-card", () => ({
  MethodCard: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));

const UNIT = 10n ** 18n;

function position(refundableToken: bigint, refundingToken: bigint, refundedToken: bigint) {
  mocks.position.mockReturnValue({ data: { refundableToken, refundingToken, refundedToken } });
}

const submit = () => screen.getByTestId("refund-submit") as HTMLButtonElement;
const lastInterval = () => mocks.position.mock.calls.at(-1)?.[0].refetchInterval;

let mutate: ReturnType<typeof vi.fn>;
beforeEach(() => {
  mutate = vi.fn((_variables, options?: { onSuccess?: () => void }) => options?.onSuccess?.());
  mocks.refund.mockReturnValue({ mutate, isPending: false, isSuccess: false, error: null, data: undefined });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("RefundCard progress", () => {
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

  it("reports the payment once the refunded amount grows, then stops polling", () => {
    position(UNIT, 0n, 0n);
    const view = render(<RefundCard />);
    fireEvent.click(submit());
    expect(mutate).toHaveBeenCalledOnce();
    position(0n, UNIT, 0n);
    view.rerender(<RefundCard />);
    position(0n, 0n, UNIT);
    view.rerender(<RefundCard />);
    expect(screen.getByTestId("refund-paid")).toBeTruthy();
    expect(lastInterval()).toBe(false);
  });

  it("reports a payment that landed before the first refresh", () => {
    position(UNIT, 0n, 0n);
    const view = render(<RefundCard />);
    fireEvent.click(submit());
    position(0n, 0n, UNIT);
    view.rerender(<RefundCard />);
    expect(screen.getByTestId("refund-paid")).toBeTruthy();
  });

  it("reports a failed payment when the deposits go back to rejected", () => {
    position(UNIT, 0n, 0n);
    const view = render(<RefundCard />);
    fireEvent.click(submit());
    position(0n, UNIT, 0n);
    view.rerender(<RefundCard />);
    position(UNIT, 0n, 0n);
    view.rerender(<RefundCard />);
    expect(screen.getByTestId("refund-failed")).toBeTruthy();
    expect(submit().disabled).toBe(false);
  });

  it("does not call a request failed before the deposits were seen refunding", () => {
    position(UNIT, 0n, 0n);
    const view = render(<RefundCard />);
    fireEvent.click(submit());
    view.rerender(<RefundCard />);
    expect(screen.queryByTestId("refund-failed")).toBeNull();
  });
});
