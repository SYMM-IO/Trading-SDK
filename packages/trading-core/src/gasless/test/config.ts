import type { Address, PublicClient } from "viem";
import { vi, type Mock } from "vitest";
import { SymmioSupportedChainId } from "../../core/chains";
import type { SymmioGaslessConfig } from "../../core/chains/types";
import { createConfig, type Config } from "../../core/config";
import type { DeepPartial } from "../../shared/types/properties";

/**
 * Deterministic gasless block used across gasless tests: the staging gateway
 * origin and its multi-wallet GaslessLayer, under a neutral test instance key.
 * The partner `apiKey` exercises the keyed path; anonymous access is covered by
 * tests that drop it. The status stream is off so status reads poll: the
 * Arbitrum registry entry enables it, and streaming tests opt back in.
 */
export const TEST_GASLESS: SymmioGaslessConfig = {
  url: "https://gaslessq-staging.symmio.foundation",
  protocolInstance: "arbitrum-42161-test",
  gaslessLayerAddress: "0x386EF97D913acf02B3C9452da4Cd4aaEc82eFBca",
  apiKey: "test-key",
  statusStream: { enabled: false },
};

/** Chain every gasless test targets (the only 0.8.6 chain in the registry). */
export const GASLESS_TEST_CHAIN = SymmioSupportedChainId.ARBITRUM;

/**
 * Build a config whose Arbitrum chain carries a gasless block, plus a stubbed
 * public client for the contract reads gasless actions perform.
 *
 * @internal test helper — not exported from the package.
 */
export function gaslessTestConfig(overrides?: DeepPartial<SymmioGaslessConfig>): {
  config: Config;
  readContract: Mock;
  getTransactionReceipt: Mock;
} {
  const readContract = vi.fn();
  /** Finds every receipt by default: this RPC is caught up unless a test says otherwise. */
  const getTransactionReceipt = vi.fn(async ({ hash }) => ({
    status: "success",
    transactionHash: hash,
    blockNumber: 40n,
  }));
  const publicClient = { readContract, getTransactionReceipt } as unknown as PublicClient;

  const config = createConfig({
    getClient: () => publicClient,
    /**
     * A default chain without a gasless block, so a test that drops `chainId`
     * throws instead of silently resolving the gasless chain.
     */
    defaultChainId: SymmioSupportedChainId.BASE,
    symmioConfig: {
      [GASLESS_TEST_CHAIN]: {
        addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
        gasless: { ...TEST_GASLESS, ...(overrides as Partial<SymmioGaslessConfig>) },
      },
    },
  });

  return { config, readContract, getTransactionReceipt };
}

/** Deterministic signature the stub wallet returns for EIP-712 prompts. */
export const TEST_GASLESS_SIGNATURE = `0x${"ab".repeat(65)}` as const;
/** Deterministic hash the stub wallet returns for writeContract calls. */
export const TEST_GASLESS_TX_HASH = `0x${"cd".repeat(32)}` as const;
/** The stub wallet's EOA. */
export const TEST_GASLESS_SIGNER = "0x1111111111111111111111111111111111111111" as const;

/** Options for {@link gaslessWriteTestConfig}. */
export interface GaslessWriteTestConfigOptions {
  /**
   * Opt-in signer routing: maps a write's `from` hint to the EOA the returned
   * wallet client signs as. Omitted (the default), `getWalletClient` ignores its
   * arguments entirely and always signs as {@link TEST_GASLESS_SIGNER} — which
   * is why a test that needs to observe the `from` → signer seam (session keys,
   * delegation pre-flight) must opt in. A `from` with no entry, and a write with
   * no `from` at all, still get the {@link TEST_GASLESS_SIGNER} client.
   *
   * Every client shares the one `writeContract` / `signTypedData` spy, so call
   * counts stay observable across signers.
   */
  signersByFrom?: Readonly<Record<Address, Address>>;
  /**
   * Signers whose wallet client holds a viem `local` account — an in-memory
   * key such as a session key — instead of the default `json-rpc` one.
   */
  localSigners?: readonly Address[];
}

/**
 * Like {@link gaslessTestConfig}, but with a stub wallet client so dispatcher
 * and write-seam tests can sign and (when falling back) submit transactions.
 *
 * @internal test helper — not exported from the package.
 */
export function gaslessWriteTestConfig(
  overrides?: DeepPartial<SymmioGaslessConfig>,
  options?: GaslessWriteTestConfigOptions,
): {
  config: Config;
  readContract: Mock;
  writeContract: Mock;
  signTypedData: Mock;
  getBlock: Mock;
  getTransactionReceipt: Mock;
} {
  const readContract = vi.fn();
  const getBlock = vi.fn().mockResolvedValue({ timestamp: 2_000_000_000n });
  /** Finds every receipt by default: this RPC is caught up unless a test says otherwise. */
  const getTransactionReceipt = vi.fn(async ({ hash }) => ({
    status: "success",
    transactionHash: hash,
    blockNumber: 40n,
  }));
  const writeContract = vi.fn().mockResolvedValue(TEST_GASLESS_TX_HASH);
  const signTypedData = vi.fn().mockResolvedValue(TEST_GASLESS_SIGNATURE);
  const publicClient = { readContract, getBlock, getTransactionReceipt } as unknown as import("viem").PublicClient;
  const clientFor = (signer: Address) =>
    ({
      account: {
        address: signer,
        type: options?.localSigners?.some((local) => local.toLowerCase() === signer.toLowerCase())
          ? "local"
          : "json-rpc",
      },
      chain: { id: GASLESS_TEST_CHAIN },
      writeContract,
      signTypedData,
    }) as unknown as import("../../core/config").SymmioWalletClient;
  const walletClient = clientFor(TEST_GASLESS_SIGNER);

  const config = createConfig({
    getClient: () => publicClient,
    getWalletClient: async ({ from }) => {
      const signer = from ? options?.signersByFrom?.[from] : undefined;
      return signer ? clientFor(signer) : walletClient;
    },
    defaultChainId: GASLESS_TEST_CHAIN,
    simulateBeforeWrite: false,
    symmioConfig: {
      [GASLESS_TEST_CHAIN]: {
        addresses: { affiliatesAddress: "0x000000000000000000000000000000000000aFF1" },
        gasless: { ...TEST_GASLESS, ...(overrides as Partial<SymmioGaslessConfig>) },
      },
    },
  });

  return { config, readContract, writeContract, signTypedData, getBlock, getTransactionReceipt };
}
