---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

`getEstimatedPrice` / `useEstimatedPrice` now take the mark price, and the SDK builds the solver's price limit itself.

- Pass `markPrice` and, optionally, `tolerance` (percent). The SDK sends the solver `markPrice × (1 ± tolerance/100)` — above the mark for a long open or short close, below it for a short open or long close. The solver reads that price only as a limit, so a wider one never changes an estimate; it only stops a refusal.
- `tolerance` defaults to the new `ESTIMATED_PRICE_MIN_TOLERANCE` (50), which is also its minimum: a lower value is raised to 50. Raise it to get an answer for a fill further from the mark. Short opens and long closes need it below 100.
- New errors before any request: `INVALID_MARK_PRICE` and `INVALID_TOLERANCE`.
- The request price is sent unrounded and never in exponent notation. A mark below 1e-7 used to go out as e.g. `6e-8`.
- The query key stores the effective tolerance, so inputs that send the same limit share one cache entry. `useEstimatedPrice` debounces `markPrice` and `tolerance` along with `quantity`.
- Instant open asks for its estimate at the user's slippage, raised to 50%, instead of a fixed 50%. A slippage above 50% therefore no longer has its fill refused at the estimate step. The duplicated 50% bound in the React layer is gone.
- The raw `price` parameter still works but is deprecated: it is sent as-is, with no floor and no validation. It will be removed in the next major release.
