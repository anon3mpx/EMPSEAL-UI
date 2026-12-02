import { useContext, useEffect, useRef, useState } from "react";
import { useWalletConnection } from "../../../design-system/hooks/useWalletConnection";
import type { WalletOption } from "../../../design-system/components/WalletModal";
import { chainKindFor, NON_EVM_CHAIN_IDS as IDS } from "@/lib/wallet/chainKind";
import { hasAdaptersFor, loadAdaptersFor, type WalletAdapter } from "@/lib/wallet/adapters";
import type { WalletAction } from "@/lib/wallet/adapters/types";
import type { ChainKind } from "@/lib/wallet/types";
import { addressValidFor, canonicalAddressFor, caip2OfChainId } from "./nonEvm";
import { useSolanaSender } from "./useSolanaSender";
import { allowSameChain } from "./solanaSwap";
import { CrossAppKitContext } from "./crossAppKitSession";

export type WalletSide = "source" | "destination";
export type { WalletAction } from "@/lib/wallet/adapters/types";
export interface CrossWalletAccount {
  chain: string;
  kind: ChainKind;
  address: string;
  providerId: string;
  brand: string;
  actions: readonly WalletAction[];
}
type ConnectResult = "connected" | "rejected" | "failed";
interface Picker {
  wallets: WalletOption[];
  select: (wallet: WalletOption) => void;
  close: () => void;
}
const optionId = (adapter: WalletAdapter) => `native:${adapter.kind}:${adapter.brand.toLowerCase().replace(/\s+/g, "-")}`;
const PHANTOM = "native:solana:phantom";
const rejected = (e: unknown) =>
  (!!e && typeof e === "object" && "code" in e && (e.code === 4001 || e.code === "USER_REJECTED")) ||
  (e instanceof Error && /UserRejected|rejected|denied|cancelled/i.test(`${e.name} ${e.message}`));

