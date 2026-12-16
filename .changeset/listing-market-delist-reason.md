---
"@symmio/trading-core": minor
---

`ListingMarketDetail` gains `delistReason: string | null`: why a pool was delisted, as free text written by an operator. It is `null` when the backend sends no reason or a blank one. It is not a code, so wording varies between pools with the same cause. Only the detail read returns it, not catalogue rows. An object literal typed as `ListingMarketDetail` must now include it.
