import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ListingAuthProvider } from "./listing-auth-context";

const wallet = vi.hoisted(() => ({ address: "0xA" }));

vi.mock("@symmio/trading-react", () => ({
  SymmioRequestError: class extends Error {},
  useAuthenticateListing: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useWalletAccount: () => ({ address: wallet.address, isConnected: true, isOnExpectedChain: true }),
}));
vi.mock("wagmi", () => ({ useChainId: () => 42161 }));

afterEach(cleanup);

it("drops one wallet's claims when another wallet connects", () => {
  const queryClient = new QueryClient();
  const claimReads = ["getClaimSummary", "getClaimAllOperation", "getPoolClaim", "getClaimHistory"];
  const tree = () => (
    <QueryClientProvider client={queryClient}>
      <ListingAuthProvider>{null}</ListingAuthProvider>
    </QueryClientProvider>
  );
  const view = render(tree());
  for (const key of [...claimReads, "getListingConfig"]) queryClient.setQueryData([key, {}], "wallet A");

  wallet.address = "0xB";
  view.rerender(tree());

  expect(claimReads.map((key) => queryClient.getQueryData([key, {}]))).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  expect(queryClient.getQueryData(["getListingConfig", {}])).toBe("wallet A");
});
