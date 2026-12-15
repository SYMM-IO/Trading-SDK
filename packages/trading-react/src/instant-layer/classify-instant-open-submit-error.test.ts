import { SymmApiError } from "@symmio/trading-core";
import { describe, expect, it } from "vitest";
import { normalizeSymmError } from "../errors/normalize-symm-error";
import { classifyInstantOpenSubmitError } from "../index";

function submitError(status: number) {
  return new SymmApiError({
    code: "SEND_INSTANT_OPEN_FAILED",
    message: "failed",
    status,
    statusText: "",
    url: "https://solver.example/api/instant_trade/instant_open",
    method: "POST",
  });
}

describe("classifyInstantOpenSubmitError (react re-export)", () => {
  it("classifies the SymmioRequestError a hook throws by its cause", () => {
    expect(classifyInstantOpenSubmitError(normalizeSymmError(submitError(0)))).toBe("unknown");
    expect(classifyInstantOpenSubmitError(normalizeSymmError(submitError(422)))).toBe("rejected");
    expect(classifyInstantOpenSubmitError(normalizeSymmError(new Error("wallet rejected")))).toBe("notSent");
  });
});
