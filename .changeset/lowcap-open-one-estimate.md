---
"@symmio/trading-core": minor
"@symmio/trading-react": patch
---

Lowcap instant open: nothing is set aside for a settlement at open, and a balance-funded open asks the solver for its price once.

The lowcap solver does not settle a new position to mark after the open, so the gap between the fill and the mark is never charged: it stays on the position as its starting profit or loss.

- **No settlement reserve.** `prepareInstantOpenParams` funds the locks and the open fees only. A typed-margin open moves less money into the position account, and a full-balance open sizes a bigger position from the same balance. The 0.1% full-balance safety shave, which only covered the reserve, is removed too.
- **One solver price call.** Full-balance sizing (`fund` or `availableBalance`) no longer depends on the price, so the order is sized first and `GET /estimated-price` is asked once, for exactly that quantity, instead of up to four times. A balance-funded size below a market minimum now fails with `QUOTE_CONSTRAINT_VIOLATED` before any solver call. `OPEN_ESTIMATE_SIZE_UNSTABLE` is no longer thrown.
- **Long re-size at the price.** With an explicit slippage, a balance-funded LONG is sized again with its locks priced at the solver's price instead of the signed limit, still moving the whole balance. The signed limit does not change, and the locks are never priced below `limit × leverage ÷ maxLeverage` (scaled by the locked-param percents when they do not add up to 100), so the leverage the solver and the contract check never passes the market's maximum. The first size is sent without a price, without a published maximum leverage, for a SHORT, or when the bigger size breaks a market limit. An automatic fallback never grows past the typed size. With auto slippage, the final quantity never exceeds the one the solver priced.
- **New optional field:** `InstantOpenMarketData.maxLeverage`. When omitted, it is resolved from the solver markets with the other quote constraints; pre-fill it with those fields to skip the markets fetch.
- **Deprecated:** `calculateExpectedSettlementLoss`, `CalculateMarginParameters.expectedSettlementLoss`, `EnigmaInstantOpenFees.expectedSettlementLoss` (always `"0"`) and `GetInstantOpenFeesParameters.includeSettlementInTotalFee` (ignored). `totalFee` is the sum of the open fee legs. All of them are removed in the next major.
- **React:** `usePrepareInstantOpenParams` and `useInstantOpenFees` forward the market's maximum leverage, so the preview sizes the same order as the submit.
