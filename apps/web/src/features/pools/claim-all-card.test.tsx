import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ClaimAllCard } from "./claim-all-card";

const ACCOUNT = "0x00000000000000000000000000000000000000aa";
const UNIT = 10n ** 18n;

const mocks = vi.hoisted(() => ({
  auth: { accessToken: "token-a" as string | null },
  summary: vi.fn(),
  claimAll: vi.fn(),
  operation: vi.fn(),
  poolClaim: vi.fn(),
}));

vi.mock("@symmio/trading-react", () => ({
  useClaimSummary: mocks.summary,
  useClaimAllProfits: mocks.claimAll,
  useClaimAllOperation: mocks.operation,
  usePoolClaim: mocks.poolClaim,
  isPoolClaimSettled: ({ status }: { status: string }) => status === "completed" || status === "failed",
  isClaimFeeChangedError: (error: { code?: number } | null) => error?.code === 64,
}));
vi.mock("../solvers/solver-target", () => ({ useSolverKindActive: () => true }));
vi.mock("./listing-auth-context", () => ({ useListingAuth: () => mocks.auth }));
vi.mock("./sign-in-note", () => ({ SignInNote: () => <p data-testid="sign-in" /> }));
vi.mock("../inspector/method-card", () => ({
  MethodCard: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));
vi.mock("../inspector/subaccount-field", () => ({
  SubAccountField: ({ value, onValueChange }: { value: string; onValueChange: (value: string) => void }) => (
    <input data-testid="account" value={value} onChange={(event) => onValueChange(event.target.value)} />
  ),
}));

const SUMMARY = {
  latestOperationId: null as string | null,
  claimFeeUsdc: 0n,
  totalEligibleReward: 5n * UNIT,
  totalFee: 0n,
  totalNetAmount: 5n * UNIT,
  items: [] as object[],
};

function summary(data: Partial<typeof SUMMARY> | undefined, rest: object = {}) {
  mocks.summary.mockReturnValue({
    data: data && { ...SUMMARY, ...data },
    error: null,
    isError: false,
    isFetching: false,
    refetch,
    ...rest,
  });
}

/** Each answer is a second newer than the one before, unless `readAt` says otherwise. */
let clock = 0;
function operation(status: string, rest: object = {}, readAt = (clock += 1_000), error: object | null = null) {
  mocks.operation.mockReturnValue({
    dataUpdatedAt: readAt,
    data: {
      operationId: "operation-1",
      status,
      transactionHash: null,
      accountAddress: ACCOUNT,
      totalNetAmount: 5n * UNIT,
      processing: 0,
      succeeded: 0,
      failed: 0,
      skipped: 0,
      count: 0,
      time: 1_800_000_000,
      items: [],
      ...rest,
    },
    error,
    isPlaceholderData: false,
  });
}

const ACCEPTED = {
  operationId: "operation-2",
  status: "processing",
  transactionHash: null,
  accountAddress: ACCOUNT,
  totalNetAmount: 5n * UNIT,
  processing: 3,
  succeeded: 0,
  failed: 0,
  skipped: 0,
  count: 3,
  time: 1_800_000_000,
  items: [],
};

const refetch = vi.fn();
let mutate: ReturnType<typeof vi.fn>;
function mutation(rest: object = {}) {
  mocks.claimAll.mockReturnValue({ mutate, data: undefined, error: null, isPending: false, ...rest });
}

const submit = () => screen.getByTestId("claim-all-submit") as HTMLButtonElement;
const shown = (testId: string) => screen.queryByTestId(testId) !== null;
const pickAccount = (value = ACCOUNT) => fireEvent.change(screen.getByTestId("account"), { target: { value } });
const sent = (call: number) => mutate.mock.calls[call]![0];

beforeEach(() => {
  mocks.auth = { accessToken: "token-a" };
  mutate = vi.fn();
  mutation();
  summary({});
  operation("processing", { processing: 2, count: 2 });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ClaimAllCard request", () => {
  it("sends one request with the fee on screen, once an account is picked", () => {
    summary({ claimFeeUsdc: UNIT / 10n, totalFee: UNIT / 10n, totalNetAmount: 5n * UNIT - UNIT / 10n });
    render(<ClaimAllCard />);
    expect(submit().disabled).toBe(true);
    expect(screen.getByTestId("claim-all-fee").textContent).toContain("0.1");
    expect(screen.getByTestId("claim-all-net").textContent).toContain("4.9");

    pickAccount();
    fireEvent.click(submit());
    expect(mutate).toHaveBeenCalledOnce();
    expect(sent(0)).toMatchObject({ accessToken: "token-a", accountAddress: ACCOUNT, expectedFee: UNIT / 10n });
  });

  it("hides the fee lines when claiming is free", () => {
    render(<ClaimAllCard />);
    expect(shown("claim-all-fee")).toBe(false);
    expect(shown("claim-all-net")).toBe(false);
  });

  it("repeats the same key after a lost response, and only then", () => {
    render(<ClaimAllCard />);
    pickAccount();

    mutate.mockImplementation((_variables, options) =>
      options.onSettled(undefined, { kind: "api", message: "timeout" }),
    );
    fireEvent.click(submit());
    mutate.mockImplementation((_variables, options) => options.onSettled(undefined, { status: 503 }));
    fireEvent.click(submit());
    mutate.mockImplementation((_variables, options) => options.onSettled({ operationId: "operation-1" }, null));
    fireEvent.click(submit());
    fireEvent.click(submit());

    expect(sent(1).idempotencyKey).toBe(sent(0).idempotencyKey);
    expect(sent(2).idempotencyKey).toBe(sent(0).idempotencyKey);
    // Accepted: the next claim is a new one.
    expect(sent(3).idempotencyKey).not.toBe(sent(0).idempotencyKey);
  });

  it("starts a new claim once the lost request turns out to have gone through", () => {
    summary({ latestOperationId: "operation-1" });
    const view = render(<ClaimAllCard />);
    pickAccount();
    mutate.mockImplementation((_variables, options) => options.onSettled(undefined, { status: 0 }));
    fireEvent.click(submit());

    // The refreshed summary names the lost request's operation. Its key would only replay it.
    summary({ latestOperationId: "operation-2" });
    view.rerender(<ClaimAllCard />);
    fireEvent.click(submit());
    expect(sent(1).idempotencyKey).not.toBe(sent(0).idempotencyKey);
  });

  it("keeps the key of a lost request when the sign-in expires on its retry", () => {
    const view = render(<ClaimAllCard />);
    pickAccount();
    mutate.mockImplementation((_variables, options) => options.onSettled(undefined, { status: 0 }));
    fireEvent.click(submit());

    // The session clears the token on a 401, and signing in again brings a new one.
    for (const accessToken of [null, "token-new"]) {
      mocks.auth = { accessToken };
      view.rerender(<ClaimAllCard />);
    }
    pickAccount();
    fireEvent.click(submit());
    expect(sent(1)).toMatchObject({ accessToken: "token-new", idempotencyKey: sent(0).idempotencyKey });
  });

  it("drops the error of a lost request once its operation is there", () => {
    mutation({ error: { status: 0, kind: "api", message: "Network Error" } });
    const view = render(<ClaimAllCard />);
    expect(shown("claim-all-error")).toBe(true);
    summary({ latestOperationId: "operation-1" });
    view.rerender(<ClaimAllCard />);
    expect(shown("claim-all-error")).toBe(false);
    expect(shown("claim-all-processing")).toBe(true);
  });

  it("uses a new key when the account or the fee changes", () => {
    const view = render(<ClaimAllCard />);
    pickAccount();
    fireEvent.click(submit());
    pickAccount("0x00000000000000000000000000000000000000bb");
    fireEvent.click(submit());
    summary({ claimFeeUsdc: UNIT });
    view.rerender(<ClaimAllCard />);
    fireEvent.click(submit());

    expect(new Set([sent(0), sent(1), sent(2)].map((variables) => variables.idempotencyKey)).size).toBe(3);
  });

  it("asks for a new confirmation when the fee changed, without sending again", () => {
    mutation({ error: { code: 64, kind: "api", message: "Fee changed" } });
    render(<ClaimAllCard />);
    expect(shown("claim-all-fee-changed")).toBe(true);
    expect(shown("claim-all-error")).toBe(false);
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByTestId("claim-all-fee-changed").textContent).toContain("Check the new amounts above");
  });

  it("does not point at the new amounts before they are there", () => {
    mutation({ error: { code: 64, kind: "api", message: "Fee changed" } });
    summary({}, { isFetching: true });
    render(<ClaimAllCard />);
    expect(screen.getByTestId("claim-all-fee-changed").textContent).not.toContain("above");
  });

  it("says why claiming is paused when the amounts could not be refreshed, and reads them again", () => {
    summary({}, { isError: true, error: { status: 500 } });
    render(<ClaimAllCard />);
    expect(screen.getByTestId("claim-all-summary-stale").textContent).toContain("could not be refreshed");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  it("reports a summary that never loaded", () => {
    summary(undefined, { isError: true, error: { status: 500, kind: "api", message: "down" } });
    render(<ClaimAllCard />);
    expect(screen.getByTestId("claim-all-summary-error").textContent).toContain("down");
    expect(shown("claim-all-submit")).toBe(false);
  });

  it.each([
    ["nothing is eligible", () => summary({ totalEligibleReward: 0n })],
    ["the summary is being read again", () => summary({}, { isFetching: true })],
    ["the summary could not be refreshed", () => summary({}, { isError: true, error: { status: 500 } })],
    ["a request is being sent", () => mutation({ isPending: true })],
  ])("does not send while %s", (_name, arrange) => {
    arrange();
    render(<ClaimAllCard />);
    pickAccount();
    expect(submit().disabled).toBe(true);
  });

  it.each([404, 422])("reads a %i as unavailable, not as nothing to claim", (status) => {
    summary(undefined, { isError: true, error: { status, kind: "api", message: "Not Found" } });
    render(<ClaimAllCard />);
    expect(shown("claim-all-unavailable")).toBe(true);
    expect(shown("claim-all-submit")).toBe(false);
  });

  it("keeps saying so while the summary is read again, until there is one", () => {
    summary(undefined, { isError: true, error: { status: 422, kind: "api", message: "Unprocessable" } });
    const view = render(<ClaimAllCard />);
    summary(undefined, { isFetching: true });
    view.rerender(<ClaimAllCard />);
    expect(shown("claim-all-unavailable")).toBe(true);
    expect(shown("claim-all-loading")).toBe(false);

    summary({});
    view.rerender(<ClaimAllCard />);
    expect(shown("claim-all-unavailable")).toBe(false);
    expect(shown("claim-all-submit")).toBe(true);
  });
});

describe("ClaimAllCard result", () => {
  it("restores the latest operation after a reload and does not call it paid", () => {
    summary({ latestOperationId: "operation-1" });
    render(<ClaimAllCard />);
    expect(mocks.operation).toHaveBeenLastCalledWith(expect.objectContaining({ operationId: "operation-1" }));
    expect(screen.getByTestId("claim-all-processing").textContent).toContain("2 of 2 pools");
    expect(shown("claim-all-completed")).toBe(false);
    expect(mutate).not.toHaveBeenCalled();
  });

  const followed = () => [...new Set(mocks.operation.mock.calls.map(([parameters]) => parameters.operationId))];

  it("follows the operation just started", () => {
    mutation({ data: ACCEPTED });
    render(<ClaimAllCard />);
    expect(followed()).toEqual(["operation-2"]);
  });

  it("does not let a later request hide a claim that is still running", () => {
    const item = { walletId: "1", claimStatus: "delayed", operationId: "operation-1" };
    summary({
      latestOperationId: "operation-3",
      items: [
        item,
        { ...item, walletId: "2" },
        { ...item, walletId: "3", claimStatus: "completed", operationId: "operation-0" },
        { ...item, walletId: "4", claimStatus: "processing", operationId: null },
      ],
    });
    const view = render(<ClaimAllCard />);
    expect(followed()).toEqual(["operation-3", "operation-1"]);

    // It ends: the summary no longer calls it running, and its result is still to be seen.
    summary({ latestOperationId: "operation-3", items: [{ ...item, claimStatus: "failed" }] });
    mocks.operation.mockClear();
    view.rerender(<ClaimAllCard />);
    expect(followed()).toEqual(["operation-3", "operation-1"]);
  });

  it("follows the running claims of one pool too, also when the summary reports the end first", () => {
    const item = { walletId: "1", claimRequestId: "claim-1", claimStatus: "processing", operationId: null };
    const followedClaims = () => [
      ...new Set(mocks.poolClaim.mock.calls.map(([parameters]) => parameters.claimRequestId)),
    ];
    summary({
      items: [
        item,
        { ...item, walletId: "2", claimRequestId: "claim-2", claimStatus: "delayed" },
        { ...item, walletId: "3", claimRequestId: "claim-3", claimStatus: "completed" },
        { ...item, walletId: "4", claimRequestId: "claim-4", operationId: "operation-1" },
        { ...item, walletId: "5", claimRequestId: null, claimStatus: null },
      ],
    });
    const view = render(<ClaimAllCard />);
    expect(followedClaims()).toEqual(["claim-1", "claim-2"]);

    summary({ items: [{ ...item, claimStatus: "completed" }] });
    mocks.poolClaim.mockClear();
    view.rerender(<ClaimAllCard />);
    expect(followedClaims()).toEqual(["claim-1", "claim-2"]);
  });

  it("says submitted when the claim was accepted but its status cannot be read yet", () => {
    mutation({ data: ACCEPTED });
    const checkAgain = vi.fn();
    mocks.operation.mockReturnValue({
      data: undefined,
      dataUpdatedAt: 0,
      error: { status: 404, kind: "api", message: "Claim not found" },
      refetch: checkAgain,
    });
    render(<ClaimAllCard />);
    // Polling stops after a first 404, so the user can ask again.
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(checkAgain).toHaveBeenCalledOnce();
    expect(screen.getByTestId("claim-all-processing").textContent).toContain("Claim submitted. 3 of 3 pools");
    expect(shown("claim-all-status-stale")).toBe(true);
    expect(shown("claim-all-status-error")).toBe(false);
  });

  it("reports the status of an earlier claim that cannot be read", () => {
    summary({ latestOperationId: "operation-1" });
    const error = { status: 503, kind: "api", message: "down" };
    mocks.operation.mockReturnValue({ data: undefined, dataUpdatedAt: 0, error });
    render(<ClaimAllCard />);
    expect(screen.getByTestId("claim-all-status-error").textContent).toContain("down");
  });

  it("asks the service for the next page of pools", () => {
    summary({ latestOperationId: "operation-1" });
    const pool = { tokenContractAddress: "0xPool", tokenTicker: "DEMO", depositChain: 8453, errorMessage: null };
    operation("completed", {
      count: 25,
      items: [{ ...pool, walletId: "1", status: "completed", reason: null, amount: UNIT }],
    });
    render(<ClaimAllCard />);
    expect(mocks.operation).toHaveBeenLastCalledWith(expect.objectContaining({ start: 0, size: 10 }));
    fireEvent.click(screen.getByRole("button", { name: /next page/i }));
    expect(mocks.operation).toHaveBeenLastCalledWith(expect.objectContaining({ start: 10, size: 10 }));
  });

  it("keeps the result and the pager when another page of pools cannot be read", () => {
    summary({ latestOperationId: "operation-1" });
    mutation({ data: { ...ACCEPTED, operationId: "operation-1" } });
    operation("completed", { succeeded: 25, count: 25 });
    const view = render(<ClaimAllCard />);
    fireEvent.click(screen.getByRole("button", { name: /next page/i }));

    const error = { kind: "api", message: "down" };
    mocks.operation.mockReturnValue({ data: undefined, dataUpdatedAt: 0, error, isPlaceholderData: false });
    view.rerender(<ClaimAllCard />);
    expect(shown("claim-all-status-stale")).toBe(true);
    expect(shown("claim-all-completed")).toBe(true);
    expect(shown("claim-all-processing")).toBe(false);
    expect(shown("claim-all-table")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: /previous page/i }));
    expect(mocks.operation).toHaveBeenLastCalledWith(expect.objectContaining({ start: 0 }));
  });

  it.each([
    { name: "while it is read again", error: null },
    { name: "when it cannot be read again", error: { kind: "api", message: "down" } },
  ])("keeps the paid result on a page that was opened before, $name", ({ error }) => {
    summary({ latestOperationId: "operation-1" });
    operation("processing", { processing: 25, count: 25 });
    const openedAt = clock;
    const view = render(<ClaimAllCard />);
    operation("completed", { succeeded: 25, count: 25 });
    view.rerender(<ClaimAllCard />);

    operation("processing", { processing: 25, count: 25 }, openedAt, error);
    view.rerender(<ClaimAllCard />);
    expect(shown("claim-all-completed")).toBe(true);
    expect(shown("claim-all-processing")).toBe(false);
    expect(shown("claim-all-status-stale")).toBe(error !== null);
  });

  it("does not say claimed when nothing was", () => {
    summary({ latestOperationId: "operation-1" });
    operation("failed");
    render(<ClaimAllCard />);
    expect(shown("claim-all-failed")).toBe(true);
    expect(screen.getByTestId("claim-all-result").textContent).not.toMatch(/\bclaimed\b/i);
  });

  it.each([
    ["completed", "claim-all-completed"],
    ["partial", "claim-all-partial"],
    ["failed", "claim-all-failed"],
    ["skipped", "claim-all-skipped"],
    ["something-new", "claim-all-processing"],
  ])("shows %s as %s only", (status, testId) => {
    summary({ latestOperationId: "operation-1" });
    operation(status);
    render(<ClaimAllCard />);
    const outcomes = ["completed", "partial", "failed", "skipped", "processing"].map((name) => `claim-all-${name}`);
    expect(outcomes.filter(shown)).toEqual([testId]);
  });

  it.each([
    ["completed", "Claimed 5 USDC from 1 pool."],
    ["partial", "Claimed 5 USDC from 1 pool. The payout for 1 pool failed, and those rewards were released."],
    ["processing", "Claim submitted. 1 of 1 pool is waiting for the payout."],
  ])("counts a single pool as one when %s", (status, text) => {
    summary({ latestOperationId: "operation-1" });
    operation(status, { succeeded: 1, failed: 1, processing: 1, count: 1 });
    render(<ClaimAllCard />);
    expect(screen.getByTestId("claim-all-result").textContent).toContain(text);
  });

  it("gives the status and the reason of each pool", () => {
    summary({ latestOperationId: "operation-1" });
    const pool = { tokenContractAddress: "0xPool", tokenTicker: "DEMO", depositChain: 8453, errorMessage: null };
    operation("partial", {
      count: 3,
      items: [
        { ...pool, walletId: "1", status: "completed", reason: null, amount: UNIT },
        { ...pool, walletId: "2", status: "skipped", reason: "claim_below_minimum", amount: 0n },
        { ...pool, walletId: "3", status: "failed", reason: "reservation_failed", amount: UNIT },
      ],
    });
    render(<ClaimAllCard />);
    const table = screen.getByTestId("claim-all-table").textContent;
    for (const text of ["Paid", "Skipped", "Below the claim minimum", "Failed", "Rewards could not be reserved"]) {
      expect(table).toContain(text);
    }
  });

  it("keeps a running claim on screen when the summary cannot be refreshed", () => {
    summary({ latestOperationId: "operation-1" }, { isError: true, error: { status: 500 } });
    render(<ClaimAllCard />);
    expect(shown("claim-all-processing")).toBe(true);
  });

  it("starts over for another session", () => {
    const view = render(<ClaimAllCard />);
    pickAccount();
    mocks.auth = { accessToken: "token-b" };
    view.rerender(<ClaimAllCard />);
    expect((screen.getByTestId("account") as HTMLInputElement).value).toBe("");
  });
});
