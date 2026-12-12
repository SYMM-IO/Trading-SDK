---
"@symmio/trading-core": minor
"@symmio/trading-react": minor
---

Expose the solver's optional price without its temporary movement adjustment as diagnostic data, next to the no-shadow price.

- **Core.** `getEstimatedPrice` returns `estimatedPriceWithoutMovementAdjustment` when the solver sends a non-empty `price_without_movement_adjustment`. It equals `estimatedPrice` while no adjustment applies. Older solvers leave it absent; the SDK never fills in zero or copies `estimatedPrice`, and `estimatedPrice` stays the only price for trading calculations.
- **React.** `usePrepareInstantOpenParams` returns `estimatedOpenPriceWithoutMovementAdjustment` from the same settled SDK-managed estimate as `estimatedOpenPrice`, under the same rules as `estimatedOpenPriceWithoutShadow`: absent while inputs change, on placeholder or failed estimates, when disabled and for a caller-supplied estimate. It never enters preparation, fees or submission and adds no request.
