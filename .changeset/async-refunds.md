---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

Async refunds. `refundMarket` and `useRefundMarket` now resolve once the listing service accepts the request (`202`) and return `PoolRefundResult { refundId }` instead of `{ transactionHash }`; the payment is sent later. Deposits gain the `PoolTransactionStatus.REFUNDING` status (`rejected` → `refunding` → `refund`, or back to `rejected` when the payment fails), and `PoolDepositHistory` gains a required `refunding` bucket. `calculatePoolPosition` now reports `refundableToken` as the rejected deposits only, adds `refundingToken`, counts refunding deposits as uncredited, and sets `fullyRefunded` only when nothing is rejected, refunding or live. Listing notifications add the `refund_completed`, `refund_failed` and `refund_manual_review` kinds with `refundId`, `refundAmount`, `refundStatus` and `refundTransactionHash`; `refundAmount` is set only when the service sends an exact integer.

Also in this release:

- `toRefundResult` now takes the `{ refund_id }` response body instead of `{ tx_hash }`.
- `refundMarket` throws `REFUND_MARKET_FAILED` when a success response carries no `refund_id`, such as a synchronous `200 { tx_hash }`, instead of resolving without an id.
- New `isRefundInProgressError(error)`: `true` for the service's `409` / `54` (a refund is already in progress), which callers should treat like an accepted request. `useRefundMarket` refreshes the same queries on that error as on success. `@symmio/trading-react` exports it too.
- New `invalidateRefundReads(queryClient)` in `@symmio/trading-react`: refreshes the transaction lists and pools view a refund changes. Call it when a refund settles; `useRefundMarket` calls it on acceptance.
- `calculatePoolPosition` counts a `depositHistory` without the `refunding` bucket as zero instead of throwing.
- The deprecated settlement-loss APIs from 4.12.0 (`calculateExpectedSettlementLoss` and the `expectedSettlementLoss` fields) are not removed in this release; they stay deprecated and will go in a later major.
