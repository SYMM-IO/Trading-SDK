import {
  PoolClaimAllItemStatus,
  PoolClaimFailureReason,
  PoolClaimSkipReason,
  type PoolClaimStatus,
} from "@symmio/trading-core";
import { Badge } from "@symmio/ui/components/badge";

type BadgeVariant = "positive" | "warning" | "secondary" | "destructive" | "outline";

/** A single claim's statuses are the first four of these. */
const STATUS_DISPLAY: Record<string, { label: string; variant: BadgeVariant }> = {
  [PoolClaimAllItemStatus.PROCESSING]: { label: "Processing", variant: "warning" },
  [PoolClaimAllItemStatus.DELAYED]: { label: "In review", variant: "warning" },
  [PoolClaimAllItemStatus.COMPLETED]: { label: "Paid", variant: "positive" },
  [PoolClaimAllItemStatus.FAILED]: { label: "Failed", variant: "destructive" },
  [PoolClaimAllItemStatus.SKIPPED]: { label: "Skipped", variant: "outline" },
};

const REASON_LABELS: Record<PoolClaimSkipReason | PoolClaimFailureReason, string> = {
  [PoolClaimSkipReason.OPERATION_PAUSED]: "Claims are paused",
  [PoolClaimSkipReason.MARKET_NOT_LISTED]: "Pool is not listed",
  [PoolClaimSkipReason.CLAIM_IN_PROGRESS]: "A claim is already running",
  [PoolClaimSkipReason.NO_CLAIMABLE_AMOUNT]: "Nothing to claim",
  [PoolClaimSkipReason.CLAIM_BELOW_MINIMUM]: "Below the claim minimum",
  [PoolClaimFailureReason.RESERVATION_FAILED]: "Rewards could not be reserved",
  [PoolClaimFailureReason.PAYOUT_FAILED]: "The payout failed",
};

/** Label for why a pool was skipped or failed, falling back to the raw value for one we do not know. */
export function claimReasonLabel(reason: PoolClaimSkipReason | PoolClaimFailureReason): string {
  return REASON_LABELS[reason] ?? reason;
}

interface Props {
  status: PoolClaimStatus | PoolClaimAllItemStatus;
}

/** Where a claim stands. Only "Paid" means the USDC arrived. */
export function ClaimStatusBadge({ status }: Props) {
  const display = STATUS_DISPLAY[status];
  return <Badge variant={display?.variant ?? "outline"}>{display?.label ?? status}</Badge>;
}
