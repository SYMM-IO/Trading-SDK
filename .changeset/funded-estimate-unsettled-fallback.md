---
"@symmio/trading-core": patch
---

Balance-fitted instant-open estimates no longer fail when price ticks and lot rounding keep the funded quantity moving. When the size does not settle within its price requests, preparation and fee previews use the latest reply that priced a larger lot than it funds, so the smaller funded order reserves settlement against a fill quoted for more quantity, including when the price moved between requests. `OPEN_ESTIMATE_SIZE_UNSTABLE` remains for the case where no reply qualifies.
