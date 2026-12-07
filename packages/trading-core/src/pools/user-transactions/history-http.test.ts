import { createServer } from "node:http";
import type { PublicClient } from "viem";
import { expect, it } from "vitest";
import { createConfig } from "../../core/config";
import { TEST_AFFILIATE_ADDRESS } from "../../shared/test/mock-config";
import { getPoolTransactions } from "../transactions/get-pool-transactions";
import { ListingDepositChainId, PoolTransactionType } from "../types";
import { getUserTransactionsQueryOptions } from "./query";

it("preserves Listing finalization and scopes authenticated history by the market chain", async () => {
  const requests: { url: URL; authorization?: string }[] = [];
  const flags = [true, false, null, undefined, "false", 1, {}, []];
  function expectFinalization(rows: { depositFinalized?: boolean | null }[]) {
    expect(rows).toHaveLength(flags.length);
    expect(rows.slice(0, 3).map((row) => row.depositFinalized)).toEqual([true, false, null]);
    for (const row of rows.slice(3)) expect(row).not.toHaveProperty("depositFinalized");
  }
  const server = createServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    requests.push({ url, authorization: req.headers.authorization });
    const privateHistory = url.pathname.includes("/user-transactions/");
    const rows = flags.map((flag, index) => {
      const type = flag === null ? "withdraw" : "deposit";
      return {
        transaction_id: String(index),
        amount: "1",
        chain_id: 0,
        token_address: "mint",
        ...(privateHistory
          ? {
              transaction_type: type,
              transaction_status: "success",
              token_decimal: 9,
              token_name: "Token",
              token_ticker: "T",
            }
          : { type, status: "success", time: 1, wallet_address: "wallet" }),
        deposit_finalized: flag,
      };
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(privateHistory ? { count: rows.length, items: rows } : { count: rows.length, data: rows }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing test server port");
    const config = createConfig({
      getClient: () => ({}) as PublicClient,
      symmioConfig: {
        42161: {
          addresses: { affiliatesAddress: TEST_AFFILIATE_ADDRESS },
          listing: { url: `http://127.0.0.1:${address.port}` },
        },
      },
    });
    const filters = { accessToken: "test-token", tokenAddress: "mint", transactionType: PoolTransactionType.DEPOSIT };
    const unfiltered = getUserTransactionsQueryOptions(config, filters);
    const baseKey = getUserTransactionsQueryOptions(config, {
      ...filters,
      marketChainId: ListingDepositChainId.BASE,
    }).queryKey;
    const solanaKey = getUserTransactionsQueryOptions(config, {
      ...filters,
      marketChainId: ListingDepositChainId.SOLANA,
    }).queryKey;
    expect(baseKey).not.toEqual(solanaKey);
    for (const marketChainId of [ListingDepositChainId.SOLANA, ListingDepositChainId.BASE] as const) {
      const options = getUserTransactionsQueryOptions(config, { ...filters, marketChainId });
      expect(options.queryKey).not.toEqual(unfiltered.queryKey);
      const page = await options.queryFn();
      const request = requests.at(-1)!;
      expect(request.url.pathname).toBe("/v2/market/user-transactions/0/150");
      expect(Object.fromEntries(request.url.searchParams)).toEqual({
        chain_id: String(marketChainId),
        token_address: "mint",
        transaction_type: "deposit",
      });
      expect(request.authorization).toBe("Bearer test-token");
      expectFinalization(page.items);
    }
    await unfiltered.queryFn();
    expect(requests.at(-1)!.url.searchParams.has("chain_id")).toBe(false);
    const page = await getPoolTransactions(config);
    expect(requests.at(-1)!.url.pathname).toBe("/v2/market/transaction-history/0/50");
    expect(requests.at(-1)!.authorization).toBeUndefined();
    expectFinalization(page.items);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
