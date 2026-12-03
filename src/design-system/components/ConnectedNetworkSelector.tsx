// ─── ConnectedNetworkSelector — navbar chain control, wallet chain only ─────
// Shows the chain the wallet is actually on. Before a wallet connects there
// is no network to show, so it renders nothing.

import type { V2WalletState } from "../hooks/useWalletConnection";
import ChainLogo from "./ChainLogo";
import NetworkSelector from "./NetworkSelector";

interface ConnectedNetworkSelectorProps {
  walletState: V2WalletState;
  onClick?: () => void;
}

export default function ConnectedNetworkSelector({ walletState, onClick }: ConnectedNetworkSelectorProps) {
  if (walletState.status !== "connected") return null;
  const { chain } = walletState;
  return (
    <NetworkSelector
      name={chain.name}
      color={chain.color}
      logo={<ChainLogo chainId={chain.id} symbol={chain.name.slice(0, 3).toUpperCase()} bg={chain.color} size={14} />}
      onClick={onClick ?? (() => undefined)}
    />
  );
}
