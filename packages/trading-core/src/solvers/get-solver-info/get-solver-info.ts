import { isAxiosError } from "axios";
import type { Config } from "../../core/config";
import { SymmApiError, SymmError } from "../../shared/errors/symm-error";
import type { Compute, ReadSolverParameter } from "../../shared/types/properties";
import type { TimelockApprovalCapability } from "../../timelock/approval";
import { assertSolverKind } from "../assert-solver-kind";
import { getInfo, type ApiSwapGasFeeInfo } from "../types/generated/enigma-solver";
import { parseTimelockInfo } from "./parse-timelock-info";

/**
 * One row of the solver's per-chain swap gas fees (Enigma `GET /info`, `swap_gas_fees`).
 *
 * The solver adds `fee` to the static open fee and to each static close fee of
 * every market whose token lives on `chainId`. That chain is the market's own
 * `chainId` (the token's chain), not the chain the trade settles on.
 */
export interface EnigmaSwapGasFee {
  /** Token chain the amount applies to. `0` is a real chain id, not "missing". */
  chainId: number;
  /** USD amount added to the static open fee and to each static close fee (decimal string, as reported). */
  fee: string;
}

/**
 * Solver fees and optional deployment timelock capability from Enigma `GET /info`.
 *
 * A flat camelCase mirror of the wire shape; amounts are USD decimal strings
 * exactly as the solver reports them.
 */
export interface EnigmaSolverInfo {
  /** Minimum instant-open collateral in USD, exactly as reported; absent when not supplied as a string. */
  minInstantOpenCollateralUsd?: string;
  /** Deployment-specific timelock configuration; omitted by deployments without this capability. */
  timelockApproval?: TimelockApprovalCapability;
  /**
   * Configured USD amount charged per instant open, before signed fee-cap
   * adjustments. `undefined` when the solver omits it.
   */
  staticSolverFeeOpen?: string;
  /**
   * Configured USD amount charged per instant close (including each partial
   * close), before signed fee-cap adjustments. `undefined` when the solver
   * omits it.
   */
  staticSolverFeeClose?: string;
  /**
   * Per-chain USD amounts the solver adds to **both** static fees for markets
   * whose token is on that chain. A market with no chain, or on a chain not
   * listed here, adds nothing. These are raw rows: `staticSolverFeeOpen` /
   * `staticSolverFeeClose` above are the base amounts **before** this addition.
   * Use `getStaticSolverFees` (or the open / close fee previews) for the final
   * per-market amounts.
   *
   * `getSolverInfo` always returns the list (`[]` when the solver publishes
   * none). Solver info pre-filled into another action **without** this field
   * counts as "list not supplied": that action reads `/info` for it.
   */
  swapGasFees?: EnigmaSwapGasFee[];
}

/** Parameters for {@link getSolverInfo}. */
export type GetSolverInfoParameters = Compute<
  ReadSolverParameter & {
    /** Cancel this request without changing the shared SDK transport. */
    signal?: AbortSignal;
  }
>;

/** Return type of {@link getSolverInfo}. */
export type GetSolverInfoReturnType = EnigmaSolverInfo;

/**
 * Fetch the solver's general information via the Enigma-only `/info` endpoint.
 *
 * @param config - The SDK config.
 * @param parameters - Optional chain/solver.
 * @returns Base static fees, per-chain swap gas fees and optional validated timelock capability ({@link EnigmaSolverInfo}).
 * @throws {SymmError} `UNSUPPORTED_BY_SOLVER` when the resolved solver is not an `enigma` solver.
 * @throws {SymmApiError} when the API request fails.
 */
export async function getSolverInfo(
  config: Config,
  parameters: GetSolverInfoParameters = {},
): Promise<GetSolverInfoReturnType> {
  const solver = config.getSolver({ chainId: parameters.chainId, solverId: parameters.solverId });
  assertSolverKind(solver, "enigma", "getSolverInfo");
  try {
    const response = await getInfo({
      baseURL: solver.url,
      ...(parameters.signal ? { signal: parameters.signal } : {}),
    });
    const minimum =
      "min_instant_open_collateral_usd" in response.data ? response.data.min_instant_open_collateral_usd : undefined;
    const timelockApproval = parseTimelockInfo(response.data, config.getChainConfig(parameters.chainId));
    return {
      ...(typeof minimum === "string" ? { minInstantOpenCollateralUsd: minimum } : {}),
      ...(timelockApproval ? { timelockApproval } : {}),
      staticSolverFeeOpen: response.data.static_solver_fee_open,
      staticSolverFeeClose: response.data.static_solver_fee_close,
      swapGasFees: toSwapGasFees(response.data.swap_gas_fees),
    };
  } catch (err) {
    if (err instanceof SymmError) throw err;
    if (isAxiosError(err)) {
      throw SymmApiError.fromAxios(err, { code: "FETCH_SOLVER_INFO_FAILED", baseURL: solver.url });
    }
    throw new SymmError(
      "api",
      "FETCH_SOLVER_INFO_FAILED",
      `Failed to fetch solver info: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err instanceof Error ? err : undefined },
    );
  }
}

/**
 * Normalize the wire `swap_gas_fees` rows. A row without a numeric `chain_id`
 * names no chain and is dropped. A row that names a chain but carries no usable
 * amount is kept with an empty `fee`, so pricing a market on that chain fails
 * loudly instead of silently adding nothing.
 */
function toSwapGasFees(rows: readonly ApiSwapGasFeeInfo[] | undefined): EnigmaSwapGasFee[] {
  return (rows ?? []).flatMap((row) =>
    typeof row.chain_id === "number"
      ? [{ chainId: row.chain_id, fee: typeof row.fee === "string" ? row.fee : "" }]
      : [],
  );
}