export function useCrossWallets(fromChainId: number, toChainId: number) {
  const appKit = useContext(CrossAppKitContext);
  const connection = useWalletConnection({ includeNonEvm: false });
  const evmState = connection.walletState.status === "connected" ? connection.walletState : undefined;
  const evm = appKit ? appKit.evm?.address : evmState?.address;
  const solana = useSolanaSender(fromChainId === IDS.SOL || toChainId === IDS.SOL ? IDS.SOL : fromChainId, undefined, undefined, !appKit);
  const [useInjectedSolana, setUseInjectedSolana] = useState(false);
  const [native, setNative] = useState<Record<string, { account: CrossWalletAccount; adapter: WalletAdapter }>>({});
  const [manual, setAddresses] = useState<Record<string, string>>({});
  const [picker, setPicker] = useState<Picker>();
  const [error, setError] = useState<string>();
  const opening = useRef(false);
  const closePicker = useRef<() => void>();
  useEffect(() => () => closePicker.current?.(), []);
  const chainId = (side: WalletSide) => side === "source" ? fromChainId : toChainId;
  const manualKey = (side: WalletSide) => `${side}:${caip2OfChainId(chainId(side))}`;
  const sourceManual = manual[manualKey("source")] ?? "";
  const recipientManual = manual[manualKey("destination")] ?? "";

  function account(id: number): CrossWalletAccount | undefined {
    const kind = chainKindFor(id), chain = caip2OfChainId(id);
    if (!kind || !chain) return;
    if (kind === "evm") {
      if (appKit) return appKit.evm && connection.supportedChainIds.includes(id)
        ? { ...appKit.evm, chain, kind, actions: ["address", "evm-sign"] } : undefined;
      if (evmState && (!connection.supportedChainIds || connection.supportedChainIds.includes(id))) {
        return { chain, kind, address: evmState.address, providerId: evmState.providerId ?? "evm", brand: evmState.providerName, actions: ["address", "evm-sign"] };
      }
    } else if (kind === "solana") {
      if (appKit && !useInjectedSolana) return appKit.solana && {
        ...appKit.solana, chain, kind, actions: appKit.canSignSolana ? ["address", "solana-sign-only"] : ["address"],
      };
      if (!solana.sender || !addressValidFor(id, solana.sender)) return;
      return {
        chain, kind, address: solana.sender, providerId: PHANTOM, brand: "Phantom",
        actions: solana.wallet.canSign?.() ? ["address", "solana-sign-only"] : ["address"],
      };
    } else {
      return native[chain]?.account;
    }
  }
  const source = account(fromChainId), destination = account(toChainId);
  const sourceAddress = source?.kind === "evm" ? source.address : canonicalAddressFor(fromChainId, sourceManual) || source?.address;
  const recipient = allowSameChain(fromChainId, toChainId)
    ? sourceAddress
    : canonicalAddressFor(toChainId, recipientManual) || destination?.address;
  const solanaWallet = source?.actions.includes("solana-sign-only")
    ? (appKit && !useInjectedSolana ? appKit.solanaWallet : solana.wallet) : undefined;

  async function connect(side: WalletSide, providerId?: string): Promise<ConnectResult> {
    if (opening.current) return "rejected";
    opening.current = true;
    setError(undefined);
    const id = chainId(side), chain = caip2OfChainId(id), kind = chainKindFor(id);
    try {
      if (!kind || !chain) throw new Error("This chain does not have a wallet connector. Paste an address instead.");
      if (appKit && (kind === "evm" || kind === "solana")) {
        if (kind === "solana" && providerId === PHANTOM) {
          // Direct Phantom is an explicit fallback; no prompt for a second wallet after AppKit connects.
          await solana.connect();
          setUseInjectedSolana(true);
        } else {
          if (!await appKit.connect(kind === "evm" ? "eip155" : "solana", id)) return "rejected";
          if (kind === "solana") setUseInjectedSolana(false);
        }
        if (side === "source") setManual(side, "");
        return "connected";
      }
      const adapters = kind === "evm" ? [] : await loadAdaptersFor(kind);
      const options = kind === "evm" ? connection.walletOptions : adapters.map((a): WalletOption => ({
        id: optionId(a), name: a.brand, installed: a.isInstalled(),
        ...(kind === "xrp" || kind === "ada" ? { kind } : {}),
        description: a.kind === "solana" && solana.wallet.canSign?.() ? "Solana address and signing" : "Address connection",
      }));
      if (!options.length) throw new Error("No wallet connector is available for this chain. Paste an address instead.");
      const picked = providerId ?? await new Promise<string | undefined>((resolve) => {
        const finish = (id?: string) => { closePicker.current = undefined; setPicker(undefined); resolve(id); };
        closePicker.current = () => finish();
        setPicker({ wallets: options, select: (w) => finish(w.id), close: closePicker.current });
      });
      if (!picked) return "rejected";
      if (kind === "evm") {
        await connection.connectEvm(picked, id);
      } else {
        const adapter = adapters.find((a) => optionId(a) === picked);
        if (!adapter) throw new Error("This wallet does not support the selected chain.");
        if (!adapter.isInstalled()) throw new Error(`Install ${adapter.brand} (${adapter.installUrl}) or paste an address.`);
        if (kind === "solana") {
          await solana.connect();
        } else {
          const { address, actions = ["address"] } = await adapter.connect();
          if (!addressValidFor(id, address)) throw new Error(`${adapter.brand} returned an invalid address.`);
          const connected: CrossWalletAccount = { chain, kind, address: canonicalAddressFor(id, address), providerId: picked, brand: adapter.brand, actions };
          setNative((prev) => ({ ...prev, [chain]: { account: connected, adapter } }));
        }
        if (side === "source") setManual(side, "");
      }
      return "connected";
    } catch (e) {
      if (rejected(e)) return "rejected";
      setError(e instanceof Error ? e.message : "Wallet connection failed.");
      return "failed";
    } finally {
      opening.current = false;
    }
  }
  function setManual(side: WalletSide, value: string) {
    setAddresses((prev) => ({ ...prev, [manualKey(side)]: value }));
  }
  function disconnect(side: WalletSide) {
    const id = chainId(side), chain = caip2OfChainId(id);
    if (!chain) return;
    const kind = chainKindFor(id);
    if (appKit && (kind === "evm" || kind === "solana")) {
      const disconnectWallet = async () => {
        if (kind === "solana" && useInjectedSolana) {
          await solana.disconnect();
          setUseInjectedSolana(false);
          if (!appKit.solana) return;
        }
        await appKit.disconnect(kind === "evm" ? "eip155" : "solana");
      };
      void disconnectWallet().catch(() => setError("Wallet disconnect failed."));
      return;
    }
    if (kind === "evm") { connection.disconnect(); return; }
    const adapter = native[chain]?.adapter;
    const done = kind === "solana" && solana.sender ? solana.disconnect() : adapter?.disconnect?.();
    void done?.catch(() => setError("Wallet disconnect failed."));
    setNative((prev) => { const next = { ...prev }; delete next[chain]; return next; });
  }
  return {
    evm, source, destination, sourceAddress, recipient, connect, setManual,
    useConnectedRecipient: () => setManual("destination", ""), disconnect,
    recipientManual, picker, error,
    canConnect: (side: WalletSide) => { const kind = chainKindFor(chainId(side)); return kind === "evm" || (!!kind && hasAdaptersFor(kind)); },
    solanaWallet,
    connectInjectedPhantom: appKit && fromChainId === IDS.SOL && !solanaWallet && solana.wallet.canSign?.()
      ? () => connect("source", PHANTOM) : undefined,
  };
}

// This is only the form-facing slice; no connector or signer internals belong in the fields.
export interface CrossAddressState {
  source?: CrossWalletAccount;
  destination?: CrossWalletAccount;
  sourceAddress?: string;
  recipient?: string;
  recipientManual: string;
  setManual(side: WalletSide, address: string): void;
  useConnectedRecipient(): void;
  canConnect(side: WalletSide): boolean;
  connect(side: WalletSide): Promise<ConnectResult>;
  connectInjectedPhantom?(): Promise<ConnectResult>;
}
