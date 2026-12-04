import { NON_EVM_CHAIN_IDS } from "@/lib/wallet/chainKind";
import type { WireStep } from "./types";

const SOLANA_RPC_RAILS = new Set(["cctp-from-solana", "thorchain", "maya", "garden", "hyperlane"]);

/** Same-chain execution is supported only for swaps on Solana; EVM behavior is unchanged. */
export function allowSameChain(fromChainId: number, toChainId: number): boolean {
  return fromChainId === NON_EVM_CHAIN_IDS.SOL && toChainId === NON_EVM_CHAIN_IDS.SOL;
}

/** Bind each supported Solana rail (and optional `sol-source-*` Jupiter source-swap step) to its committed server submission mechanism. */
export function solanaSubmissionMatches(
  rail: string,
  submitVia: Extract<WireStep, { type: "native_tx" }>["submitVia"] | undefined,
  stepId?: string,
): boolean {
  if (stepId?.startsWith("sol-source-")) {
    return submitVia?.kind === "jupiter-execute" && typeof submitVia.requestId === "string" && submitVia.requestId.trim().length > 0;
  }
  if (SOLANA_RPC_RAILS.has(rail)) return submitVia?.kind === "rpc";
  return rail === "jupiter" && submitVia?.kind === "jupiter-execute" && typeof submitVia.requestId === "string" && submitVia.requestId.trim().length > 0;
}
