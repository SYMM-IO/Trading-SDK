import type { PoolRefundResult } from "../types";
import type { RefundResponseSchema } from "../types/generated/listing-backend";

/**
 * Map the `/v2/market/refund` response (`202 Accepted`) into the SDK's
 * {@link PoolRefundResult}.
 *
 * @param response - The raw refund response body.
 * @returns The accepted refund request's id.
 */
export function toRefundResult(response: RefundResponseSchema): PoolRefundResult {
  return {
    refundId: response.refund_id,
  };
}
