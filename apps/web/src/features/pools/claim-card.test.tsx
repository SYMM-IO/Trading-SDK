import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimCard } from "./claim-card";

const ACCOUNT = "0x00000000000000000000000000000000000000aa";
const UNIT = 10n ** 18n;

const mocks = vi.hoisted(() => ({
  auth: { accessToken: "token-a", signIn: vi.fn(), isSigningIn: false },
  scope: { contractAddress: "0xPool", market: { chainId: 8453 } },
  claim: vi.fn(),
  config: vi.fn(),
  poolClaim: vi.fn(),
}));

vi.mock("@symmio/trading-react", () => ({
  useUserProfit: () => ({ data: { claimableReward: 5n * 10n ** 18n }, isPending: false, error: null }),
  useListingConfig: mocks.config,
  useClaimProfit: mocks.claim,
  usePoolClaim: mocks.poolClaim,
  isClaimFeeChangedError: (error: { code?: number } | null) => error?.code === 64,
  isClaimInProgressError: (error: { code?: number } | null) => error?.code === 52,
}));
vi.mock("../solvers/solver-target", () => ({ useSolverKindActive: () => true }));
vi.mock("./listing-auth-context", () => ({ useListingAuth: () => mocks.auth }));
vi.mock("./pool-scope", () => ({ usePoolScope: () => mocks.scope }));
vi.mock("../inspector/method-card", () => ({
  MethodCard: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));
vi.mock("../inspector/subaccount-field", () => ({
  SubAccountField: ({ value, onValueChange }: { value: string; onValueChange: (value: string) => void }) => (
    <input data-testid="account" value={value} onChange={(event) => onValueChange(event.target.value)} />
  ),
}));

const VARIABLES = { accessToken: "token-a", tokenContractAddress: "0xPool", depositChain: 8453 };
const RECEIPT = {
  status: "processing",
  claimRequestId: "claim-1",
  amountClaimed: 5n * UNIT,
  fee: null,
  netAmount: null as bigint | null,
};

const refetchConfig = vi.fn();
let mutate: ReturnType<typeof vi.fn>;
function mutation(rest: object = {}) {
  mocks.claim.mockReturnValue({
    mutate,
    variables: undefined,
    data: undefined,
    error: null,
    isPending: false,
    ...rest,
  });
}
function config(claimFeeUsdc: bigint | null, rest: object = {}) {
  mocks.config.mockReturnValue({
    data: { claimFeeUsdc },
    isPending: false,
    isFetching: false,
    isError: false,
    error: null,
    refetch: refetchConfig,
    ...rest,
  });
}
const accepted = (receipt = RECEIPT) => mutation({ variables: VARIABLES, data: receipt });
const status = (value?: string) => mocks.poolClaim.mockReturnValue({ data: value ? { status: value } : undefined });

const submit = () => screen.getByTestId("claim-submit") as HTMLButtonElement;
const shown = (testId: string) => screen.queryByTestId(testId) !== null;
const pickAccount = () => fireEvent.change(screen.getByTestId("account"), { target: { value: ACCOUNT } });

beforeEach(() => {
  mocks.auth = { ...mocks.auth, accessToken: "token-a" };
  mocks.scope = { contractAddress: "0xPool", market: { chainId: 8453 } };
  mutate = vi.fn();
  mutation();
  config(null);
  status();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ClaimCard request", () => {
  it("sends neither a fee nor a key to a service that reports no fee", () => {
    render(<ClaimCard />);
    pickAccount();
    fireEvent.click(submit());
    expect(mutate.mock.calls[0]![0]).toEqual({ ...VARIABLES, accountAddress: ACCOUNT, amount: 5n * UNIT });
  });

  it("confirms the fee it shows, a zero fee included", () => {
    config(UNIT / 10n);
    const view = render(<ClaimCard />);
    expect(screen.getByTestId("claim-fee").textContent).toContain("0.1");
    pickAccount();
    fireEvent.click(submit());
    expect(mutate.mock.calls[0]![0]).toMatchObject({ expectedFee: UNIT / 10n, idempotencyKey: expect.any(String) });

    config(0n);
    view.rerender(<ClaimCard />);
    expect(shown("claim-fee")).toBe(false);
    fireEvent.click(submit());
    expect(mutate.mock.calls[1]![0]).toMatchObject({ expectedFee: 0n });
  });

  it.each([
    ["loading", { data: undefined, isPending: true }],
    ["unreadable", { data: undefined, isError: true, error: { kind: "api", message: "down" } }],
  ])("does not claim while the fee is %s", (_name, state) => {
    config(null, state);
    render(<ClaimCard />);
    pickAccount();
    expect(submit().disabled).toBe(true);
  });
});

it("keeps claiming possible with the known fee when a refresh of the config fails", () => {
  config(UNIT / 10n, { isError: true, error: { kind: "api", message: "down" } });
  render(<ClaimCard />);
  pickAccount();
  expect(shown("claim-config-error")).toBe(false);
  fireEvent.click(submit());
  expect(mutate.mock.calls[0]![0]).toMatchObject({ expectedFee: UNIT / 10n });
});

describe("ClaimCard retry", () => {
  const key = (call: number) => mutate.mock.calls[call]![0].idempotencyKey;

  it("sends the same key again after a lost answer, and a new one after an answer", () => {
    config(0n);
    render(<ClaimCard />);
    pickAccount();
    mutate.mockImplementation((_variables, options) => options.onSettled(undefined, { status: 0 }));
    fireEvent.click(submit());
    mutate.mockImplementation((_variables, options) => options.onSettled(RECEIPT, null));
    fireEvent.click(submit());
    fireEvent.click(submit());

    expect(key(1)).toBe(key(0));
    expect(key(2)).not.toBe(key(0));
  });

  it("does not send the refused fee again, and confirms the new one", () => {
    // The hook reads the config again after this refusal.
    config(UNIT / 10n, { isFetching: true });
    mutation({ variables: VARIABLES, error: { code: 64, kind: "api", message: "Fee changed" } });
    const view = render(<ClaimCard />);
    pickAccount();
    expect(submit().disabled).toBe(true);

    config(UNIT / 10n, { isError: true });
    view.rerender(<ClaimCard />);
    expect(submit().disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Read the new fee" }));
    expect(refetchConfig).toHaveBeenCalledOnce();

    // A refused fee means there is one: an answer without it is not "free".
    config(null);
    view.rerender(<ClaimCard />);
    expect(submit().disabled).toBe(true);

    config(UNIT / 5n);
    view.rerender(<ClaimCard />);
    expect(screen.getByTestId("claim-fee-changed").textContent).toContain("0.2 USDC");
    fireEvent.click(submit());
    expect(mutate.mock.calls[0]![0]).toMatchObject({ expectedFee: UNIT / 5n });
  });
});

describe("ClaimCard outcome", () => {
  it("says submitted, not claimed, until the payout is final", () => {
    accepted();
    const view = render(<ClaimCard />);
    pickAccount();
    expect(mocks.poolClaim).toHaveBeenLastCalledWith({ accessToken: "token-a", claimRequestId: "claim-1" });
    expect(shown("claim-submitted")).toBe(true);
    expect(shown("claim-success")).toBe(false);
    expect(submit().disabled).toBe(true);

    status("completed");
    view.rerender(<ClaimCard />);
    expect(shown("claim-submitted")).toBe(false);
    expect(screen.getByTestId("claim-success").textContent).toContain("Claimed 5 USDC");
    expect(submit().disabled).toBe(false);
  });

  it("reports the net amount when a fee was kept", () => {
    accepted({ ...RECEIPT, netAmount: 5n * UNIT - UNIT / 10n });
    status("completed");
    render(<ClaimCard />);
    expect(screen.getByTestId("claim-success").textContent).toContain("4.9");
  });

  it("reports a failed payout as unpaid and allows another claim", () => {
    accepted();
    status("failed");
    render(<ClaimCard />);
    pickAccount();
    expect(shown("claim-failed")).toBe(true);
    expect(shown("claim-success")).toBe(false);
    expect(submit().disabled).toBe(false);
  });

  it("keeps a delayed payout running", () => {
    accepted();
    status("delayed");
    render(<ClaimCard />);
    pickAccount();
    expect(shown("claim-delayed")).toBe(true);
    expect(submit().disabled).toBe(true);
  });

  it("does not show one pool's claim under another", () => {
    accepted();
    status("completed");
    const view = render(<ClaimCard />);
    mocks.scope = { contractAddress: "0xOther", market: { chainId: 8453 } };
    view.rerender(<ClaimCard />);
    expect(shown("claim-success")).toBe(false);
    expect(mocks.poolClaim).toHaveBeenLastCalledWith({ accessToken: "token-a", claimRequestId: "" });
  });

  it("does not show one wallet's claim under another", () => {
    accepted();
    status("completed");
    const view = render(<ClaimCard />);
    expect(shown("claim-success")).toBe(true);
    mocks.auth = { ...mocks.auth, accessToken: "token-b" };
    view.rerender(<ClaimCard />);
    expect(shown("claim-success")).toBe(false);
  });

  it("says when the status cannot be read, and reads it again", () => {
    accepted();
    const refetch = vi.fn();
    mocks.poolClaim.mockReturnValue({ data: undefined, error: { status: 404 }, isFetching: false, refetch });
    render(<ClaimCard />);
    expect(shown("claim-submitted")).toBe(true);
    expect(shown("claim-status-stale")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it.each([
    [52, "claim-already-running"],
    [64, "claim-fee-changed"],
    [51, "claim-error"],
  ])("explains refusal %i with %s", (code, testId) => {
    mutation({ variables: VARIABLES, error: { code, kind: "api", message: "Refused" } });
    render(<ClaimCard />);
    expect(["claim-already-running", "claim-fee-changed", "claim-error"].filter(shown)).toEqual([testId]);
  });
});
