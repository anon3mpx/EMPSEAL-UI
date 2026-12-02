import { createContext } from "react";
import type { SolanaWalletPort } from "./solanaWallet";

export type AppKitNamespace = "eip155" | "solana";
export interface AppKitAccount {
  address: string;
  providerId: string;
  brand: string;
}
interface CrossAppKitSession {
  evm?: AppKitAccount;
  solana?: AppKitAccount;
  solanaWallet: SolanaWalletPort;
  canSignSolana: boolean;
  connect(namespace: AppKitNamespace, chainId: number): Promise<boolean>;
  disconnect(namespace: AppKitNamespace): Promise<void>;
}
export const CrossAppKitContext = createContext<CrossAppKitSession | undefined>(undefined);
