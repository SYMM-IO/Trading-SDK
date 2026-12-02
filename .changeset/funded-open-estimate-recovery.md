---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

Quote fee-inclusive instant opens at the funded lot size and reconfirm the size when the fill changes its cost. Report failed locking-parameter reads and retain a solver refusal for the exact account and draft across remounts and intervening technical failures until a valid quote arrives or the cached query expires. React instant-open previews can opt into retrying failed or unusable reads at a visible-tab interval that respects the solver's Retry-After delay.

Mark missing or malformed directional capacity as unavailable while preserving confirmed zero liquidity and upstream row errors.

A companion fee preview can subscribe to the active draft's estimate and lock queries without retrying on reconnect or remount. Instant opens can recheck an application's live prerequisites immediately before sending signed bytes.

Price the smallest admissible lot when provisional funding falls below a market minimum. Respect advertised estimate and lock read deadlines across draft changes. A failed refresh of required locks blocks cached previews, passive fees retain the current draft’s refusal, and a final submit guard that returns a promise stops the signed POST.
