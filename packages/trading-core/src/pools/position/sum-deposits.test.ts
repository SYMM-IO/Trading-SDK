import { describe, expect, it } from "vitest";
import { PoolTransactionStatus, PoolTransactionType, type UserTransaction } from "../types";
import { sumPoolDepositHistory } from "./sum-deposits";

function deposit(amount: bigint, status: PoolTransactionStatus): UserTransaction {
  return {
    transactionId: `${status}-${amount}`,
    type: PoolTransactionType.DEPOSIT,
    tokenAddress: "0xToken",
    chainId: 8453,
    amount,
    status,
    tokenDecimals: 18,
  } as UserTransaction;
}

describe("sumPoolDepositHistory", () => {
  it("starts every bucket at zero, including refunding", () => {
    expect(sumPoolDepositHistory([]).history).toEqual({
      pending: 0n,
      transferred: 0n,
      success: 0n,
      rejected: 0n,
      refunding: 0n,
      refund: 0n,
    });
  });

  it("sums refunding rows into their own bucket, apart from rejected and refund", () => {
    const { history } = sumPoolDepositHistory([
      deposit(5n, PoolTransactionStatus.REFUNDING),
      deposit(7n, PoolTransactionStatus.REFUNDING),
      deposit(2n, PoolTransactionStatus.REJECTED),
      deposit(3n, PoolTransactionStatus.REFUND),
      deposit(11n, PoolTransactionStatus.SUCCESS),
    ]);

    expect(history).toEqual({
      pending: 0n,
      transferred: 0n,
      success: 11n,
      rejected: 2n,
      refunding: 12n,
      refund: 3n,
    });
  });
});
