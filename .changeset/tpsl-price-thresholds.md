---
"@symmio/trading-core": patch
---

Match conditional-order handler validation for TP/SL price distances and spreads. `validateTpSl` measures the spread relative to the smaller trigger, accepts exact thresholds, and preserves decimal precision near the minimum. The configuration reader rejects missing or invalid floors and accepts explicit zero.
