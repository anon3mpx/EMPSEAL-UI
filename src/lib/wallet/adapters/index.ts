// ─── Wallet adapter registry + lazy loader ───────────────────────────────────
//
// Registry of which ChainKinds have wallet adapters available.  The actual
// adapter implementations live in `impl/<kind>.ts` and are dynamically
// imported on first use — they never reach the main bundle until the
// user clicks "Connect" on that kind's <DestinationAddressInput>.
//
// Adding a new adapter:
//   1. Create `impl/<kind>.ts` exporting `adapters: WalletAdapter[]`
//   2. Add the kind to KINDS_WITH_ADAPTERS below
//   3. Add a case to `loadAdaptersFor()` that dynamic-imports the impl
//
// That's it.  The shared component picks up the new kind automatically.

import type { ChainKind } from "../types";
import type { WalletAdapter } from "./types";

/**
 * Kinds that currently have at least one wallet adapter implementation.
 * Static for fast synchronous checks (e.g. should the "Connect" button
 * render at all?).  Update when new adapter impls land.
 */
const KINDS_WITH_ADAPTERS: ReadonlySet<ChainKind> = new Set<ChainKind>([
  "solana",  // Injected Phantom fallback; V2 AppKit already does Wallet Standard discovery.
  "bitcoin", // UniSat, Phantom BTC, and Xverse Sats Connect.
  "tron",    // TronLink (T5c)
  "cosmos",  // Keplr + Leap (T5d)
  "xrp",     // Crossmark
  "ada",     // CIP-30 payment address only
  // MyDoge's send API does not accept memo/OP_RETURN and its raw signing docs
  // do not establish the route's committed deposit contract. No verified Litecoin
  // connector for memo-bearing deposits either. Both keep manual deposits.
]);

/**
 * Synchronous check: does any wallet adapter exist for this kind?
 * Used by <DestinationAddressInput> to decide whether to render the
 * "Connect" button.  Does NOT do a dynamic import.
 */
export function hasAdaptersFor(kind: ChainKind): boolean {
  return KINDS_WITH_ADAPTERS.has(kind);
}

/**
 * Lazy-load the adapter implementations for a kind.  Returns an array
 * of WalletAdapter instances (typically 1-3 wallets per kind).
 *
 * The dynamic import means the adapter code chunk only ships when the
 * user actually opens a kind's wallet picker.
 *
 * Returns [] for kinds without adapter implementations (caller should
 * gate on hasAdaptersFor() first to avoid hitting this path).
 */
export async function loadAdaptersFor(kind: ChainKind): Promise<WalletAdapter[]> {
  switch (kind) {
    case "solana": {
      const m = await import("./impl/solana");
      return m.adapters;
    }
    case "bitcoin": {
      const m = await import("./impl/bitcoin");
      return m.adapters;
    }
    case "tron": {
      const m = await import("./impl/tron");
      return m.adapters;
    }
    case "cosmos": {
      const m = await import("./impl/cosmos");
      return m.adapters;
    }
    case "xrp": return (await import("./impl/xrp")).adapters;
    case "ada": return (await import("./impl/cardano")).adapters;
    default:
      return [];
  }
}

export type { WalletAdapter, ConnectResult, WalletAdapterError } from "./types";
