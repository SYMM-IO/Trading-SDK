---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

`transferBetweenSubAccounts` moves free balance from one sub-account to another of the same owner as one atomic gasless batch: the source's `internalTransfer` and the target's `deallocate`, each signed for its own account and run through `executeTimelockOp`, with one solver approval for each timelocked step. `amount` is what leaves the source; each account pays its own operational fee, so the target gains `amount` minus both fees. There is no wallet fallback. `timelock` is optional: omitted, the capability comes from the selected solver's `/info` and approvals are posted to that solver. `onPrepared` receives the signed, JSON-safe request before it is posted; replay `prepared.submit` with `resubmitGaslessRequest` after a lost response.

`previewSubAccountTransfer` reads the Max, both fees, the moved and received amounts and every blocker (`SubAccountTransferBlocker`) without signing. `useSubAccountTransferPreview` and `useTransferBetweenSubAccounts` wrap them in React; the hook reads the solver's timelock capability through the query cache when the variables carry none, and after confirmation refreshes both accounts' balances, nonces and fee allowances, previews, transfer history, and the target's withdraw cooldown and withdrawable time.

Optional `targetSetup` includes missing receiver grants, fee allowance and protection in the same transfer. Preview includes the setup portion in the total. Submit with `expectedFees` to reject a changed quote before signing.

Preview and submission check effective selector permissions and include reserved opening fees in the receiver's allocation. Older deployments simulate the exact balance move and can return `TARGET_ALLOCATION_LIMIT` without `headroom`. Every initial transfer checks the effective Muon validity and reserves 18 seconds for relay.
