import { describe, expect, expectTypeOf, it } from "vitest";
import {
  PoolTransactionStatus,
  PoolTransactionType,
  type ListingMarketDetail,
  type UserPoolProfit,
  type UserTransaction,
} from "../types";
import { calculatePoolPosition, type CalculatePoolPositionParameters } from "./calculate-pool-position";
const wei = 10n ** 18n;
const profit: UserPoolProfit = {
  userBalanceInTokens: 101n,
  userBalanceInUsdc: 79n,
  userLpAmount: 3n,
  pendingWithdrawLpAmount: 1n,
  availableLpAmount: 2n,
  claimableReward: 1n,
  claimedReward: 2n,
  userDepositedTokenAmount: 101n,
};
const input = { tokenContractAddress: "Mint", depositChain: 0, profit, detail: null, deposits: null };
function deposit(amount: bigint, status = PoolTransactionStatus.SUCCESS): UserTransaction {
  return {
    transactionId: status,
    type: PoolTransactionType.DEPOSIT,
    tokenAddress: "mint",
    chainId: 0,
    amount,
    status,
    tokenDecimals: 6,
  } as UserTransaction;
}
describe("position projection", () => {
  it("counts successful deposits awaiting shares separately from historical refunds", () => {
    const amount = 100n * wei;
    const transfer = { ...deposit(amount), tokenAddress: "Mint", depositFinalized: false };
    const deposits = [
      transfer,
      deposit(10n, PoolTransactionStatus.REFUND),
      { ...transfer, chainId: 8453 },
      { ...transfer, tokenAddress: "other" },
      { ...transfer, type: PoolTransactionType.WITHDRAW },
    ];
    const waiting = calculatePoolPosition({ ...input, deposits });
    expect(waiting.uncreditedDepositToken).toBe(amount);
    expect(waiting.depositHistory).toEqual({
      pending: 0n,
      transferred: 0n,
      success: amount,
      rejected: 0n,
      refunding: 0n,
      refund: 10n,
    });
    expect(waiting.depositedToken).toBe(amount);
    expect(waiting.refundableToken).toBe(0n);
    expect(waiting.fullyRefunded).toBe(false);
    expect(waiting.availableLp).toBe(2n);
    for (const row of [
      deposit(amount),
      { ...transfer, depositFinalized: true },
      { ...transfer, depositFinalized: null },
    ]) {
      expect(calculatePoolPosition({ ...input, deposits: [row] }).uncreditedDepositToken).toBe(0n);
    }
    expect(
      calculatePoolPosition({ ...input, deposits, depositHistory: waiting.depositHistory }).uncreditedDepositToken,
    ).toBe(0n);
    expect(calculatePoolPosition({ ...input, deposits, depositsComplete: false }).uncreditedDepositToken).toBeNull();
  });
  it("matches explicit awaiting-credit rows by exact Solana mint and case-insensitive EVM address", () => {
    const transfer = { ...deposit(10n), tokenAddress: "mint", depositFinalized: false };
    expect(calculatePoolPosition({ ...input, deposits: [transfer] }).uncreditedDepositToken).toBe(0n);
    expect(
      calculatePoolPosition({
        ...input,
        depositChain: 8453,
        tokenContractAddress: "0xABcd",
        deposits: [{ ...transfer, chainId: 8453, tokenAddress: "0xabCD" }],
      }).uncreditedDepositToken,
    ).toBe(10n);
  });
  it("takes normalized SDK reads directly", () => {
    expectTypeOf<UserPoolProfit | null>().toExtend<CalculatePoolPositionParameters["profit"]>();
    expectTypeOf<ListingMarketDetail | null>().toExtend<CalculatePoolPositionParameters["detail"]>();
    expectTypeOf<CalculatePoolPositionParameters["deposits"]>().toEqualTypeOf<readonly UserTransaction[] | null>();
  });
  it("adds wei exactly beyond Number precision and keeps a live cycle from reading as fully refunded", () => {
    const amount = 318605896839877136770n;
    const result = calculatePoolPosition({
      ...input,
      deposits: [
        deposit(amount),
        deposit(1n, "transferred" as PoolTransactionStatus),
        deposit(amount + 1n, PoolTransactionStatus.REFUND),
      ],
    });
    expect(result.depositedToken).toBe(318605896839877136771n);
    expect(result.fullyRefunded).toBe(false);
    expect(result.refundableToken).toBe(0n);
    expect(
      calculatePoolPosition({
        ...input,
        deposits: [deposit(10n ** 21n), deposit(1n, "transferred" as PoolTransactionStatus)],
      }).depositedToken?.toString(),
    ).toBe("1000000000000000000001");
  });
  it("splits integer balances exactly and keeps remainder in pending", () => {
    const result = calculatePoolPosition(input);
    expect(result.availableToken).toBe(67n);
    expect(result.pendingToken).toBe(34n);
    expect(result.availableToken! + result.pendingToken!).toBe(101n);
    expect(result.availableUsdc! + result.pendingUsdc!).toBe(79n);
  });
  it("preserves dust, pending LP and known collateral when the token price is unavailable", () => {
    const value = {
      ...profit,
      userLpAmount: 100n,
      pendingWithdrawLpAmount: 40n,
      userBalanceInTokens: 3n * wei,
      userBalanceInUsdc: 536000000000n,
    };
    expect(calculatePoolPosition({ ...input, profit: value, priceUsd: 2 })).toMatchObject({
      availableLp: 60n,
      availableToken: 1800000000000000000n,
      pendingToken: 1200000000000000000n,
      availableUsdc: 321600000000n,
      pendingUsdc: 214400000000n,
      balanceUsd: 6.000000536,
      valuationComplete: true,
    });
    expect(calculatePoolPosition({ ...input, profit: value })).toMatchObject({
      balanceUsd: 0.000000536,
      valuationComplete: false,
    });
  });
  it("clamps overdrawn pending LP and ownership", () => {
    expect(calculatePoolPosition({ ...input, profit: { ...profit, pendingWithdrawLpAmount: 4n } })).toMatchObject({
      availableLp: 0n,
      pendingLp: 3n,
    });
    expect(
      calculatePoolPosition({ ...input, detail: { totalUsdcInPool: 1n } as ListingMarketDetail }).shareFraction,
    ).toBe(1);
    expect(
      calculatePoolPosition({
        ...input,
        profit: { ...profit, userBalanceInUsdc: 0n },
        detail: { totalUsdcInPool: 1n } as ListingMarketDetail,
      }).shareFraction,
    ).toBe(0);
  });
  it("excludes another deposit chain, another token and withdrawal rows", () => {
    const result = calculatePoolPosition({
      ...input,
      deposits: [
        deposit(1n),
        { ...deposit(99n), chainId: 56 },
        { ...deposit(99n), tokenAddress: "Else" },
        { ...deposit(99n), type: PoolTransactionType.WITHDRAW },
      ],
    });
    expect(result.depositedToken).toBe(1n);
  });
  it("keeps pending, rejected and refund lifecycle amounts separate", () => {
    expect(
      calculatePoolPosition({
        ...input,
        deposits: [
          deposit(1n),
          deposit(2n, PoolTransactionStatus.PENDING),
          deposit(4n, PoolTransactionStatus.REJECTED),
          deposit(3n, PoolTransactionStatus.REFUND),
        ],
      }),
    ).toMatchObject({
      depositedToken: 1n,
      pendingDepositToken: 2n,
      rejectedDepositToken: 4n,
      refundedToken: 3n,
      refundingToken: 0n,
      refundableToken: 4n,
      fullyRefunded: false,
    });
  });
  it("does not fabricate zero stake after a failed profit read", () => {
    const result = calculatePoolPosition({ ...input, profit: null });
    expect(result.availableLp).toBeNull();
    expect(result.balanceUsd).toBeNull();
    expect(result.fullyRefunded).toBeNull();
  });
});
describe("async refund lifecycle", () => {
  const amount = 7n * wei;
  it("refunds only the rejected rows of a relisted market, never its live cycle", () => {
    const result = calculatePoolPosition({
      ...input,
      priceUsd: 2,
      deposits: [deposit(amount, PoolTransactionStatus.REJECTED), deposit(3n * wei)],
    });
    expect(result).toMatchObject({
      refundableToken: amount,
      refundingToken: 0n,
      refundableValueUsd: 14,
      fullyRefunded: false,
      uncreditedDepositToken: amount,
    });
  });
  it("reports fully refunded once every rejected row is refunded and nothing is live", () => {
    const result = calculatePoolPosition({
      ...input,
      deposits: [deposit(amount, PoolTransactionStatus.REFUND), deposit(wei, PoolTransactionStatus.REFUND)],
    });
    expect(result).toMatchObject({
      refundedToken: amount + wei,
      refundableToken: 0n,
      refundingToken: 0n,
      fullyRefunded: true,
      uncreditedDepositToken: 0n,
    });
  });
  it("does not report fully refunded while a new cycle holds a live deposit", () => {
    for (const status of [
      PoolTransactionStatus.SUCCESS,
      PoolTransactionStatus.PENDING,
      "transferred" as PoolTransactionStatus,
    ]) {
      const result = calculatePoolPosition({
        ...input,
        deposits: [deposit(amount, PoolTransactionStatus.REFUND), deposit(wei, status)],
      });
      expect(result).toMatchObject({ refundableToken: 0n, refundingToken: 0n, fullyRefunded: false });
    }
  });
  it("moves an accepted refund out of refundable while its payment is in flight", () => {
    const result = calculatePoolPosition({
      ...input,
      priceUsd: 2,
      deposits: [deposit(amount, PoolTransactionStatus.REFUNDING), deposit(wei, PoolTransactionStatus.REFUND)],
    });
    expect(result).toMatchObject({
      refundableToken: 0n,
      refundingToken: amount,
      refundableValueUsd: 0,
      fullyRefunded: false,
      uncreditedDepositToken: amount,
    });
    expect(result.depositHistory?.refunding).toBe(amount);
  });
  it("makes the deposits refundable again when the payment fails", () => {
    expect(
      calculatePoolPosition({ ...input, deposits: [deposit(amount, PoolTransactionStatus.REFUNDING)] }),
    ).toMatchObject({ refundableToken: 0n, refundingToken: amount, fullyRefunded: false });
    // A failed payment puts the same row back to rejected.
    expect(
      calculatePoolPosition({ ...input, deposits: [deposit(amount, PoolTransactionStatus.REJECTED)] }),
    ).toMatchObject({
      refundableToken: amount,
      refundingToken: 0n,
      fullyRefunded: false,
      uncreditedDepositToken: amount,
    });
  });
  it("keeps rejected and refunding amounts apart when both are present", () => {
    const result = calculatePoolPosition({
      ...input,
      deposits: [deposit(amount, PoolTransactionStatus.REJECTED), deposit(wei, PoolTransactionStatus.REFUNDING)],
    });
    expect(result).toMatchObject({
      refundableToken: amount,
      refundingToken: wei,
      fullyRefunded: false,
      uncreditedDepositToken: amount + wei,
    });
  });
  it("refunds only rejected rows beside a new cycle's pending and transferred deposits", () => {
    const result = calculatePoolPosition({
      ...input,
      deposits: [
        deposit(amount, PoolTransactionStatus.REJECTED),
        deposit(wei, PoolTransactionStatus.PENDING),
        deposit(2n * wei, "transferred" as PoolTransactionStatus),
      ],
    });
    expect(result).toMatchObject({
      refundableToken: amount,
      refundingToken: 0n,
      fullyRefunded: false,
      uncreditedDepositToken: amount + wei,
      currentDepositToken: 3n * wei,
    });
  });
  it("reads refunding from an explicit depositHistory and counts a missing bucket as zero", () => {
    const history = { pending: 0n, transferred: 0n, success: 0n, rejected: wei, refunding: amount, refund: 0n };
    expect(calculatePoolPosition({ ...input, depositHistory: history })).toMatchObject({
      refundableToken: wei,
      refundingToken: amount,
      uncreditedDepositToken: wei + amount,
    });
    // A caller built against the history shape before `refunding` existed.
    const legacy: Partial<typeof history> = { ...history };
    delete legacy.refunding;
    expect(calculatePoolPosition({ ...input, depositHistory: legacy as typeof history })).toMatchObject({
      refundableToken: wei,
      refundingToken: 0n,
      uncreditedDepositToken: wei,
      fullyRefunded: false,
    });
  });
  it("keeps refunding unknown when the history is incomplete", () => {
    expect(
      calculatePoolPosition({
        ...input,
        deposits: [deposit(amount, PoolTransactionStatus.REFUNDING)],
        depositsComplete: false,
      }).refundingToken,
    ).toBeNull();
  });
});
