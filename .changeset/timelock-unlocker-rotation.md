---
"@symmio/trading-core": minor
---

Timelock setup: the account owner can replace an old unlocker without its approval.

The upgraded AccountLayer lets the owner set a new unlocker on an existing lock directly, as long as no delay gets shorter. The SDK now follows that rule.

- **`getTimelockPolicyChange`**: a selector whose unlocker differs from the provider's is no longer counted as weakened. Only a shorter delay is, with the same or a new unlocker. For a `wrong-unlocker` policy at the default delay, `requiresAuthorization` is now `false`, and `affectedSelectors` and `requiredUnlockers` are empty.
- **`setupTimelockPolicy`** and **`assertTimelockPolicyChangeReady`**: a rotation to the provider's unlocker no longer throws `TimelockPolicyChangeAuthorizationError`, and no schedule is read. `setupTimelocks` is sent with the new unlocker and the existing (or longer) delay.
- This needs an AccountLayer that allows the rotation. On a deployment that still requires the old unlocker (it reverts with `TimelockOpNotApprovedOrScheduled`), setup no longer stops early with `TIMELOCK_POLICY_CHANGE_AUTHORIZATION_REQUIRED`: a wallet submission fails in simulation, and a gasless or unsimulated submission fails at the relay or on-chain. Apps that must keep the old rule, or want to confirm a rotation with the user first, can check `policy.selectors` for `wrong-unlocker` before calling setup.
