// ─── Wallet adapter types ────────────────────────────────────────────────────
//
// Shared shape for non-EVM destination wallet adapters.  Each adapter
// connects to ONE wallet brand (e.g. Phantom, Unisat, TronLink) and
// returns the user's address.
//
// Adapters are lazy-loaded — the implementation modules are only fetched
// when the user actually clicks "Connect <Wallet>" for that chain kind.
// This keeps the main bundle ~0 KB for the adapter surface.
//
import type { ChainKind } from "../types";

export type WalletAction = "address" | "evm-sign" | "solana-sign-only" | "bitcoin-psbt" | "memo-deposit";
export type BitcoinDepositProviderName = "unisat" | "phantom" | "xverse";

export interface WalletAdapterError extends Error {
  code:
    | "NOT_INSTALLED"
    | "USER_REJECTED"
    | "ALREADY_CONNECTED"
    | "WRONG_NETWORK"
    | "UNKNOWN";
}

export interface ConnectResult {
  /** The address the user authorized this dApp to read.  Already validated by adapter. */
  address: string;
  /** Optional public-key string (different from address on some chains; e.g. Solana). */
  publicKey?: string;
  /** UTXO signing address family when a BTC/LTC wallet exposes it. */
  addressType?: "p2wpkh" | "p2tr";
  /** Actions verified for this connection; omitted means address-only. */
  actions?: readonly WalletAction[];
}

export interface WalletAdapter {
  /** The address-format family this adapter serves. */
  kind: ChainKind;
  /** Wallet brand name shown in UI ("Phantom", "Unisat", "TronLink", ...). */
  brand: string;
  /** Whether the wallet's browser extension / mobile API is detected. */
  isInstalled(): boolean;
  /** URL where the user can install this wallet — shown in fallback UI when not installed. */
  installUrl: string;
  /** Optional icon URL (CDN-hosted or embedded data URI).  Falls back to letter pill in UI. */
  iconUrl?: string;
  /** An installed connector that can sign a deposit PSBT from this address type. */
  bitcoinDeposit?: { providerName: BitcoinDepositProviderName; supports(sourceAddress: string): boolean };
  /**
   * Request the user to authorize this dApp + return their address.
   * Throws WalletAdapterError on failure.  Caller should toast / display
   * the message; do NOT log secrets.
   */
  connect(): Promise<ConnectResult>;
  /** Best-effort disconnect.  Not all wallets support this; safe to no-op. */
  disconnect?(): Promise<void>;
}
