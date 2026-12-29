import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimCard } from "./claim-card";

const ACCOUNT = "0x00000000000000000000000000000000000000aa";
const UNIT = 10n ** 18n;

const mocks = vi.hoisted(() => ({
  auth: { accessToken: "token-a" as string | null, signIn: vi.fn(), isSigningIn: false },
  scope: { contractAddress: "0xPool", market: { chainId: 8453 } },
  claim: vi.fn(),
  config: vi.fn(),
  poolClaim: vi.fn(),
  reward: { claimable: 0n },
  wallet: { address: "0xWalletA" },
}));

vi.mock("@symmio/trading-react", () => ({
  useUserProfit: () => ({ data: { claimableReward: mocks.reward.claimable }, isPending: false, error: null }),
  useListingConfig: mocks.config,
  useClaimProfit: mocks.claim,
  usePoolClaim: mocks.poolClaim,
  useWalletAccount: () => mocks.wallet,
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
  SubAccountField: (props: { value: string; onValueChange: (value: string) => void; hint: string }) => (
    <>
      <input data-testid="account" value={props.value} onChange={(event) => props.onValueChange(event.target.value)} />
      <p data-testid="hint">{props.hint}</p>
    </>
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
function config(claimFeeUsdc: bigint | null, rest: object = {}, minimumClaimUsdc: bigint | null = null) {
  mocks.config.mockReturnValue({
    data: { claimFeeUsdc, minimumClaimUsdc },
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
  mocks.reward.claimable = 5n * UNIT;
  mocks.wallet = { address: "0xWalletA" };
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

describe("ClaimCard reward the service would refuse", () => {
  const USDC_UNIT = 10n ** 12n;

  it.each([
    { name: "nothing", reward: 0n, fee: 0n, minimum: 0n, reason: "nothing to claim" },
    { name: "a leftover below one unit of USDC", reward: USDC_UNIT - 1n, fee: 0n, minimum: 0n, reason: "nothing to" },
    { name: "a leftover without a fee or a minimum", reward: 7n, fee: null, minimum: null, reason: "nothing to claim" },
    {
      name: "less than the minimum",
      reward: 20n * UNIT - 1n,
      fee: 0n,
      minimum: 20n * UNIT,
      reason: "minimum claim is 20",
    },
    { name: "no more than the fee", reward: UNIT + USDC_UNIT - 1n, fee: UNIT, minimum: 0n, reason: "claim fee is 1" },
    {
      name: "no more than the fee and the minimum",
      reward: UNIT,
      fee: 2n * UNIT,
      minimum: 2n * UNIT + USDC_UNIT,
      reason: "claim fee is 2",
    },
  ])("does not offer $name, and says why", ({ reward, fee, minimum, reason }) => {
    mocks.reward.claimable = reward;
    config(fee, {}, minimum);
    render(<ClaimCard />);
    pickAccount();
    expect(submit().disabled).toBe(true);
    expect(screen.getByTestId("hint").textContent).toContain(reason);
  });

  it.each([
    { name: "exactly the minimum", reward: 20n * UNIT, fee: 0n, minimum: 20n * UNIT },
    { name: "one unit of USDC more than the fee", reward: UNIT + USDC_UNIT, fee: UNIT, minimum: 0n },
  ])("offers $name", ({ reward, fee, minimum }) => {
    mocks.reward.claimable = reward;
    config(fee, {}, minimum);
    render(<ClaimCard />);
    pickAccount();
    expect(submit().disabled).toBe(false);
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
  it("sends a new key with every confirmation", () => {
    config(0n);
    render(<ClaimCard />);
    pickAccount();
    mutate.mockImplementation((_variables, options) => options.onSettled(RECEIPT, null));
    fireEvent.click(submit());
    fireEvent.click(submit());

    const [first, second] = mutate.mock.calls.map(([variables]) => variables.idempotencyKey);
    expect(second).not.toBe(first);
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

describe("ClaimCard lost answer", () => {
  type Failure = { status?: number; code?: number; message: string };

  /** The service's next answer: `null` accepts the claim. */
  function answer(error: Failure | null) {
    mutate.mockImplementation((variables, options) => {
      mutation(error ? { variables, error: { kind: "api", ...error } } : { variables, data: RECEIPT });
      options.onSettled(error ? undefined : RECEIPT, error);
    });
  }
  const checkAgain = () => fireEvent.click(screen.getByRole("button", { name: "Check again" }));

  it.each([{ message: "Network Error" }, { status: 408, message: "Timeout" }, { status: 502, message: "Bad gateway" }])(
    "repeats the same request after %o, and follows the claim it brings back",
    (failure) => {
      config(0n);
      render(<ClaimCard />);
      pickAccount();
      answer(failure);
      fireEvent.click(submit());
      expect(screen.getByTestId("claim-unanswered").textContent).toContain(failure.message);
      expect(shown("claim-error")).toBe(false);

      // The accepted claim holds the reward by now, and new rewards came in.
      mocks.reward.claimable = 2n * UNIT;
      answer(null);
      checkAgain();
      expect(mutate.mock.calls[1]![0]).toEqual(mutate.mock.calls[0]![0]);
      expect(shown("claim-unanswered")).toBe(false);
      expect(shown("claim-submitted")).toBe(true);
      expect(mocks.poolClaim).toHaveBeenLastCalledWith(expect.objectContaining({ claimRequestId: "claim-1" }));
    },
  );

  it("still offers the check when the check itself hits a rate limit", () => {
    config(0n);
    const view = render(<ClaimCard />);
    pickAccount();
    answer({ message: "Network Error" });
    fireEvent.click(submit());
    answer({ status: 429, message: "Too many requests" });
    checkAgain();
    view.rerender(<ClaimCard />);
    expect(screen.getByTestId("claim-unanswered").textContent).toContain("Too many requests");
  });

  it("does not block another claim, and is kept until the service decided one", () => {
    config(0n);
    const view = render(<ClaimCard />);
    pickAccount();
    answer({ message: "Network Error" });
    fireEvent.click(submit());

    answer({ status: 429, message: "Too many requests" });
    fireEvent.click(submit());
    view.rerender(<ClaimCard />);
    checkAgain();
    expect(mutate.mock.calls[1]![0].idempotencyKey).not.toBe(mutate.mock.calls[0]![0].idempotencyKey);
    expect(mutate.mock.calls[2]![0]).toEqual(mutate.mock.calls[0]![0]);

    // The lost one was accepted and is still running.
    answer({ status: 409, code: 52, message: "Claim in progress" });
    fireEvent.click(submit());
    expect(shown("claim-unanswered")).toBe(false);
    expect(shown("claim-already-running")).toBe(true);
  });

  it("can still be checked after the session expired and the same wallet signed in again", () => {
    config(0n);
    const view = render(<ClaimCard />);
    pickAccount();
    answer({ message: "Network Error" });
    fireEvent.click(submit());
    answer({ status: 401, message: "Expired" });
    checkAgain();

    mocks.auth = { ...mocks.auth, accessToken: null };
    view.rerender(<ClaimCard />);
    expect((screen.getByRole("button", { name: "Check again" }) as HTMLButtonElement).disabled).toBe(true);
    expect(submit().disabled).toBe(false);

    mocks.auth = { ...mocks.auth, accessToken: "token-a2" };
    view.rerender(<ClaimCard />);
    answer(null);
    checkAgain();
    expect(mutate.mock.calls[2]![0]).toEqual({ ...mutate.mock.calls[0]![0], accessToken: "token-a2" });
    expect(shown("claim-submitted")).toBe(true);
  });

  it("is kept for its own wallet and pool while another one claims", () => {
    config(0n);
    const view = render(<ClaimCard />);
    pickAccount();
    answer({ message: "Network Error" });
    fireEvent.click(submit());

    mocks.scope = { contractAddress: "0xOther", market: { chainId: 8453 } };
    view.rerender(<ClaimCard />);
    expect(shown("claim-unanswered")).toBe(false);
    answer(null);
    fireEvent.click(submit());

    mocks.scope = { contractAddress: "0xPool", market: { chainId: 8453 } };
    mocks.wallet = { address: "0xWalletB" };
    view.rerender(<ClaimCard />);
    expect(shown("claim-unanswered")).toBe(false);

    mocks.wallet = { address: "0xWalletA" };
    view.rerender(<ClaimCard />);
    checkAgain();
    expect(mutate.mock.calls[2]![0]).toEqual(mutate.mock.calls[0]![0]);
  });

  it("shows the refusal once the service gave one", () => {
    config(0n);
    render(<ClaimCard />);
    pickAccount();
    answer({ message: "Network Error" });
    fireEvent.click(submit());
    answer({ status: 400, message: "Refused" });
    checkAgain();
    expect(shown("claim-unanswered")).toBe(false);
    expect(screen.getByTestId("claim-error").textContent).toContain("Refused");
  });

  it("does not repeat a request the service could not recognize, and points at the history", () => {
    config(null);
    render(<ClaimCard />);
    pickAccount();
    answer({ message: "Network Error" });
    fireEvent.click(submit());
    expect(screen.getByTestId("claim-unanswered").textContent).toContain("claim history");
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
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
