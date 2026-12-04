// The page's side of a two-order journey: start one from a checked two-hop quote, resume the newest open one for the connected wallet
// after a reload (journeyStore), and hand the journey to useV2Journey for advance / second signature / new terms.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CrossV2Client } from "./client";
import type { WalletPort } from "./execute";
import type { SolanaWalletPort } from "./solanaWallet";
import { checkTwoHop } from "./journeyCheck";
import { forgetJourney, openJourneys, rememberJourney, type StoredJourney } from "./journeyStore";
import { startTwoHop, useV2Journey, type V2JourneyState } from "./useV2Journey";
import type { TwoHopInfo } from "./useV2Quote";

export interface TwoHopRequest {
  fromAsset: string;
  amount: string;
  toAsset: string;
  recipient: string;
}

export interface V2TwoHopFlow {
  journeyId: string | null;
  stored: StoredJourney | null;
  j: V2JourneyState;
  /** Re-checks the quote, commits the first order and runs its wallet steps. Resolves with an error message, or null. */
  start: (t: TwoHopInfo, req: TwoHopRequest, onStep: (note: string | null) => void) => Promise<string | null>;
  clear: () => void;
}

export function useV2TwoHopFlow(client: CrossV2Client, sender: string | undefined, wallet: WalletPort | null, describeError: (e: unknown) => string, solanaWallet?: SolanaWalletPort): V2TwoHopFlow {
  const [stored, setStored] = useState<StoredJourney | null>(null);
  const [owner, setOwner] = useState<string>();
  const commitKeys = useRef(new Map<string, string>());

  const walletAddress = wallet?.address;
  const solanaAddress = solanaWallet?.publicKey();
  // A swap tail is listed under the wallet that will sign it, not a pasted refund address.
  useEffect(() => {
    if (stored) return;
    const owners = [...new Set([walletAddress, solanaAddress, sender])];
    const found = owners.flatMap((address) => address ? openJourneys(address).map((entry) => ({ address, entry })) : [])
      .sort((a, b) => b.entry.createdAt - a.entry.createdAt)[0];
    if (found) { setStored(found.entry); setOwner(found.address); }
  }, [sender, walletAddress, solanaAddress]); // eslint-disable-line react-hooks/exhaustive-deps

  const want = useMemo(
    () => (owner && stored ? { sender: stored.sender ?? owner, toAsset: stored.toAsset, recipient: stored.recipient, tail: stored.tail, viaAsset: stored.viaAsset, historyOwner: owner } : null),
    [owner, stored],
  );
  const j = useV2Journey(client, stored?.journeyId ?? null, wallet, want, describeError, solanaWallet);

  const start = useCallback(
    async (t: TwoHopInfo, req: TwoHopRequest, onStep: (note: string | null) => void): Promise<string | null> => {
      if (!sender) return "Connect a wallet or enter a source address first.";
      if (req.fromAsset.startsWith("eip155:") && wallet?.address.toLowerCase() !== sender.toLowerCase())
        return "Connect the wallet that owns the first order.";
      const check = checkTwoHop(t.quote, {
        ...req, sender, connectedEvmAddress: wallet?.address, connectedSolanaAddress: solanaWallet?.publicKey(), now: Math.floor(Date.now() / 1000),
      });
      if (!check.ok || !check.hop1?.plan) return `This route can no longer be signed: ${check.problems[0]}. Refresh the quote.`;
      const hop1 = t.quote.execution.hop1.plan;
      const key = `${hop1.hash}:${t.quote.execution.hop2Preview.plan.hash}`;
      const commitKey = commitKeys.current.get(key) ?? `journey-${crypto.randomUUID()}`;
      commitKeys.current.set(key, commitKey);
      const historyOwner = t.quote.tail === "swap" ? req.recipient : sender;
      const createdAt = Date.now();
      const entry = (journeyId: string, deposit?: StoredJourney["deposit"]): StoredJourney => ({
        journeyId, createdAt, fromChain: req.fromAsset.split("/")[0]!, viaChain: t.viaChain, toChain: req.toAsset.split("/")[0]!,
        toAsset: req.toAsset, recipient: req.recipient, tail: t.quote.tail, viaAsset: t.viaAsset, sender, deposit,
      });
      let started: string | null = null;
      try {
        await startTwoHop(client, t.quote, { plan: check.hop1.plan, sourceChainId: check.hop1.sourceChainId! }, wallet, {
          commitKey, sender, solanaWallet,
          remember: (journeyId, deposit) => {
            started = journeyId;
            const saved = entry(journeyId, deposit);
            rememberJourney(historyOwner, saved);
            setOwner(historyOwner);
            setStored(saved);
          },
          onStep: (id, phase) => onStep(phase === "wallet" ? `Confirm in your wallet (${id})` : phase === "confirming" ? `Waiting for confirmation (${id})` : null),
        });
        return null;
      } catch (e) {
        // Once committed, the journey panel carries on (its status is the server's word); before that, nothing exists.
        return started ? `The first order did not finish: ${describeError(e)}` : describeError(e);
      } finally {
        onStep(null);
      }
    },
    [client, sender, wallet, solanaWallet, describeError],
  );

  const clear = useCallback(() => {
    if (owner && stored) forgetJourney(owner, stored.journeyId);
    setStored(null);
    setOwner(undefined);
  }, [owner, stored]);

  return { journeyId: stored?.journeyId ?? null, stored, j, start, clear };
}
