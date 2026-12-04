import { isNonEvmChain, NON_EVM_CHAIN_IDS } from "@/lib/wallet/chainKind";

/**
 * Format-valid stand-in addresses, so routes can be priced before a wallet
 * connects. A quote made with one is indicative only: it never reaches review
 * or commit, and connecting a wallet requotes with the real address.
 *
 * Families without a stand-in (Bitcoin, Litecoin, Cosmos, ...) have address
 * formats with checksums tied to real keys; those routes wait for an address.
 */
// Deterministic nothing-up-my-sleeve EOA: last 20 bytes of keccak256("empx-v2-indicative-quote-placeholder-v1").
// Avoids burn/vanity addresses (0x1111..., 0x...dEaD) that provider compliance screeners (e.g. deBridge) block.
const EVM_STAND_IN = "0x2885aeA8677d8B28C8C75bC8b9A36Ff5e313719b";
// The System Program id: valid base58, 32 bytes, owned by no user.
const SOLANA_STAND_IN = "11111111111111111111111111111111";

export function placeholderAddressFor(chainId: number | undefined): string | undefined {
  if (chainId === undefined) return undefined;
  if (chainId === NON_EVM_CHAIN_IDS.SOL) return SOLANA_STAND_IN;
  return isNonEvmChain(chainId) ? undefined : EVM_STAND_IN;
}
