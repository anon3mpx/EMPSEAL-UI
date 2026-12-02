import "./coinbaseTelemetry";
import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import {
  rainbowWallet,
  metaMaskWallet,
  coinbaseWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { walletConnectProjectId } from "./walletConnectProjectId";
import { walletChains } from "./chains";
import { walletTransports } from "./walletTransports";

// Wallet configuration for swap
const swapConnectors = connectorsForWallets(
  [
    {
      groupName: "Suggested",
      wallets: [
        metaMaskWallet,
        rainbowWallet,
        coinbaseWallet,
        walletConnectWallet,
      ],
    },
  ],
  { appName: "RainbowKit Swap", projectId: walletConnectProjectId },
);

export const config = getDefaultConfig({
  appName: "Empseal Swap",
  projectId: walletConnectProjectId,
  chains: walletChains,
  transports: walletTransports,
  ssr: true,
  connectors: swapConnectors,
} as any);
