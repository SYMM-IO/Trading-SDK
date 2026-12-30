import { describe, expect, it } from "vitest";
import { SymmApiError, SymmError } from "../../../shared/errors/symm-error";
import { TimelockSolverError } from "../../../timelock/errors";
import { classifyInstantOpenSubmitError } from "./classify-submit-error";

const ENIGMA_URL = "https://solver.example/api/instant_trade/instant_open";
const RASA_URL = "https://rasa.example/instant_trade/open";

function submitError(overrides: Partial<ConstructorParameters<typeof SymmApiError>[0]> = {}) {
  return new SymmApiError({
    code: "SEND_INSTANT_OPEN_FAILED",
    message: "failed",
    status: 0,
    statusText: "",
    url: ENIGMA_URL,
    method: "POST",
    ...overrides,
  });
}

describe("classifyInstantOpenSubmitError", () => {
  it.each([
    ["no reply (status 0)", submitError()],
    ["a server error", submitError({ status: 503 })],
    ["a request timeout status", submitError({ status: 408 })],
    ["a conflict", submitError({ status: 409 })],
    [
      "a 200 reply without a temp id",
      submitError({ code: "INSTANT_OPEN_INVALID_RESPONSE", status: 200, responseData: { temp_quote_id: null } }),
    ],
    [
      "a 200 refusal envelope without a numeric code",
      submitError({ code: "INSTANT_OPEN_REJECTED", status: 200, responseData: { successful: false } }),
    ],
    [
      "solver code 3117 even with a refusal status",
      submitError({ status: 422, responseData: { code: 3117, error_category: "validation" } }),
    ],
    [
      "an internal solver category even with a 3xxx code",
      submitError({ status: 400, responseData: { code: 3200, error_category: "internal" } }),
    ],
    ["a server error with a 3xxx solver code", submitError({ status: 502, responseData: { code: 3200 } })],
    [
      "a request timeout with a coded refusal category",
      submitError({ status: 408, responseData: { code: 4100, error_category: "validation" } }),
    ],
    ["a timeout solver category", submitError({ status: 200, responseData: { error_category: "timeout" } })],
    ["an unavailable solver category", submitError({ status: 502, responseData: { error_category: "unavailable" } })],
    ["a Rasa submit with no reply", submitError({ code: "SEND_RASA_INSTANT_OPEN_FAILED", url: RASA_URL })],
    ["a non-HTTP failure while sending", new SymmError("api", "SEND_INSTANT_OPEN_FAILED", "socket closed")],
  ])("is unknown for %s", (_label, error) => {
    expect(classifyInstantOpenSubmitError(error)).toBe("unknown");
  });

  it.each([400, 401, 403, 422, 429])("is rejected for HTTP %i", (status) => {
    expect(classifyInstantOpenSubmitError(submitError({ status }))).toBe("rejected");
  });

  it.each([
    ["a 3xxx solver code on HTTP 200", submitError({ status: 200, responseData: { error_code: 3111 } })],
    [
      "a coded account-state refusal",
      submitError({ status: 200, responseData: { code: 4100, error_category: "account_state" } }),
    ],
    ["a Rasa refusal", submitError({ code: "SEND_RASA_INSTANT_OPEN_FAILED", url: RASA_URL, status: 422 })],
  ])("is rejected for %s", (_label, error) => {
    expect(classifyInstantOpenSubmitError(error)).toBe("rejected");
  });

  it("recognises a solver envelope error by its request when the solver code replaced the SDK code", () => {
    const error = new TimelockSolverError({
      code: "SEND_INSTANT_OPEN_FAILED",
      message: "failed",
      status: 503,
      statusText: "Service Unavailable",
      url: ENIGMA_URL,
      method: "post",
      responseData: { code: 3702, error_category: "unavailable" },
    });
    expect(error.code).toBe("3702");
    expect(classifyInstantOpenSubmitError(error)).toBe("unknown");
  });

  it("classifies a wrapped error by the SDK error in its cause chain", () => {
    const wrapped = new Error("normalized", { cause: submitError({ status: 503 }) });
    expect(classifyInstantOpenSubmitError(wrapped)).toBe("unknown");
    const refused = new Error("normalized", { cause: submitError({ status: 422 }) });
    expect(classifyInstantOpenSubmitError(refused)).toBe("rejected");
  });

  it.each([
    ["a plain error", new Error("wallet rejected")],
    ["a wrapped plain error", new Error("outer", { cause: new Error("inner") })],
    ["a validation error", new SymmError("validation", "INVALID_TIMEOUT", "bad timeout")],
    ["a deadline guard", new SymmError("validation", "INSTANT_OPEN_DEADLINE_EXPIRED", "expired")],
    [
      "a failed read before the submit",
      new SymmApiError({
        code: "FETCH_SOLVER_INFO_FAILED",
        message: "failed",
        status: 503,
        statusText: "",
        url: "https://solver.example/api/info",
        method: "GET",
      }),
    ],
    ["a non-error value", "boom"],
    ["undefined", undefined],
  ])("is notSent for %s", (_label, error) => {
    expect(classifyInstantOpenSubmitError(error)).toBe("notSent");
  });
});
