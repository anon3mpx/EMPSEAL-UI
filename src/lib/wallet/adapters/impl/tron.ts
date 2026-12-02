// ─── Tron wallet adapter: TronLink ───────────────────────────────────────────
//
// TronLink injects two globals:
//   window.tronLink — the extension provider, exposes request() API
//   window.tronWeb  — a TronWeb instance, populated AFTER successful auth
//
// Connection flow (modern TronLink, post-2022):
//   const res = await window.tronLink.request({ method: 'tron_requestAccounts' });
//     res.code === 200  → connected (or already-authorized)
//     res.code === 4000 → already authorized (no popup needed)
//     res.code === 4001 → user rejected
//   Then read window.tronWeb.defaultAddress.base58
//
// We accept both 200 and 4000 as success.  We don't auto-switch network;
// if user is on Shasta testnet, their address might (uncommon) start with a
// non-T character — Tron validator catches that.

import type { WalletAdapter, ConnectResult, WalletAdapterError } from "../types";

function wrapError(
  code: WalletAdapterError["code"],
  message: string,
  cause?: unknown,
): WalletAdapterError {
  const err = new Error(message) as WalletAdapterError;
  err.code = code;
  if (cause !== undefined) {
    (err as unknown as { cause?: unknown }).cause = cause;
  }
  return err;
}

export interface TronTransfer {
  txID: string;
  raw_data_hex: string;
  signature?: string[];
  raw_data: {
    expiration: number;
    data?: string;
    contract: { type: string; parameter?: { value?: { owner_address?: string; to_address?: string; amount?: number } } }[];
  };
}
interface TronMemoWeb {
  defaultAddress: { base58: string };
  transactionBuilder: {
    sendTrx(to: string, sun: number, from: string): Promise<TronTransfer>;
    addUpdateData(transaction: TronTransfer, memo: string, format: "hex"): Promise<TronTransfer>;
  };
  utils: { transaction: { txCheck(transaction: TronTransfer): boolean } };
  trx: {
    getBlock(height: number): Promise<{ blockID: string }>;
    sign(transaction: TronTransfer): Promise<TronTransfer>;
    sendRawTransaction(transaction: TronTransfer): Promise<{ result: boolean; txid?: string; transaction?: { txID: string } }>;
  };
}
function modernTron() {
  if (typeof window === "undefined") return;
  const provider = (window as unknown as { tron?: { isTronLink?: boolean; request?: (args: { method: string }) => Promise<unknown>; tronWeb?: TronMemoWeb | false } }).tron;
  return provider?.isTronLink === true ? provider : undefined;
}
export function tronMemoProvider() {
  // docs.tronlink.org/dapp/transfer: use the authorized window.tron.tronWeb only.
  // Legacy injectors without the documented memo and transaction checks stay address-only.
  const web = modernTron()?.tronWeb;
  return web && web.defaultAddress?.base58 && typeof web.transactionBuilder?.sendTrx === "function" &&
    typeof web.transactionBuilder.addUpdateData === "function" && typeof web.utils?.transaction?.txCheck === "function" &&
    typeof web.trx?.getBlock === "function" && typeof web.trx.sign === "function" && typeof web.trx.sendRawTransaction === "function" ? web : undefined;
}

interface TronLinkResponse {
  code: number;
  message?: string;
}
interface TronLinkProvider {
  request(args: { method: string; params?: unknown }): Promise<TronLinkResponse>;
}
interface TronWebInstance {
  defaultAddress?: {
    base58?: string;
    hex?: string;
  };
  ready?: boolean;
}
interface TronWindow {
  tronLink?: TronLinkProvider;
  tronWeb?: TronWebInstance;
}

function getTronLink(): TronLinkProvider | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as TronWindow).tronLink ?? null;
}

function getTronWeb(): TronWebInstance | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as TronWindow).tronWeb ?? null;
}

const tronLinkAdapter: WalletAdapter = {
  kind: "tron",
  brand: "TronLink",
  installUrl: "https://www.tronlink.org/dlDetails/",
  isInstalled() {
    return typeof modernTron()?.request === "function" || getTronLink() !== null;
  },
  async connect(): Promise<ConnectResult> {
    const modern = modernTron();
    if (modern?.request) {
      let accounts: unknown;
      try { accounts = await modern.request({ method: "eth_requestAccounts" }); } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === 4001)
          throw wrapError("USER_REJECTED", "Connection cancelled");
        throw error;
      }
      // docs.tronlink.org/dapp/getting-started: the request resolves with the approved address, while
      // window.tron.tronWeb can stay false until TronLink finishes authorising this origin.
      const approved = Array.isArray(accounts) && typeof accounts[0] === "string" ? accounts[0] : undefined;
      const address = approved || (modern.tronWeb && modern.tronWeb.defaultAddress?.base58);
      if (!address) throw wrapError("UNKNOWN", "TronLink did not expose an authorized address.");
      return { address, actions: tronMemoProvider() ? ["address", "memo-deposit"] : ["address"] };
    }
    const provider = getTronLink();
    if (!provider) {
      throw wrapError(
        "NOT_INSTALLED",
        "TronLink isn't installed.  Install from tronlink.org and reload.",
      );
    }

    try {
      const res = await provider.request({ method: "tron_requestAccounts" });
      // 200 = freshly authorised; 4000 = already authorised in a prior session.
      if (res.code !== 200 && res.code !== 4000) {
        if (res.code === 4001) {
          throw wrapError("USER_REJECTED", "Connection cancelled");
        }
        throw wrapError("UNKNOWN", res.message || `TronLink returned code ${res.code}`);
      }

      const tronWeb = getTronWeb();
      const address = tronWeb?.defaultAddress?.base58;
      if (!address) {
        throw wrapError(
          "UNKNOWN",
          "TronLink connected but did not expose an address.  Ensure your TronLink account is unlocked.",
        );
      }
      return { address };
    } catch (err: unknown) {
      const code = (err as WalletAdapterError).code;
      if (code) throw err; // already wrapped
      const e = err as { code?: number; message?: string };
      const msg = e?.message ?? String(err);
      if (e?.code === 4001 || /rejected|denied|cancel/i.test(msg)) {
        throw wrapError("USER_REJECTED", "Connection cancelled");
      }
      throw wrapError("UNKNOWN", msg, err);
    }
  },
};

export const adapters: WalletAdapter[] = [tronLinkAdapter];
