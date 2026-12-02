import { address, payments, networks } from "bitcoinjs-lib";
import { hexToBytes } from "viem";
import type { ConnectResult, WalletAdapter } from "../types";
import { walletError } from "../errors";

export interface XverseBtcProvider {
  request(method: string, params: object | null): Promise<unknown>;
}
interface XverseWindow {
  XverseProviders?: { BitcoinProvider?: XverseBtcProvider };
  BitcoinProvider?: XverseBtcProvider;
  btc_providers?: { id: string; methods?: string[] }[];
}

// Sats Connect/WBIP-001: the injected request method returns a JSON-RPC envelope.
// The SDK defaults to XverseProviders.BitcoinProvider, then the legacy BitcoinProvider.
export function xverseProvider() {
  if (typeof window === "undefined") return;
  const w = window as unknown as XverseWindow;
  const modern = w.XverseProviders?.BitcoinProvider;
  const legacy = w.btc_providers?.find((p) => p.id === "BitcoinProvider" && "name" in p && p.name === "Xverse Wallet");
  const provider = modern ?? (legacy ? w.BitcoinProvider : undefined);
  if (typeof provider?.request !== "function") return;
  const canSign = Boolean(w.btc_providers?.some((p) =>
    (modern ? /^(?:XverseProviders|xverseProviders)\.BitcoinProvider$/.test(p.id) : p === legacy) && p.methods?.includes("signPsbt"),
  ));
  return { provider, canSign };
}

export async function xverseRequest(provider: XverseBtcProvider, method: string, params: object | null): Promise<unknown> {
  const response = await provider.request(method, params);
  if (response && typeof response === "object" && "jsonrpc" in response && response.jsonrpc === "2.0") {
    if ("error" in response) {
      const error = response.error;
      if (error && typeof error === "object" && "code" in error && error.code === -32000)
        throw walletError("USER_REJECTED", "Xverse request cancelled.");
      throw walletError("UNKNOWN", `Xverse ${method} failed.`);
    }
    if ("result" in response) return response.result;
  }
  throw walletError("UNKNOWN", `Xverse returned an invalid ${method} response.`);
}

export async function xversePaymentAccount(provider: XverseBtcProvider, connect: boolean): Promise<{ address: string; publicKey?: string }> {
  // wallet_getAccount is a permissioned read, not a second connection prompt.
  const result = await xverseRequest(provider, connect ? "wallet_connect" : "wallet_getAccount",
    connect ? { addresses: ["payment"], network: "Mainnet" } : null) as {
      network?: { bitcoin?: { name?: string } };
      addresses?: { address?: string; publicKey?: string; purpose?: string }[];
    } | undefined;
  if (result?.network?.bitcoin?.name !== "Mainnet") throw walletError("WRONG_NETWORK", "Switch Xverse to Bitcoin mainnet.");
  const payment = Array.isArray(result.addresses) && result.addresses.find((a) => a?.purpose === "payment");
  if (!payment || typeof payment.address !== "string" || !bitcoinScript(payment.address))
    throw walletError("UNKNOWN", "Xverse returned no valid Bitcoin payment address.");
  return { address: payment.address, publicKey: typeof payment.publicKey === "string" ? payment.publicKey : undefined };
}

function bitcoinScript(value: string): Uint8Array | undefined {
  try { return address.toOutputScript(value, networks.bitcoin); } catch { return undefined; }
}

export function xverseRedeemScript(sourceAddress: string, publicKey?: string): Uint8Array | undefined {
  if (!publicKey || !/^(02|03)[a-f\d]{64}$/i.test(publicKey)) return;
  const redeem = payments.p2wpkh({ pubkey: hexToBytes(`0x${publicKey}`) });
  if (payments.p2sh({ redeem }).address === sourceAddress) return redeem.output;
}

const bitcoinDeposit: NonNullable<WalletAdapter["bitcoinDeposit"]> = {
  providerName: "xverse",
  supports(sourceAddress) {
    if (!xverseProvider()?.canSign) return false;
    const script = bitcoinScript(sourceAddress);
    // Xverse documents native SegWit and P2SH-P2WPKH payment addresses, not its ordinals account.
    return !!script && ((script.length === 22 && script[0] === 0 && script[1] === 20) || (script.length === 23 && script[0] === 0xa9));
  },
};

export const xverseAdapter: WalletAdapter = {
  kind: "bitcoin",
  brand: "Xverse",
  installUrl: "https://www.xverse.app/download",
  bitcoinDeposit,
  isInstalled: () => !!xverseProvider(),
  async connect(): Promise<ConnectResult> {
    const active = xverseProvider();
    if (!active) throw walletError("NOT_INSTALLED", "Install Xverse to connect a Bitcoin wallet.");
    const payment = await xversePaymentAccount(active.provider, true);
    const script = bitcoinScript(payment.address)!;
    const wrapped = script[0] === 0xa9;
    const canSign = bitcoinDeposit.supports(payment.address) && (!wrapped || !!xverseRedeemScript(payment.address, payment.publicKey));
    return { ...payment, ...(script.length === 22 && script[0] === 0 ? { addressType: "p2wpkh" as const } : {}),
      actions: canSign ? ["address", "bitcoin-psbt"] : ["address"] };
  },
};
