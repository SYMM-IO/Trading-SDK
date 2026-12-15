import type { SolverId } from "../../../../core/chains/types";
import type { InstantOperationPayload } from "../../shared/types";

/** JSON-serializable signed request. Persist before transport; never rebuild on an ambiguous result. Currently Enigma only. */
export interface PreparedInstantOpen {
  kind: "enigma";
  chainId: number;
  deploymentKey: string;
  solverId: SolverId;
  request: { sendQuote: InstantOperationPayload; addMargin?: InstantOperationPayload };
  /** Whether preparation used the deployment's mandatory margin timelock. */
  timelock: boolean;
}

/** Final synchronous check of the signed intent. Throw to cancel before transport. */
export type InstantOpenSubmitGuard = () => void | undefined;

/** Exact prepared request to submit. Reconciliation/duplicate detection remains consumer-owned. */
export interface SubmitPreparedInstantOpenParameters {
  prepared: PreparedInstantOpen;
  /** Called immediately before sending the signed request. Throw to cancel before transport. */
  beforeSubmit?: InstantOpenSubmitGuard;
  /**
   * Time limit for the submit request, in milliseconds. A timeout leaves the
   * outcome unknown — see `classifyInstantOpenSubmitError`. @default 30_000
   */
  timeoutMs?: number;
}
