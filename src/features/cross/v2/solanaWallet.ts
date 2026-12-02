import { VersionedTransaction } from "@solana/web3.js";
import { NON_EVM_CHAIN_IDS } from "@/lib/wallet/chainKind";
import { decodeSolanaTransactionBytes } from "../execution/solanaTransaction";
import { caip2OfChainId } from "./nonEvm";
import { CrossV2ApiError } from "./client";

export interface SolanaWalletPort {
  connect(options?: { onlyIfTrusted?: boolean }): Promise<string>;
  disconnect?(): Promise<void>;
  canSign?(): boolean;
  publicKey(): string | null;
  /** Sign only. Broadcasting belongs to the server's byte-binding submit endpoint. */
  signTransaction(base64: string): Promise<string>;
  subscribe?(changed: () => void): () => void;
}

const SOLANA_MAINNET = caip2OfChainId(NON_EVM_CHAIN_IDS.SOL);
// Reown's Solana adapter also accepts the legacy WalletConnect mainnet reference.
const WC_LEGACY_MAINNET = "solana:4sGjMW1sUnHzSxGspuhpqLDx6wiyjNtZ";
const SIGN_ONLY = "solana:signTransaction";
const equalBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, i) => byte === b[i]);
const hasSignature = (bytes: Uint8Array) => bytes.some((byte) => byte !== 0);

type Signer = (transaction: VersionedTransaction) => Promise<VersionedTransaction>;
interface AppKitSolanaProvider {
  publicKey?: { toString(): string } | null;
  signTransaction?: Signer;
  wallet?: {
    accounts: readonly { address: string; chains: readonly string[]; features: readonly string[] }[];
    features: Readonly<Record<string, unknown>>;
  };
  session?: { namespaces: Record<string, { methods: string[]; accounts: string[] }> };
}
type SolanaSession = { address: string; provider?: AppKitSolanaProvider };

function appKitSigner({ address, provider }: SolanaSession): Signer | undefined {
  if (typeof provider?.signTransaction !== "function" || provider.publicKey?.toString() !== address) return;
  if (provider.wallet) {
    // AppKit advertises signTransaction on the wrapper even for send-only wallets.
    // Wallet Standard requires the account feature and explicit support for version 0.
    const account = provider.wallet.accounts[0];
    const feature = provider.wallet.features[SIGN_ONLY] as { supportedTransactionVersions?: readonly unknown[]; signTransaction?: unknown } | undefined;
    if (account?.address !== address || !account.chains.includes("solana:mainnet") || !account.features.includes(SIGN_ONLY)
        || !feature?.supportedTransactionVersions?.includes(0) || typeof feature.signTransaction !== "function") return;
  } else {
    // Reown Solana RPC: only an approved solana_signTransaction session can return
    // a signed v0 transaction (or its payer signature). Unknown/send-only providers stay address-only.
    const namespace = provider.session?.namespaces.solana;
    const account = namespace?.accounts[0];
    if (!namespace?.methods.includes("solana_signTransaction")
        || (account !== `${SOLANA_MAINNET}:${address}` && account !== `${WC_LEGACY_MAINNET}:${address}`)) return;
  }
  return provider.signTransaction.bind(provider);
}

/** Keep server-provided signatures and never submit a wallet-modified message. */
async function signVersioned(base64: string, payer: string, sign: Signer): Promise<string> {
  const tx = VersionedTransaction.deserialize(decodeSolanaTransactionBytes(base64));
  if (tx.version !== 0) throw new Error("Only versioned Solana transactions are supported.");
  if (tx.message.staticAccountKeys[0]?.toBase58() !== payer)
    throw new Error("Connected Solana wallet does not match the transaction fee payer.");
  const message = tx.message.serialize();
  const originals = tx.signatures.map((signature) => signature.slice());
  const signed = await sign(tx);
  const changed = () => new CrossV2ApiError(422, "SOLANA_TX_MODIFIED", "The wallet changed the Solana transaction.", false);
  if (!equalBytes(message, signed.message.serialize()) || signed.signatures.length !== originals.length) throw changed();
  originals.forEach((original, i) => {
    if (!hasSignature(original)) return;
    const signature = signed.signatures[i]!;
    if (!hasSignature(signature)) signed.signatures[i] = original;
    else if (!equalBytes(signature, original)) throw changed();
  });
  if (!hasSignature(signed.signatures[0]!)) throw new Error("The wallet did not sign the Solana transaction.");
  return btoa(String.fromCharCode(...signed.serialize()));
}

