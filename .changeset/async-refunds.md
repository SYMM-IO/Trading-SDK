---
"@symmio/trading-core": major
"@symmio/trading-react": major
---

Async refunds. `refundMarket` and `useRefundMarket` now resolve once the listing service accepts the request (`202`) and return `PoolRefundResult { refundId }` instead of `{ transactionHash }`; the payment is sent later. Deposits gain the `PoolTransactionStatus.REFUNDING` status (`rejected` → `refunding` → `refund`, or back to `rejected` when the payment fails), and `PoolDepositHistory` gains a required `refunding` bucket. `calculatePoolPosition` now reports `refundableToken` as the rejected deposits only, adds `refundingToken`, counts refunding deposits as uncredited, and sets `fullyRefunded` only when nothing is rejected, refunding or live. Listing notifications add the `refund_completed`, `refund_failed` and `refund_manual_review` kinds with `refundId`, `refundAmount`, `refundStatus` and `refundTransactionHash`.
