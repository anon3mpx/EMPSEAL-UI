// UniSat's documented injected requestAccounts/getAccounts/getNetwork and
// signPsbt/pushPsbt, plus Phantom's deprecated but documented Bitcoin provider
// (requestAccounts/signPSBT). Signing is offered only when these methods exist.
// Xverse uses its own Sats Connect payment account; unverified Sats Connect
// brands must not inherit its signPsbt capability.

import { validateForKind } from "../../validators";
import type { WalletAdapter, ConnectResult } from "../types";
import { walletError } from "../errors";
import { xverseAdapter } from "./xverse";

function connectionError(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  const text = error instanceof Error ? error.message : String(error);
  if (code === 4001 || (typeof code === "undefined" && /rejected|denied|cancel/i.test(text)))
    return walletError("USER_REJECTED", "Connection cancelled.");
  if (code === "WRONG_NETWORK" || code === "UNKNOWN") return error;
  return walletError("UNKNOWN", text, error);
}

// ─── Unisat ─────────────────────────────────────────────────────────────────
interface UnisatProvider {
  requestAccounts(): Promise<string[]>;
  getAccounts?(): Promise<string[]>;
  getNetwork?(): Promise<string>;
  getPublicKey?(): Promise<string>;
  signPsbt?: unknown;
  pushPsbt?: unknown;
}
interface UnisatWindow {
  unisat?: UnisatProvider;
}

function getUnisatProvider(): UnisatProvider | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as UnisatWindow).unisat ?? null;
}

function inferBitcoinAddressType(address: string): "p2wpkh" | "p2tr" | undefined {
  const lower = address.toLowerCase();
  if (lower.startsWith("bc1p")) return "p2tr";
  if (lower.startsWith("bc1q") && lower.length === 42) return "p2wpkh";
  return undefined;
}

const unisatDeposit: NonNullable<WalletAdapter["bitcoinDeposit"]> = {
  providerName: "unisat",
  supports(address) {
    const provider = getUnisatProvider();
    return validateForKind("bitcoin", address).valid && !!inferBitcoinAddressType(address) &&
      typeof provider?.getAccounts === "function" && typeof provider.getNetwork === "function" &&
      typeof provider.signPsbt === "function" && typeof provider.pushPsbt === "function";
  },
};

const unisatAdapter: WalletAdapter = {
  kind: "bitcoin",
  brand: "Unisat",
  installUrl: "https://unisat.io/download",
  bitcoinDeposit: unisatDeposit,
  isInstalled() {
    return getUnisatProvider() !== null;
  },
  async connect(): Promise<ConnectResult> {
    const provider = getUnisatProvider();
    if (!provider) {
      throw walletError("NOT_INSTALLED", "Install UniSat to connect a Bitcoin wallet.");
    }
    try {
      const accounts = await provider.requestAccounts();
      const address = accounts?.[0];
      if (!address) throw walletError("UNKNOWN", "UniSat returned no accounts.");
      const network = await provider.getNetwork?.();
      if (network && !/^(mainnet|livenet)$/i.test(network))
        throw walletError("WRONG_NETWORK", "Switch UniSat to Bitcoin mainnet.");
      if (!validateForKind("bitcoin", address).valid)
        throw walletError("UNKNOWN", "UniSat returned an invalid Bitcoin address.");
      const publicKey = await provider.getPublicKey?.().catch(() => undefined);
      const addressType = inferBitcoinAddressType(address);
      return { address, publicKey, addressType, actions: unisatDeposit.supports(address) ? ["address", "bitcoin-psbt"] : ["address"] };
    } catch (error) {
      throw connectionError(error);
    }
  },
};

// ─── Phantom (BTC support) ──────────────────────────────────────────────────
interface PhantomBitcoinAccount {
  address: string;
  publicKey?: string;
  /** Account purpose — 'payment' is what we want.  'ordinals' addresses
   *  are for inscriptions and should NOT be used as bridge destinations. */
  purpose?: "payment" | "ordinals" | string;
  addressType?: string;
}
interface PhantomBitcoinProvider {
  requestAccounts(): Promise<PhantomBitcoinAccount[]>;
  signPSBT?: unknown;
}
interface PhantomBitcoinWindow {
  phantom?: { bitcoin?: PhantomBitcoinProvider };
}

function getPhantomBtcProvider(): PhantomBitcoinProvider | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as PhantomBitcoinWindow).phantom?.bitcoin ?? null;
}

const phantomDeposit: NonNullable<WalletAdapter["bitcoinDeposit"]> = {
  providerName: "phantom",
  supports: (address) => validateForKind("bitcoin", address).valid && !!inferBitcoinAddressType(address) &&
    typeof getPhantomBtcProvider()?.signPSBT === "function",
};

const phantomBtcAdapter: WalletAdapter = {
  kind: "bitcoin",
  brand: "Phantom",
  installUrl: "https://phantom.app/download",
  bitcoinDeposit: phantomDeposit,
  isInstalled() {
    return getPhantomBtcProvider() !== null;
  },
  async connect(): Promise<ConnectResult> {
    const provider = getPhantomBtcProvider();
    if (!provider) {
      throw walletError("NOT_INSTALLED", "Install Phantom with BTC support to connect a Bitcoin wallet.");
    }
    try {
      const accounts = await provider.requestAccounts();
      const payment = accounts?.find((a) => a.purpose === "payment");
      if (typeof payment?.address !== "string" || !validateForKind("bitcoin", payment.address).valid)
        throw walletError("UNKNOWN", "Phantom returned no valid Bitcoin payment account.");
      return {
        address: payment.address,
        publicKey: payment.publicKey,
        addressType: inferBitcoinAddressType(payment.address),
        actions: phantomDeposit.supports(payment.address) ? ["address", "bitcoin-psbt"] : ["address"],
      };
    } catch (error) {
      throw connectionError(error);
    }
  },
};

export const adapters: WalletAdapter[] = [unisatAdapter, phantomBtcAdapter, xverseAdapter];
