import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createAppKit } from "@reown/appkit/react";
import { solana } from "@reown/appkit/networks";
import { SolanaAdapter } from "@reown/appkit-adapter-solana";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { createStorage, WagmiProvider } from "wagmi";
import { baseAccount, coinbaseWallet } from "wagmi/connectors";
import { walletChains } from "../../../Wagmi/chains";
import { coinbasePreference } from "../../../Wagmi/coinbaseTelemetry";
import { walletConnectProjectId as projectId } from "../../../Wagmi/walletConnectProjectId";
import { walletTransports } from "../../../Wagmi/walletTransports";
import { NON_EVM_CHAIN_IDS as IDS } from "@/lib/wallet/chainKind";
import { addressValidFor, caip2OfChainId } from "./nonEvm";
import { CrossAppKitContext } from "./crossAppKitSession";
import type { AppKitAccount, AppKitNamespace } from "./crossAppKitSession";
import { createAppKitSolanaWallet } from "./solanaWallet";

const networks = [...walletChains, solana] as const;
// AppKit's built-in Coinbase and Base Account connectors keep SDK telemetry on; supply our own with it off.
const wagmi = new WagmiAdapter({
  projectId, networks: [...networks], transports: walletTransports,
  connectors: [coinbaseWallet({ appName: "EMPX", preference: coinbasePreference }), baseAccount({ appName: "EMPX", preference: { telemetry: false } })],
  storage: createStorage({ key: "empx.cross-v2", storage: window.localStorage }),
});
const origin = window.location.origin;
const kit = createAppKit({
  projectId, networks: [...networks], adapters: [wagmi, new SolanaAdapter()],
  metadata: { name: "EMPX", description: "EMPX Cross", url: origin, icons: [`${origin}/favicon-32x32.png`] },
  enableReconnect: true, allowUnsupportedChain: false, themeMode: "dark", enableCoinbase: false, enableBaseAccount: false,
  features: { email: false, socials: false, analytics: false, swaps: false, send: false, onramp: false },
});
const queryClient = new QueryClient();
const SOLANA_MAINNET = caip2OfChainId(IDS.SOL);

function accountFor(namespace: AppKitNamespace) {
  const session = kit.getAccount(namespace);
  const address = session?.address;
  if (!session?.isConnected || session.status !== "connected" || !address) return;
  const [ns, reference, caipAddress, extra] = session.caipAddress?.split(":") ?? [];
  const chain = `${ns}:${reference}`;
  if (ns !== namespace || !reference || extra !== undefined || caipAddress !== address) return;
  if (namespace === "solana" ? chain !== SOLANA_MAINNET || !addressValidFor(IDS.SOL, address)
      : !/^[1-9]\d*$/.test(reference) || !/^0x[0-9a-f]{40}$/i.test(address)) return;
  const provider = kit.getProvider<{ id?: string; name?: string }>(namespace);
  const brand = kit.getWalletInfo(namespace)?.name || provider?.name || (namespace === "solana" ? "Solana wallet" : "EVM wallet");
  return { chain, provider, account: { address, providerId: `appkit:${namespace}:${provider?.id || brand}`, brand } satisfies AppKitAccount };
}
const solanaWallet = createAppKitSolanaWallet(() => {
  const current = accountFor("solana");
  return current && { address: current.account.address, provider: kit.getProvider("solana") };
});

type Session = { evm?: AppKitAccount; solana?: AppKitAccount; canSignSolana: boolean };
function snapshot(): Session {
  return { evm: accountFor("eip155")?.account, solana: accountFor("solana")?.account, canSignSolana: solanaWallet.canSign?.() === true };
}
const sameAccount = (a?: AppKitAccount, b?: AppKitAccount) =>
  a === b || (!!a && !!b && a.address === b.address && a.providerId === b.providerId && a.brand === b.brand);
// AppKit emits account and provider events far more often than the account actually changes.
const sameSession = (a: Session, b: Session) =>
  sameAccount(a.evm, b.evm) && sameAccount(a.solana, b.solana) && a.canSignSolana === b.canSignSolana;

function isRejection(error: unknown) {
  return (!!error && typeof error === "object" && "code" in error && (error.code === 4001 || error.code === 5000 || error.code === "USER_REJECTED"))
    || /UserRejected|user (?:rejected|denied|cancelled|canceled)|(?:rejected|denied|cancelled|canceled) by (?:the )?user/i
      .test(error instanceof Error ? `${error.name} ${error.message}` : String(error));
}

