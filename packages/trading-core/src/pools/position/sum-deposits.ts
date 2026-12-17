import type { UserTransaction } from "../types";
/** Internal cumulative history. Amounts are already normalized to 18 decimals. */
export function sumPoolDepositHistory(deposits: readonly UserTransaction[], solanaMint?: string) {
  const history = { pending: 0n, transferred: 0n, refund: 0n, refunding: 0n, rejected: 0n, success: 0n };
  let awaitingLpCredit = 0n;
  for (const { amount, status, depositFinalized, tokenAddress } of deposits) {
    switch (status as string) {
      case "waiting":
      case "pending":
        history.pending += amount;
        break;
      case "deposited":
      case "transferred":
        history.transferred += amount;
        break;
      case "refund":
      case "refound":
        history.refund += amount;
        break;
      case "rejected":
        history.rejected += amount;
        break;
      case "refunding":
        history.refunding += amount;
        break;
      case "success":
        history.success += amount;
        // Legacy status buckets can use a folded mint. Newly reported LP credit must match the scoped mint exactly.
        if (depositFinalized === false && (solanaMint === undefined || tokenAddress === solanaMint)) {
          awaitingLpCredit += amount;
        }
        break;
    }
  }
  return { history, awaitingLpCredit };
}
