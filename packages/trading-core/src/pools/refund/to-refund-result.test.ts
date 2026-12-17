import { describe, expect, it } from "vitest";
import { toRefundResult } from "./to-refund-result";

describe("toRefundResult", () => {
  it("maps the accepted request's refund_id to refundId", () => {
    expect(toRefundResult({ refund_id: "4f1c2a8e-0000-4000-8000-000000000001" })).toEqual({
      refundId: "4f1c2a8e-0000-4000-8000-000000000001",
    });
  });
});
