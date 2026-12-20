---
"@symmio/trading-core": minor
---

`ListingConfig` reports the listing service's per-claim minimum as `minimumClaimUsdc`: the inclusive smallest amount one `claimProfit` call may take, as an 18-decimal `bigint` parsed from `minimum_claim_usdc` on `GET /v2/configs`. `getListingConfig`, `toListingConfig` and `useListingConfig` all carry it.

It is `null` where the service does not report it or sends a value that is not a decimal string (a JSON number, for example); a value of the wrong type never fails the rest of the config. The SDK sets no default; choose your own fallback and let the service stay the final check.
