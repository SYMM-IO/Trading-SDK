import {
  ListingDepositChainId,
  ListingMarketStatus,
  SymmioSupportedChainId,
  type CreatedPool,
  type GetDepositAddressReturnType,
  type ListingMarketConfig,
} from "@symmio/trading-core";
import { act, waitFor } from "@testing-library/react";
import { arbitrum, base } from "viem/chains";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SymmioRequestError } from "../errors/symmio-request-error";
import { createMockSymmioConfig, createTestQueryClient, renderHookWithProviders } from "../test/test-utils";

const { listMarketMutationOptions, depositQueryFn, marketConfigQueryFn, connected } = vi.hoisted(() => ({
  listMarketMutationOptions: vi.fn(),
  depositQueryFn: vi.fn(),
  marketConfigQueryFn: vi.fn(),
  // The wallet's network, which a test can switch mid-flight (Arbitrum by default).
  connected: { chainId: 42161 },
}));

vi.mock("../provider/use-symmio-chain-id", () => ({ useSymmioChainId: () => connected.chainId }));

vi.mock("@symmio/trading-core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@symmio/trading-core")>();
  return {
    ...actual,
    listMarketMutationOptions,
    // The real options and query keys, with only the network reads replaced.
    getDepositAddressQueryOptions: (...args: Parameters<typeof actual.getDepositAddressQueryOptions>) => ({
      ...actual.getDepositAddressQueryOptions(...args),
      queryFn: depositQueryFn,
    }),
    getListingMarketConfigQueryOptions: (...args: Parameters<typeof actual.getListingMarketConfigQueryOptions>) => ({
      ...actual.getListingMarketConfigQueryOptions(...args),
      queryFn: marketConfigQueryFn,
    }),
  };
});

import { useDepositAddress } from "./use-deposit-address";
import { useListMarket, type ListMarketVariables } from "./use-list-market";
import { useListingMarketConfig } from "./use-listing-market-config";

const POOL: CreatedPool = {
  tokenContractAddress: "0xToken",
  userAddress: "0xUser",
  tokenName: "Symmio",
  tokenTicker: "SYMM",
  tokenDecimal: 18,
  buyBackRatio: 5,
  maxLeverage: 20,
  depositChain: ListingDepositChainId.BASE,
  marketStatus: ListingMarketStatus.WAITING_FOR_DEPOSIT,
  walletPublicKey: "0xDepositWallet",
  mainPool: null,
};

const VARIABLES = {
  accessToken: "eyJhbGc.header.sig",
  tokenContractAddress: "0xToken",
  buyBackRatio: 5,
  maxLeverage: 20,
  depositChain: ListingDepositChainId.BASE,
} as const;

const INVALIDATED_KEYS = [
  ["getListingMarkets"],
  ["getUserListingMarkets"],
  ["getListingMarketDetail"],
  ["getListingStatus"],
  ["getWeeklyListingLimit"],
];

const MARKET_CONFIG: ListingMarketConfig = {
  tokenContractAddress: "0xToken",
  depositChain: ListingDepositChainId.BASE,
  userMaxLeverage: 20,
  userBuybackRatio: 5,
  maxLeverage: 20,
  buybackRatio: 5,
};

const DEPOSIT: GetDepositAddressReturnType = {
  tokenContractAddress: "0xToken",
  userAddress: "0xUser",
  depositChain: ListingDepositChainId.BASE,
  depositAddress: "0xDepositWallet",
  tokenDecimal: 18,
  marketStatus: ListingMarketStatus.WAITING_FOR_DEPOSIT,
};

function mockMutationFn(mutationFn: ReturnType<typeof vi.fn>) {
  listMarketMutationOptions.mockReturnValue({ mutationKey: ["listMarket"], mutationFn });
}