export function createAppKitSolanaWallet(session: () => SolanaSession | undefined): SolanaWalletPort {
  return {
    async connect() {
      const active = session();
      if (!active) throw new Error("Connect a Solana wallet first.");
      return active.address;
    },
    publicKey: () => session()?.address ?? null,
    canSign: () => {
      const active = session();
      return !!active && !!appKitSigner(active);
    },
    async signTransaction(base64) {
      const active = session();
      if (!active) throw new Error("Connect a Solana wallet first.");
      const sign = appKitSigner(active);
      if (!sign) throw new Error("Choose a Solana wallet that can sign without broadcasting.");
      return signVersioned(base64, active.address, async (tx) => {
        const signed = await sign(tx);
        const current = session();
        if (current?.address !== active.address || current.provider !== active.provider || !appKitSigner(current))
          throw new Error("The connected Solana wallet changed while signing.");
        return signed;
      });
    },
  };
}
export interface PhantomSolanaProvider {
  publicKey?: { toString(): string } | null;
  connect(options?: { onlyIfTrusted?: boolean }): Promise<unknown>;
  disconnect?(): Promise<void>;
  signTransaction(transaction: VersionedTransaction): Promise<VersionedTransaction>;
  on?(event: "accountChanged" | "disconnect", changed: () => void): void;
  removeListener?(event: "accountChanged" | "disconnect", changed: () => void): void;
}
function phantom(): PhantomSolanaProvider | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as Window & { phantom?: { solana?: PhantomSolanaProvider }; solana?: PhantomSolanaProvider & { isPhantom?: boolean } };
  return w.phantom?.solana ?? (w.solana?.isPhantom ? w.solana : undefined);
}
export function createSolanaWallet(provider: () => PhantomSolanaProvider | undefined = phantom): SolanaWalletPort {
  return {
    canSign: () => typeof provider()?.signTransaction === "function",
    disconnect: async () => { await provider()?.disconnect?.(); },
    publicKey: () => provider()?.publicKey?.toString() ?? null,
    async connect(options) {
      const p = provider();
      if (!p?.connect) throw new Error("Install Phantom to connect a Solana wallet.");
      await p.connect(options);
      const address = p.publicKey?.toString();
      if (!address) throw new Error("Phantom did not return a Solana account.");
      return address;
    },
    async signTransaction(base64) {
      const p = provider(), payer = p?.publicKey?.toString();
      if (!payer || typeof p?.signTransaction !== "function") throw new Error("Connect Phantom to sign this transfer.");
      // Phantom's injected Solana API documents signTransaction separately from broadcasting.
      return signVersioned(base64, payer, async (tx) => {
        const signed = await p.signTransaction(tx);
        if (provider() !== p || p.publicKey?.toString() !== payer)
          throw new Error("The connected Solana wallet changed while signing.");
        return signed;
      });
    },
    subscribe(changed) {
      const p = provider();
      // Some injected providers are Proxies that throw when `on`/`removeListener` is read; skip live events rather than crash the view.
      const safely = (f: () => void) => {
        try {
          f();
        } catch {
          /* no account-change events from this provider; connect() still refreshes the address */
        }
      };
      safely(() => p?.on?.("accountChanged", changed));
      safely(() => p?.on?.("disconnect", changed));
      return () => {
        safely(() => p?.removeListener?.("accountChanged", changed));
        safely(() => p?.removeListener?.("disconnect", changed));
      };
    },
  };
}