/**
 * The WagmiProvider sits in this stateless shell on purpose: for a non-SSR config, wagmi's Hydrate calls
 * reconnect() on every render, so a provider that re-renders on wallet events reconnects in a loop.
 */
export default function CrossV2WalletProvider({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmi.wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <AppKitSession>{children}</AppKitSession>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

function AppKitSession({ children }: { children: ReactNode }) {
  const [session, setSession] = useState(snapshot);
  const pending = useRef<() => void>();
  useEffect(() => {
    const refresh = () => setSession((prev) => { const next = snapshot(); return sameSession(prev, next) ? prev : next; });
    const stop = [kit.subscribeAccount(refresh, "eip155"), kit.subscribeAccount(refresh, "solana"), kit.subscribeProviders(refresh)];
    refresh();
    return () => { stop.forEach((f) => f()); pending.current?.(); };
  }, []);

  function connect(namespace: AppKitNamespace, chainId: number): Promise<boolean> {
    if (pending.current) return Promise.resolve(false);
    const target = caip2OfChainId(chainId);
    const network = namespace === "eip155" ? walletChains.find((chain) => chain.id === chainId) : solana;
    if (!network || !target?.startsWith(`${namespace}:`)) return Promise.reject(new Error("No wallet connection is configured for this network."));
    const initial = accountFor(namespace);
    let sawOpen = kit.getState().open, confirmed = false, switching = false;
    let closeTimer: ReturnType<typeof setTimeout> | undefined;
    return new Promise((resolve, reject) => {
      const stop: (() => void)[] = [];
      const finish = (connected: boolean, error?: unknown) => {
        if (pending.current !== cancel) return;
        pending.current = undefined;
        clearTimeout(closeTimer);
        stop.forEach((f) => f());
        if (kit.getState().open) void kit.close().catch(() => {});
        if (error === undefined || isRejection(error)) resolve(connected);
        else reject(error instanceof Error ? error : new Error("Wallet connection failed."));
      };
      const cancel = () => finish(false);
      const checkAccount = () => {
        if (pending.current !== cancel) return;
        const next = accountFor(namespace);
        if (!next || (!confirmed && initial && next.account.address === initial.account.address && next.provider === initial.provider
            && next.chain === initial.chain && next.account.providerId === initial.account.providerId)) return;
        if (next.chain === target) finish(true);
        else if (namespace === "eip155" && !switching) {
          switching = true;
          // AppKit opens by namespace; an injected EVM wallet may connect on a different chain first.
          void kit.switchNetwork(network, { throwOnFailure: true }).then(() => {
            if (accountFor(namespace)?.chain === target) finish(true);
            else finish(false, new Error("The wallet did not switch to the requested network."));
          }, (error: unknown) => finish(false, error));
        }
      };
      pending.current = cancel;
      stop.push(kit.subscribeAccount(checkAccount, namespace), kit.subscribeProviders(checkAccount), kit.subscribeState(() => {
        if (kit.getState().open) { sawOpen = true; clearTimeout(closeTimer); }
        else if (sawOpen) {
          // Account and modal subscriptions can run in either order when a wallet connects.
          clearTimeout(closeTimer);
          closeTimer = setTimeout(() => { checkAccount(); if (!switching) cancel(); }, 0);
        }
      }), kit.subscribeEvents(({ data }) => {
        if (data.event === "CONNECT_SUCCESS" && !data.properties.reconnect) { confirmed = true; checkAccount(); }
        else if (data.event === "USER_REJECTED") cancel();
        else if (data.event === "CONNECT_ERROR") finish(false, new Error(data.properties.message || "Wallet connection failed."));
      }));
      void kit.open({ view: "Connect", namespace }).then(() => {
        if (pending.current !== cancel) {
          if (!pending.current && kit.getState().open) void kit.close().catch(() => {});
          return;
        }
        sawOpen ||= kit.getState().open;
        checkAccount();
      }, (error: unknown) => finish(false, error));
    });
  }

  return (
    <CrossAppKitContext.Provider value={{ ...session, solanaWallet, connect, disconnect: (ns) => kit.disconnect(ns) }}>
      {children}
    </CrossAppKitContext.Provider>
  );
}