describe("useListMarket", () => {
  afterEach(() => {
    listMarketMutationOptions.mockReset();
    depositQueryFn.mockReset();
    marketConfigQueryFn.mockReset();
    connected.chainId = arbitrum.id;
  });

  it("refreshes the deployment the listing was sent to, even when the wallet switches network meanwhile", async () => {
    const { config } = createMockSymmioConfig();
    let finishListing: (pool: CreatedPool) => void = () => {};
    mockMutationFn(
      vi.fn(
        () =>
          new Promise<CreatedPool>((resolve) => {
            finishListing = resolve;
          }),
      ),
    );
    depositQueryFn.mockRejectedValueOnce(new Error("Market delisted")).mockResolvedValue(DEPOSIT);

    // One client for the whole test: without it, each re-render builds a new cache.
    const queryClient = createTestQueryClient();
    const { result, rerender } = renderHookWithProviders(
      () => ({
        list: useListMarket({ config }),
        // The Arbitrum deposit panel stays mounted while the wallet moves.
        deposit: useDepositAddress({
          config,
          chainId: arbitrum.id,
          accessToken: VARIABLES.accessToken,
          tokenContractAddress: VARIABLES.tokenContractAddress,
          depositChain: VARIABLES.depositChain,
        }),
      }),
      { queryClient },
    );
    await waitFor(() => expect(result.current.deposit.isError).toBe(true));

    let listing: Promise<unknown> = Promise.resolve();
    act(() => {
      listing = result.current.list.mutateAsync(VARIABLES);
    });
    await waitFor(() => expect(result.current.list.isPending).toBe(true));
    connected.chainId = base.id;
    rerender();

    await act(async () => {
      finishListing(POOL);
      await listing;
    });

    await waitFor(() => expect(result.current.deposit.data?.depositAddress).toBe("0xDepositWallet"));
    expect(depositQueryFn).toHaveBeenCalledTimes(2);
  });

  it("forwards every variable, defaults chainId to the connected chain, and returns the pool", async () => {
    const { config } = createMockSymmioConfig();
    const mutationFn = vi.fn().mockResolvedValue(POOL);
    mockMutationFn(mutationFn);

    const { result } = renderHookWithProviders(() => useListMarket({ config }));

    const variables: ListMarketVariables = {
      ...VARIABLES,
      isTax: true,
      userWhitelistTax: false,
      additionalChains: [56],
      poolAddress: "0xPool",
      cexList: ["Binance"],
    };
    let res: unknown;
    await act(async () => {
      res = await result.current.mutateAsync(variables);
    });

    expect(res).toEqual(POOL);
    expect(mutationFn).toHaveBeenCalledWith({ ...variables, chainId: arbitrum.id });
  });

  it("forwards an explicit chainId override unchanged", async () => {
    const { config } = createMockSymmioConfig();
    const mutationFn = vi.fn().mockResolvedValue(POOL);
    mockMutationFn(mutationFn);

    const { result } = renderHookWithProviders(() => useListMarket({ config }));

    await act(async () => {
      await result.current.mutateAsync({ ...VARIABLES, chainId: SymmioSupportedChainId.BASE });
    });

    expect(mutationFn).toHaveBeenCalledWith({ ...VARIABLES, chainId: SymmioSupportedChainId.BASE });
  });

  it("refreshes a mounted deposit-address read that was failing, so it shows the new wallet", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockResolvedValue(POOL));
    // Before the (re)listing the service refuses the read (delisted, or no market yet).
    depositQueryFn.mockRejectedValueOnce(new Error("Market delisted")).mockResolvedValue(DEPOSIT);

    const { result } = renderHookWithProviders(() => ({
      list: useListMarket({ config }),
      deposit: useDepositAddress({
        config,
        accessToken: VARIABLES.accessToken,
        tokenContractAddress: VARIABLES.tokenContractAddress,
        depositChain: VARIABLES.depositChain,
      }),
    }));

    await waitFor(() => expect(result.current.deposit.isError).toBe(true));

    await act(async () => {
      await result.current.list.mutateAsync(VARIABLES);
    });

    await waitFor(() => expect(result.current.deposit.data?.depositAddress).toBe("0xDepositWallet"));
    expect(depositQueryFn).toHaveBeenCalledTimes(2);
  });

  it("leaves another market's mounted deposit-address read alone", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockResolvedValue(POOL));
    // A deposit-address request for a rejected market makes the service retry it,
    // so listing one market must not refetch another market's read.
    depositQueryFn.mockRejectedValue(new Error("Market rejected"));

    const { result } = renderHookWithProviders(() => ({
      list: useListMarket({ config }),
      otherDeposit: useDepositAddress({
        config,
        accessToken: VARIABLES.accessToken,
        tokenContractAddress: "0xOtherToken",
        depositChain: VARIABLES.depositChain,
      }),
    }));

    await waitFor(() => expect(result.current.otherDeposit.isError).toBe(true));

    await act(async () => {
      await result.current.list.mutateAsync(VARIABLES);
    });

    expect(result.current.otherDeposit.isFetching).toBe(false);
    expect(depositQueryFn).toHaveBeenCalledTimes(1);
  });

  it("refreshes a mounted config read for the listed market, so it shows the new config", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockResolvedValue(POOL));
    // Before the listing there is no wallet for the market, so the config read fails.
    marketConfigQueryFn.mockRejectedValueOnce(new Error("Market not found")).mockResolvedValue(MARKET_CONFIG);

    const { result } = renderHookWithProviders(() => ({
      list: useListMarket({ config }),
      marketConfig: useListingMarketConfig({
        config,
        accessToken: VARIABLES.accessToken,
        tokenContractAddress: VARIABLES.tokenContractAddress,
        depositChain: VARIABLES.depositChain,
      }),
    }));

    await waitFor(() => expect(result.current.marketConfig.isError).toBe(true));

    await act(async () => {
      await result.current.list.mutateAsync(VARIABLES);
    });

    await waitFor(() => expect(result.current.marketConfig.data?.maxLeverage).toBe(20));
    expect(marketConfigQueryFn).toHaveBeenCalledTimes(2);
  });

  it("invalidates the catalog, Your Pools, market detail, listing status and weekly limit by tag on success", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockResolvedValue(POOL));
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHookWithProviders(() => useListMarket({ config }), { queryClient });

    await act(async () => {
      await result.current.mutateAsync(VARIABLES);
    });

    const keys = invalidate.mock.calls.map(([filters]) => filters?.queryKey).filter((key) => key !== undefined);
    expect(keys).toEqual(INVALIDATED_KEYS);
    // Plus the listed market's own deposit-address and config reads, matched by a
    // predicate (see the tests above).
    expect(invalidate.mock.calls.filter(([filters]) => filters?.predicate !== undefined)).toHaveLength(2);
  });

  it("refreshes the listed market's deposit-address read when the EVM address differs only in letter case", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockResolvedValue(POOL));
    depositQueryFn.mockRejectedValueOnce(new Error("Market delisted")).mockResolvedValue(DEPOSIT);

    const { result } = renderHookWithProviders(() => ({
      list: useListMarket({ config }),
      // The read uses the catalog's spelling; the listing uses the typed one.
      deposit: useDepositAddress({
        config,
        accessToken: VARIABLES.accessToken,
        tokenContractAddress: VARIABLES.tokenContractAddress.toUpperCase().replace("0X", "0x"),
        depositChain: VARIABLES.depositChain,
      }),
    }));

    await waitFor(() => expect(result.current.deposit.isError).toBe(true));

    await act(async () => {
      await result.current.list.mutateAsync(VARIABLES);
    });

    await waitFor(() => expect(result.current.deposit.data?.depositAddress).toBe("0xDepositWallet"));
  });

  it("treats a Solana address that differs in letter case as another market", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockResolvedValue(POOL));
    depositQueryFn.mockRejectedValue(new Error("Market not found"));
    const solana: ListMarketVariables = {
      ...VARIABLES,
      depositChain: ListingDepositChainId.SOLANA,
      tokenContractAddress: "So1anaMint",
    };

    const { result } = renderHookWithProviders(() => ({
      list: useListMarket({ config }),
      otherDeposit: useDepositAddress({
        config,
        accessToken: solana.accessToken,
        tokenContractAddress: "so1anamint",
        depositChain: solana.depositChain,
      }),
    }));

    await waitFor(() => expect(result.current.otherDeposit.isError).toBe(true));

    await act(async () => {
      await result.current.list.mutateAsync(solana);
    });

    expect(result.current.otherDeposit.isFetching).toBe(false);
    expect(depositQueryFn).toHaveBeenCalledTimes(1);
  });

  it("normalizes a rejected mutationFn to a SymmioRequestError and invalidates nothing", async () => {
    const { config } = createMockSymmioConfig();
    mockMutationFn(vi.fn().mockRejectedValue(new Error("list market failed")));
    const queryClient = createTestQueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");

    const { result } = renderHookWithProviders(() => useListMarket({ config }), { queryClient });

    let error: unknown;
    await act(async () => {
      try {
        await result.current.mutateAsync(VARIABLES);
      } catch (e) {
        error = e;
      }
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect((error as SymmioRequestError).kind).toBe("unknown");
    expect(invalidate).not.toHaveBeenCalled();
  });
});
