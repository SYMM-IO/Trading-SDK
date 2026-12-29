import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, cleanup, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ListingAuthProvider, useListingAuth } from "./listing-auth-context";
import { listingTokenStorageKey, writeListingToken } from "./listing-token-storage";

const WALLET_A = "0x00000000000000000000000000000000000000aa";
const WALLET_B = "0x00000000000000000000000000000000000000bb";

const wallet = vi.hoisted(() => ({ address: "" }));

vi.mock("@symmio/trading-react", () => ({
  SymmioRequestError: class extends Error {},
  useAuthenticateListing: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useWalletAccount: () => ({ address: wallet.address, isConnected: true, isOnExpectedChain: true }),
}));
vi.mock("wagmi", () => ({ useChainId: () => 42161 }));

const answers = vi.fn();

/** A signed-in read, keyed on the session like the claim cards: the query key does not name the user. */
function ClaimableReader({ accessToken }: { accessToken: string }) {
  const { data } = useQuery({ queryKey: ["getClaimSummary", {}], queryFn: () => answers(accessToken), retry: false });
  return <p data-testid="claimable">{data === undefined ? "loading" : String(data)}</p>;
}

function Card() {
  const { accessToken } = useListingAuth();
  return accessToken ? <ClaimableReader key={accessToken} accessToken={accessToken} /> : <p>signed out</p>;
}

let queryClient: QueryClient;
const tree = (children: React.ReactNode) => (
  <QueryClientProvider client={queryClient}>
    <ListingAuthProvider>{children}</ListingAuthProvider>
  </QueryClientProvider>
);

beforeEach(() => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  queryClient = new QueryClient();
  wallet.address = WALLET_A;
  for (const [address, accessToken] of [
    [WALLET_A, "token-a"],
    [WALLET_B, "token-b"],
  ] as const) {
    writeListingToken(listingTokenStorageKey(42161, address), { accessToken, tokenType: "bearer" } as never);
  }
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  answers.mockReset();
});

it("drops one wallet's claims when another wallet connects", () => {
  const claimReads = ["getClaimSummary", "getClaimAllOperation", "getPoolClaim", "getClaimHistory"];
  const view = render(tree(null));
  for (const key of [...claimReads, "getListingConfig"]) queryClient.setQueryData([key, {}], "wallet A");

  wallet.address = WALLET_B;
  view.rerender(tree(null));

  for (const key of claimReads) expect(queryClient.getQueryData([key, {}])).toBeUndefined();
  expect(queryClient.getQueryData(["getListingConfig", {}])).toBe("wallet A");
});

it("shows the second wallet's rewards on a card that is on screen during the switch", async () => {
  let answerB: (value: string) => void = () => {};
  answers.mockImplementation((token: string) =>
    token === "token-a" ? Promise.resolve("5 USDC of A") : new Promise((resolve) => (answerB = resolve)),
  );
  const view = render(tree(<Card />));
  await screen.findByText("5 USDC of A");

  answers.mockClear();
  wallet.address = WALLET_B;
  view.rerender(tree(<Card />));
  // While B's answer is on its way, A's rewards must be gone already.
  await vi.waitFor(() => expect(screen.getByTestId("claimable").textContent).toBe("loading"));

  await act(async () => answerB("7 USDC of B"));
  await screen.findByText("7 USDC of B");
  expect(new Set(answers.mock.calls.map(([token]) => token))).toEqual(new Set(["token-b"]));
});

it("never renders a card with the second wallet's token and the first wallet's rows", async () => {
  /** Keeps the first rows it renders, as the Claim All card keeps the ids of running claims. */
  function FirstRows({ accessToken }: { accessToken: string }) {
    const { data } = useQuery({ queryKey: ["getClaimSummary", {}], queryFn: () => answers(accessToken), retry: false });
    const [first] = useState(data);
    return <p data-testid="first">{first === undefined ? "nothing cached" : String(first)}</p>;
  }
  function KeepingCard() {
    const { accessToken } = useListingAuth();
    return accessToken ? <FirstRows key={accessToken} accessToken={accessToken} /> : <p>signed out</p>;
  }
  answers.mockImplementation((token: string) => Promise.resolve(`rows of ${token}`));
  const view = render(tree(<KeepingCard />));
  await vi.waitFor(() => expect(queryClient.getQueryData(["getClaimSummary", {}])).toBe("rows of token-a"));

  wallet.address = WALLET_B;
  view.rerender(tree(<KeepingCard />));
  expect(screen.getByTestId("first").textContent).toBe("nothing cached");

  // The same when the switch happens while the pools page is closed.
  await vi.waitFor(() => expect(queryClient.getQueryData(["getClaimSummary", {}])).toBe("rows of token-b"));
  view.unmount();
  wallet.address = WALLET_A;
  render(tree(<KeepingCard />));
  expect(screen.getByTestId("first").textContent).toBe("nothing cached");
});
