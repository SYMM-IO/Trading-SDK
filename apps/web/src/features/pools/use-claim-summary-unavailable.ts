import type { UseClaimSummaryReturnType } from "@symmio/trading-react";
import { useState } from "react";

/**
 * Whether the deployment has no claim summary, and so no Claim All.
 *
 * Such a deployment reads the path `claim/summary` as a claim with the id `summary` and answers a
 * signed-in caller `422`. A `404` is a deployment without claims at all.
 *
 * The answer is kept while the summary is read again, on a return to the tab for example: a read
 * that never had data drops its error and is loading again.
 */
export function useClaimSummaryUnavailable({
  data,
  error,
}: Pick<UseClaimSummaryReturnType, "data" | "error">): boolean {
  const [wasUnavailable, setWasUnavailable] = useState(false);

  let isUnavailable = wasUnavailable;
  if (data !== undefined) isUnavailable = false;
  else if (error) isUnavailable = error.status === 404 || error.status === 422;

  if (isUnavailable !== wasUnavailable) setWasUnavailable(isUnavailable);
  return isUnavailable;
}
