---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

Slippage bounds now follow the order's side, and a price that rounds to 0 is never signed.

- New `isValidSlippage(slippage, { positionType, entry })` (re-exported from `@symmio/trading-react`). An order that buys — a long open, a short close, a short's TP/SL leg — accepts any slippage ≥ 0, including 100 and above. An order that sells — a short open, a long close, a long's TP/SL leg — still needs it below 100, where its price limit reaches 0.
- Instant close (`prepareInstantCloseParams`, `instantCloseBulkAuto`) and TP/SL (`setQuoteTpSl`, `priceSlippageCalculation`) now reject an invalid slippage with `INVALID_SLIPPAGE` before any network work. They used to sign a close price of 0 at 100% on a long, which the contract accepts as "sell at any price".
- New `PRICE_ROUNDS_TO_ZERO`: open, close, TP/SL and the limit prepares check the signed price after rounding to the market's price precision. A valid slippage can still round it to 0 (mark `0.08` at 99.99% is `0.0000` at 4 decimals), and a reference below one price tick rounds to 0 on either side. The open path used to report this as `INVALID_TRADE_PARAMETERS`. `calculateTradeParams` and `calculateClosePrice` return `null` for it, and for an invalid slippage.
- `calculateAvailableInstantOpenMargin` (and `useAvailableInstantOpenMargin`) now divides a long's balance by `1 + slippage`. A long's locks are signed at `mark × (1 + slippage)`, so the old maximum overstated what a long could fund once slippage was high.
- `priceSlippageCalculation` computes in Decimal and rounds down explicitly. It used to follow the host app's global Decimal rounding (half-up by default), so TP/SL leg prices can move by less than one tick.
