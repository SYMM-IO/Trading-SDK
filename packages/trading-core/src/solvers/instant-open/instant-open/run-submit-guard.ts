import { SymmError } from "../../../shared/errors/symm-error";
import type { InstantOpenSubmitGuard } from "./prepared/types";

/** Keep the final check and the start of transport in the same synchronous turn. */
export function runInstantOpenSubmitGuard(guard?: InstantOpenSubmitGuard): void {
  const result: unknown = guard?.();
  if (result != null && typeof (result as PromiseLike<unknown>).then === "function") {
    // JS and callbacks previously typed as () => void can still return a rejected promise.
    void Promise.resolve(result).catch(() => undefined);
    throw new SymmError(
      "validation",
      "ASYNC_INSTANT_OPEN_SUBMIT_GUARD",
      "The final instant-open check must be synchronous.",
    );
  }
}
