import DestinationAddressInput from "../../../components/DestinationAddressInput";
import type { ReactNode } from "react";
import { Disclosure, wk } from "../../../design-system/widgetKit";
import { chainKindFor, isNonEvmChain } from "@/lib/wallet/chainKind";
import { allowSameChain } from "./solanaSwap";
import type { CrossAddressState } from "./useCrossWallets";

interface AddressFieldsProps {
  fromChain: { id: number; name: string };
  toChain: { id: number; name: string };
  wallets: CrossAddressState;
}

/** Outlined like the quote row's Refresh button, so a wallet action reads as a control, not as text. */
function WalletAction({ onClick, accent, children }: { onClick: () => void; accent?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        display: "inline-flex", alignItems: "center", gap: 7, marginTop: 10, padding: "8px 12px", borderRadius: 3,
        background: accent ? "rgba(var(--widget-primary-rgb, 255, 138, 0), .06)" : "transparent",
        border: `1px solid ${accent ? "rgba(var(--widget-primary-rgb, 255, 138, 0), .45)" : wk.borderStrong}`,
        color: accent ? wk.orange : wk.t2, cursor: "pointer", fontFamily: "Inter, sans-serif",
        fontSize: 10, fontWeight: 600, letterSpacing: "0.1em", textTransform: "uppercase",
      }}
    >
      <svg aria-hidden viewBox="0 0 24 24" style={{ width: 13, height: 13, stroke: "currentColor", fill: "none", strokeWidth: 1.7 }}>
        <path d="M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2" />
        <path d="M3 6v12a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-3" />
      </svg>
      {children}
    </button>
  );
}

export default function V2AddressFields({ fromChain, toChain, wallets }: AddressFieldsProps) {
  const solana = chainKindFor(fromChain.id) === "solana";
  // Same family (EVM to EVM): the recipient defaults to the sender, so the field
  // stays folded even before a wallet connects. Cross-family needs it typed.
  const sameFamily = chainKindFor(fromChain.id) === chainKindFor(toChain.id);
  const explicit = isNonEvmChain(toChain.id) || (!sameFamily && !wallets.destination);
  const recipient = (
    <>
      <DestinationAddressInput
        id="cross-v2-recipient"
        chainKind={chainKindFor(toChain.id)!}
        chainLabel={toChain.name}
        value={explicit ? wallets.recipientManual || wallets.recipient || "" : wallets.recipientManual}
        onChange={(v: string) => wallets.setManual("destination", v)}
        label={explicit ? `Recipient on ${toChain.name} (required)` : "Recipient (defaults to your wallet)"}
        required={explicit}
        showWalletConnect={false}
      />
      {/* EVM to EVM: the one wallet that signs on the source also receives, so no second connect. */}
      {!sameFamily && !wallets.destination && wallets.canConnect("destination") && (
        <WalletAction accent onClick={() => void wallets.connect("destination")}>Connect {toChain.name} wallet</WalletAction>
      )}
      {wallets.destination && wallets.recipientManual && (
        <WalletAction onClick={wallets.useConnectedRecipient}>Use my connected wallet</WalletAction>
      )}
    </>
  );
  return (
    <>
      {isNonEvmChain(fromChain.id) && (solana && wallets.source && wallets.source.address === wallets.sourceAddress ? (
        <p style={{ fontSize: 12, overflowWrap: "anywhere" }}>Solana sender: {wallets.sourceAddress}</p>
      ) : (
        <DestinationAddressInput
          id="cross-v2-source-address"
          chainKind={chainKindFor(fromChain.id)!}
          chainLabel={fromChain.name}
          value={wallets.sourceAddress ?? ""}
          onChange={(v: string) => wallets.setManual("source", v)}
          label={solana ? "Your Solana address (shows offers; connect a wallet to sign)" : `Your ${fromChain.name} address (refunds go here)`}
          required
          showWalletConnect={false}
        />
      ))}
      {isNonEvmChain(fromChain.id) && !wallets.source && wallets.canConnect("source") && (
        <WalletAction accent onClick={() => void wallets.connect("source")}>Connect {fromChain.name} wallet</WalletAction>
      )}
      {wallets.connectInjectedPhantom && (
        <WalletAction onClick={() => void wallets.connectInjectedPhantom?.()}>Connect Phantom directly</WalletAction>
      )}
      {allowSameChain(fromChain.id, toChain.id) ? (
        <p style={{ fontSize: 12 }}>Swap output returns to your connected Solana wallet.</p>
      ) : explicit ? recipient : (
        <Disclosure label={wallets.recipientManual ? "Recipient · another address" : "Send to another address"}>{recipient}</Disclosure>
      )}
    </>
  );
}
