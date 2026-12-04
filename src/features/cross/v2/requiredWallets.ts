import { chainKindFor } from "@/lib/wallet/chainKind";
import type { ChainKind } from "@/lib/wallet/types";
import { v2ChainById } from "./assets";
import { addressValidFor, caip2OfChainId } from "./nonEvm";
import type { WireStep } from "./types";
import type { CrossAddressState, CrossWalletAccount, WalletAction } from "./useCrossWallets";

interface WalletRequirements {
  fromChainId: number;
  toChainId: number;
  source: ChainKind;
  sourceAction: WalletAction;
  destination: ChainKind;
  destinationAction: "address" | "evm-sign" | "solana-sign-only";
}
type WalletState = Pick<CrossAddressState, "source" | "sourceAddress" | "destination" | "recipient" | "canConnect">;
type NextAction = { kind: "connect-source" | "enter-source" | "connect-destination" | "enter-destination" | "ready"; label: string };

/** Read only checked steps. External deposits need a refund address, not a signing connector. */
export function sourceActionForSteps(steps: readonly Pick<WireStep, "walletMode" | "readiness">[]): WalletAction {
  for (const step of steps) {
    if (step.readiness !== "executable") continue;
    if (step.walletMode === "solana-signer") return "solana-sign-only";
    if (step.walletMode === "evm-signer") return "evm-sign";
  }
  return "address";
}

export function requiredWallets(fromChainId: number, toChainId: number, opts: {
  phase: "quote" | "review";
  sourceAction?: WalletAction;
  destinationSwap: boolean;
}): WalletRequirements {
  const source = chainKindFor(fromChainId), destination = chainKindFor(toChainId);
  if (!source || !destination) throw new Error("Wallet requirements need supported chains.");
  return {
    fromChainId, toChainId, source, destination,
    // Even EVM deposit steps are sent by the EVM executor, not paid externally.
    sourceAction: source === "evm" ? "evm-sign" : (opts.phase === "review" ? opts.sourceAction : undefined) ?? "address",
    destinationAction: opts.destinationSwap ? (destination === "solana" ? "solana-sign-only" : "evm-sign") : "address",
  };
}

function meets(chainId: number, kind: ChainKind, action: WalletAction, address?: string, account?: CrossWalletAccount): boolean {
  if (!address || !addressValidFor(chainId, address)) return false;
  if (action === "address") return true;
  return account?.kind === kind && account.chain === caip2OfChainId(chainId) && account.actions.includes(action)
    && (kind === "evm" ? account.address.toLowerCase() === address.toLowerCase() : account.address === address);
}

export function nextWalletAction(req: WalletRequirements, wallets: WalletState): NextAction {
  if (!meets(req.fromChainId, req.source, req.sourceAction, wallets.sourceAddress, wallets.source)) {
    const name = v2ChainById(req.fromChainId)?.name ?? req.source;
    return wallets.canConnect("source")
      ? { kind: "connect-source", label: `Connect ${name} wallet` }
      : { kind: "enter-source", label: `Enter ${name} address` };
  }
  // Same family and only an address needed: with no recipient typed, funds go to the source wallet.
  const recipient = wallets.recipient
    || (req.source === req.destination && req.destinationAction === "address" ? wallets.sourceAddress : undefined);
  if (!meets(req.toChainId, req.destination, req.destinationAction, recipient, wallets.destination)) {
    const name = v2ChainById(req.toChainId)?.name ?? req.destination;
    return req.destinationAction !== "address" && wallets.canConnect("destination")
      ? { kind: "connect-destination", label: `Connect ${name} wallet` }
      : { kind: "enter-destination", label: `Add recipient on ${name}` };
  }
  return { kind: "ready", label: "Review route" };
}
