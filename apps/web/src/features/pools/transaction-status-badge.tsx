import { PoolTransactionStatus, PoolTransactionType, type PoolTransaction } from "@symmio/trading-core";
import { Badge } from "@symmio/ui/components/badge";

const STATUS_VARIANT: Record<PoolTransactionStatus, "positive" | "warning" | "destructive" | "outline"> = {
  [PoolTransactionStatus.SUCCESS]: "positive",
  [PoolTransactionStatus.PENDING]: "warning",
  [PoolTransactionStatus.REJECTED]: "destructive",
  [PoolTransactionStatus.REFUNDING]: "warning",
  [PoolTransactionStatus.REFUND]: "outline",
  [PoolTransactionStatus.CANCELED]: "outline",
};

type Props = Pick<PoolTransaction, "type" | "status" | "depositFinalized">;

export function TransactionStatusBadge({ type, status, depositFinalized }: Props) {
  if (type === PoolTransactionType.DEPOSIT && status === PoolTransactionStatus.SUCCESS && depositFinalized === false) {
    return <Badge variant="warning">LP credit pending</Badge>;
  }
  return <Badge variant={STATUS_VARIANT[status] ?? "outline"}>{status}</Badge>;
}
