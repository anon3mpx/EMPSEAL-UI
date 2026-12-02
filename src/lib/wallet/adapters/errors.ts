import type { WalletAdapterError } from "./types";

export function walletError(code: WalletAdapterError["code"], message: string, cause?: unknown): WalletAdapterError {
  return Object.assign(new Error(message), { code, cause });
}
