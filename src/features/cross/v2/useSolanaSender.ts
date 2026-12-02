import { useEffect, useState } from "react";
import { NON_EVM_CHAIN_IDS } from "@/lib/wallet/chainKind";
import { createSolanaWallet, type SolanaWalletPort } from "./solanaWallet";
import { addressValidFor } from "./nonEvm";

export function useSolanaSender(chainId: number, evmSender?: string, injectedWallet?: SolanaWalletPort, autoRestore = true) {
  const [wallet] = useState(() => injectedWallet ?? createSolanaWallet());
  const [address, setAddress] = useState<string | null>(() => wallet.publicKey());
  const [suppressed, setSuppressed] = useState(false);
  const isSolana = chainId === NON_EVM_CHAIN_IDS.SOL;
  useEffect(() => {
    if (!isSolana) return;
    setAddress(wallet.publicKey());
    let active = true;
    // Phantom's documented eager connect never prompts an untrusted site.
    if (autoRestore && !injectedWallet && !suppressed && !wallet.publicKey())
      void wallet.connect({ onlyIfTrusted: true }).then(
        (next) => { if (active && addressValidFor(chainId, next)) setAddress(next); },
        () => { /* The user can still connect explicitly. */ },
      );
    const unsubscribe = wallet.subscribe?.(() => setAddress(wallet.publicKey()));
    return () => { active = false; unsubscribe?.(); };
  }, [wallet, isSolana, chainId, injectedWallet, suppressed, autoRestore]);
  return {
    isSolana,
    wallet,
    sender: isSolana ? (suppressed ? undefined : address ?? undefined) : evmSender,
    connect: async () => {
      const next = await wallet.connect();
      if (!addressValidFor(chainId, next)) throw new Error("Phantom returned an invalid Solana address.");
      setSuppressed(false);
      setAddress(next);
    },
    disconnect: async () => {
      setSuppressed(true);
      setAddress(null);
      await wallet.disconnect?.();
    },
  };
}
