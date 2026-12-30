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
  chainId: 42161,
}));

vi.mock("@symmio/trading-react", () => ({
  useUserProfit: () => ({ data: { claimableReward: mocks.reward.claimable }, isPending: false, error: null }),
  useListingConfig: mocks.config,
  useClaimProfit: mocks.claim,
  usePoolClaim: mocks.poolClaim,
  useSymmioChainId: () => mocks.chainId,
  useWalletAccount: () => mocks.wallet,
  isPoolClaimSettled: ({ status }: { status: string }) => status === "completed" || status === "failed",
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

type Failure = { status?: number; code?: number; message: string };

const refetchConfig = vi.fn();
const mutate = vi.fn();
/** The service's next answer: `null` accepts the claim. */
function answer(error: Failure | null, receipt = RECEIPT) {
  mutate.mockImplementation((_variables, { onSettled }) =>
    onSettled(error ? undefined : receipt, error && { kind: "api", ...error }),
  );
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
const status = (value?: string) => mocks.poolClaim.mockReturnValue({ data: value ? { status: value } : undefined });

const submit = () => screen.getByTestId("claim-submit") as HTMLButtonElement;
const shown = (testId: string) => screen.queryByTestId(testId) !== null;
const pickAccount = (value = ACCOUNT) => fireEvent.change(screen.getByTestId("account"), { target: { value } });
const sendAgain = () => fireEvent.click(screen.getByRole("button", { name: "Send it again" }));
const pickPool = (contractAddress: string) => (mocks.scope = { contractAddress, market: { chainId: 8453 } });

/** Send a claim that the service answers like this. */
function claim(error: Failure | null = null, receipt = RECEIPT) {
  answer(error, receipt);
  const view = render(<ClaimCard />);
  pickAccount();
  fireEvent.click(submit());
  return view;
}

beforeEach(() => {
  mocks.auth = { ...mocks.auth, accessToken: "token-a" };
  mocks.scope = { contractAddress: "0xPool", market: { chainId: 8453 } };
  mocks.reward.claimable = 5n * UNIT;
  mocks.wallet = { address: "0xWalletA" };
  mocks.chainId = 42161;
  mocks.claim.mockReturnValue({ mutate, isPending: false });
  mutate.mockReset();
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
    config(UNIT / 10n);
    const view = claim({ status: 409, code: 64, message: "Fee changed" });
    // The hook reads the config again after this refusal.
    config(UNIT / 10n, { isFetching: true });
    view.rerender(<ClaimCard />);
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
    expect(mutate.mock.calls[1]![0]).toMatchObject({ expectedFee: UNIT / 5n });
  });
});

describe("ClaimCard lost answer", () => {
  const LOST = { message: "Network Error" };
  const request = (index: number) => mutate.mock.calls[index]![0];
  beforeEach(() => config(0n));

  it.each([LOST, { status: 408, message: "Timeout" }, { status: 502, message: "Bad gateway" }])(
    "repeats the same request after %o, and follows the claim it brings back",
    (failure) => {
      claim(failure);
      expect(screen.getByTestId("claim-unanswered").textContent).toContain(failure.message);
      expect(shown("claim-error")).toBe(false);

      // The accepted claim holds the reward by now, and new rewards came in.
      mocks.reward.claimable = 2n * UNIT;
      answer(null);
      sendAgain();
      expect(request(1)).toEqual(request(0));
      expect(shown("claim-unanswered")).toBe(false);
      expect(shown("claim-submitted")).toBe(true);
      expect(mocks.poolClaim).toHaveBeenLastCalledWith(expect.objectContaining({ claimRequestId: "claim-1" }));
    },
  );

  it("names the amount and the account it was sent for, whatever the form shows now", () => {
    claim(LOST);
    pickAccount("0x00000000000000000000000000000000000000bb");
    expect(screen.getByTestId("claim-unanswered").textContent).toContain("5 USDC to 0x0000…00aa");
    sendAgain();
    expect(request(1).accountAddress).toBe(ACCOUNT);
  });

  it("can still be sent again when the repeat hits a rate limit", () => {
    claim(LOST);
    answer({ status: 429, message: "Too many requests" });
    sendAgain();
    expect(screen.getByTestId("claim-unanswered").textContent).toContain("Too many requests");
  });

  it.each([
    { status: 429, message: "Too many requests" },
    { status: 409, code: 51, message: "Claims are paused" },
  ])("is kept when another claim is refused with %o, and shows that refusal apart", (refusal) => {
    claim(LOST);
    answer(refusal);
    fireEvent.click(submit());
    expect(request(1).idempotencyKey).not.toBe(request(0).idempotencyKey);
    expect(screen.getByTestId("claim-unanswered").textContent).not.toContain(refusal.message);
    expect(screen.getByTestId("claim-error").textContent).toContain(refusal.message);

    sendAgain();
    expect(request(2)).toEqual(request(0));
  });

  it("is over when another claim is accepted, or finds it still running", () => {
    claim(LOST);
    answer({ status: 409, code: 52, message: "Claim in progress" });
    fireEvent.click(submit());
    expect(shown("claim-unanswered")).toBe(false);
    expect(shown("claim-already-running")).toBe(true);

    answer(LOST);
    fireEvent.click(submit());
    expect(shown("claim-unanswered")).toBe(true);
    answer(null);
    fireEvent.click(submit());
    expect(shown("claim-unanswered")).toBe(false);
    expect(shown("claim-submitted")).toBe(true);
  });

  it("can still be sent again after the session expired and the same wallet signed in again", () => {
    const view = claim(LOST);
    answer({ status: 401, message: "Expired" });
    sendAgain();

    mocks.auth = { ...mocks.auth, accessToken: null };
    view.rerender(<ClaimCard />);
    expect((screen.getByRole("button", { name: "Send it again" }) as HTMLButtonElement).disabled).toBe(true);
    expect(submit().disabled).toBe(false);

    mocks.auth = { ...mocks.auth, accessToken: "token-a2" };
    view.rerender(<ClaimCard />);
    answer(null);
    sendAgain();
    expect(request(2)).toEqual({ ...request(0), accessToken: "token-a2" });
    expect(shown("claim-submitted")).toBe(true);
  });

  it("is kept for its own wallet and pool while another one claims", () => {
    const view = claim(LOST);

    pickPool("0xOther");
    view.rerender(<ClaimCard />);
    expect(shown("claim-unanswered")).toBe(false);
    answer(null);
    fireEvent.click(submit());

    pickPool("0xPool");
    mocks.wallet = { address: "0xWalletB" };
    view.rerender(<ClaimCard />);
    expect(shown("claim-unanswered")).toBe(false);

    mocks.wallet = { address: "0xWalletA" };
    view.rerender(<ClaimCard />);
    sendAgain();
    expect(request(2)).toEqual(request(0));
  });

  it("shows the refusal once the service gave one", () => {
    claim(LOST);
    answer({ status: 400, message: "Refused" });
    sendAgain();
    expect(shown("claim-unanswered")).toBe(false);
    expect(screen.getByTestId("claim-error").textContent).toContain("Refused");
  });

  it("without a key points at the history instead of sending it again, and can be dismissed", () => {
    config(null);
    claim(LOST);
    expect(screen.getByTestId("claim-unanswered").textContent).toContain("claim history");
    expect(screen.queryByRole("button", { name: "Send it again" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(shown("claim-unanswered")).toBe(false);
    expect(shown("claim-idle")).toBe(true);
  });
});

describe("ClaimCard outcome", () => {
  it("says submitted, not claimed, until the payout is final", () => {
    const view = claim();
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
    status("completed");
    claim(null, { ...RECEIPT, netAmount: 5n * UNIT - UNIT / 10n });
    expect(screen.getByTestId("claim-success").textContent).toContain("4.9");
  });

  it("reports a failed payout as unpaid and allows another claim", () => {
    status("failed");
    claim();
    expect(shown("claim-failed")).toBe(true);
    expect(shown("claim-success")).toBe(false);
    expect(submit().disabled).toBe(false);
  });

  it.each([
    ["delayed", "claim-delayed"],
    ["something-new", "claim-submitted"],
  ])("keeps a claim that is %s running", (value, testId) => {
    status(value);
    claim();
    expect(shown(testId)).toBe(true);
    expect(submit().disabled).toBe(true);
  });

  it("does not show the last outcome while the next claim is on its way", () => {
    status("completed");
    claim();
    expect(shown("claim-success")).toBe(true);
    mutate.mockImplementation(() => undefined);
    fireEvent.click(submit());
    expect(shown("claim-success")).toBe(false);
  });

  it("follows the claim of each pool again when it is picked again, also after a claim in another one", () => {
    const view = claim();
    pickPool("0xOther");
    view.rerender(<ClaimCard />);
    expect(shown("claim-submitted")).toBe(false);
    expect(mocks.poolClaim).toHaveBeenLastCalledWith({ accessToken: "token-a", claimRequestId: "" });
    answer(null, { ...RECEIPT, claimRequestId: "claim-2" });
    fireEvent.click(submit());
    expect(mocks.poolClaim).toHaveBeenLastCalledWith({ accessToken: "token-a", claimRequestId: "claim-2" });

    pickPool("0xPool");
    status("completed");
    view.rerender(<ClaimCard />);
    expect(mocks.poolClaim).toHaveBeenLastCalledWith({ accessToken: "token-a", claimRequestId: "claim-1" });
    expect(shown("claim-success")).toBe(true);
  });

  it("follows it again after the same wallet signed in again, and never under another wallet or network", () => {
    const view = claim();
    mocks.auth = { ...mocks.auth, accessToken: null };
    view.rerender(<ClaimCard />);
    expect(shown("claim-submitted")).toBe(false);

    mocks.auth = { ...mocks.auth, accessToken: "token-a2" };
    view.rerender(<ClaimCard />);
    expect(shown("claim-submitted")).toBe(true);
    expect(mocks.poolClaim).toHaveBeenLastCalledWith({ accessToken: "token-a2", claimRequestId: "claim-1" });

    mocks.auth = { ...mocks.auth, accessToken: "token-b" };
    mocks.wallet = { address: "0xWalletB" };
    view.rerender(<ClaimCard />);
    expect(shown("claim-submitted")).toBe(false);
    expect(mocks.poolClaim).toHaveBeenLastCalledWith({ accessToken: "token-b", claimRequestId: "" });

    mocks.wallet = { address: "0xWalletA" };
    mocks.chainId = 8453;
    view.rerender(<ClaimCard />);
    expect(shown("claim-submitted")).toBe(false);
  });

  it("says when the status cannot be read, and reads it again", () => {
    const refetch = vi.fn();
    mocks.poolClaim.mockReturnValue({ data: undefined, error: { status: 404 }, isFetching: false, refetch });
    claim();
    expect(shown("claim-submitted")).toBe(true);
    expect(shown("claim-status-stale")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("says that the sign-in had expired, until the next claim", () => {
    const view = claim({ status: 401, message: "Unauthorized" });
    // The session drops a token that the service refused.
    mocks.auth = { ...mocks.auth, accessToken: null };
    view.rerender(<ClaimCard />);
    expect(screen.getByTestId("claim-expired").textContent).toContain("Sign in and claim again.");
    expect(submit().textContent).toBe("Sign in first");

    mocks.auth = { ...mocks.auth, accessToken: "token-a2" };
    view.rerender(<ClaimCard />);
    expect(screen.getByTestId("claim-expired").textContent).toMatch(/refused\. Claim again\.$/);
    answer(null);
    fireEvent.click(submit());
    expect(shown("claim-expired")).toBe(false);
    expect(shown("claim-submitted")).toBe(true);
  });

  it.each([
    [52, "claim-already-running"],
    [64, "claim-fee-changed"],
    [51, "claim-error"],
  ])("explains refusal %i with %s", (code, testId) => {
    claim({ status: 409, code, message: "Refused" });
    expect(["claim-already-running", "claim-fee-changed", "claim-error"].filter(shown)).toEqual([testId]);
  });
});
