---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

Claim the rewards of every pool with one payout. `getClaimSummary` reads what the signed-in user can claim, the fee, and why a pool would be left out. `claimAllProfits` starts one payout to a sub-account; `idempotencyKey` and `expectedFee` are required, so a retry cannot pay twice and a changed fee is never accepted unseen. `getClaimAllOperation` reads the result per pool, and `isClaimAllSettled` tells when it is final. In React: `useClaimSummary`, `useClaimAllProfits`, `useClaimAllOperation` and `invalidateClaimReads`.

Claims are asynchronous: a resolved `claimProfit` means accepted, not paid. `getPoolClaimQueryOptions` and `usePoolClaim` follow a claim until it is `completed` or `failed`. `PoolClaim` and `PoolClaimResult` gain `fee` and `netAmount`, and `PoolClaim` gains `status`; `isPoolClaimSettled` tells when a claim is final. `getPoolClaim`, `getClaimSummary` and `getClaimAllOperation` take an optional `userAddress` that keeps wallets apart in the query key. `claimProfit` accepts `expectedFee` and `idempotencyKey`: where `claimFeeUsdc` is above zero the service refuses a claim without `expectedFee` (`409` / `64`), so send it wherever `claimFeeUsdc` is not `null`. `ListingConfig` gains `claimFeeUsdc`, and `rateLimits` gains `claimAllPerDay`. `isClaimFeeChangedError` and `isClaimInProgressError` recognize the two refusals to handle.

**Check your formatting:** `UserPoolProfit.claimableReward`, `PoolClaim.amount` and `PoolClaimResult.amountClaimed` were 1e18 times too large, because the service moved these fields to 1e18 integers and the SDK scaled them again. They now use 18 decimals (`LISTING_VALUE_DECIMALS`) like every other amount. The figures built from them change by the same factor: `claimableReward` of a pool position, and `claimableRewardUsd` and the claimable part of `lifetimeRewardsUsd` of the pool portfolio. Remove any correction for this, such as formatting them with 36 decimals.

`PoolClaimResult.status` is now the `PoolClaimStatus` enum instead of a string. The new fields are always present on the returned objects, so a hand-written `PoolClaim`, `PoolClaimResult` or `ListingRateLimits` (a test fixture, for example) needs them to compile.
