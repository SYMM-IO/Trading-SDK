import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { PoolTransactionsTable } from "./detail-tables/pool-transactions-table";
import { UserTransactionsCard } from "./user-transactions-card";

const history = vi.hoisted(() => vi.fn());
vi.mock("@symmio/trading-react", () => ({ usePoolTransactions: history, useUserTransactions: history }));
vi.mock("./listing-auth-context", () => ({ useListingAuth: () => ({ accessToken: "test" }) }));
vi.mock("../solvers/solver-target", () => ({ useSolverKindActive: () => true }));
vi.mock("../inspector/method-card", () => ({
  MethodCard: ({ children }: { children: ReactNode }) => <section>{children}</section>,
}));

it.each(["public", "authenticated"])("renders deposit credit and legacy statuses in %s history", (scope) => {
  const cases = [
    [{ depositFinalized: false }, "LP credit pending", "warning"],
    [{ depositFinalized: true }, "success", "positive"],
    [{}, "success", "positive"],
    [{ depositFinalized: null }, "success", "positive"],
    [{ type: "withdraw", depositFinalized: false }, "success", "positive"],
    [{ status: "pending", depositFinalized: false }, "pending", "warning"],
    [{ status: "rejected", depositFinalized: false }, "rejected", "destructive"],
    [{ status: "refunding", depositFinalized: false }, "refunding", "warning"],
    [{ status: "refund", depositFinalized: false }, "refund", "outline"],
    [{ status: "canceled", depositFinalized: false }, "canceled", "outline"],
  ] as const;
  const items = cases.map(([overrides], index) => ({
    transactionId: String(index),
    type: "deposit",
    status: "success",
    tokenAddress: "token",
    walletAddress: "wallet",
    amount: 1n,
    tokenAmount: 1n,
    usdcAmount: 1n,
    ...overrides,
  }));
  history.mockReturnValue({ data: { items, count: items.length } });

  const page = document.createElement("div");
  page.innerHTML = renderToStaticMarkup(
    scope === "public" ? <PoolTransactionsTable tokenAddress="token" /> : <UserTransactionsCard />,
  );
  const statusColumn = Array.from(page.querySelectorAll("thead th")).findIndex((cell) => cell.textContent === "Status");
  const badges = Array.from(page.querySelectorAll("tbody tr")).map((row) => {
    const badge = row.children[statusColumn]?.querySelector('[data-slot="badge"]');
    return [badge?.textContent, badge?.getAttribute("data-variant")];
  });
  expect(badges).toEqual(cases.map(([, label, tone]) => [label, tone]));
});
