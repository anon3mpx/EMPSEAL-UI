// Drives a committed two-order journey from the server's view (GET /v2/journeys/:id): polls with backoff, calls `advance` when the first
// leg has landed, and exposes the user's own actions — sign the second order, or (when it did not happen) fetch and accept new terms.
// Every signature is preceded by a local check of the exact plan; nothing is signed automatically.
import { useCallback, useEffect, useRef, useState } from "react";
import type { CrossV2Client } from "./client";
import { intentKindOf, performSteps, type ExecuteOptions, type WalletPort } from "./execute";
import type { SolanaWalletPort } from "./solanaWallet";
import { TAIL_SWAP_RAILS, checkSecondOrder } from "./journeyCheck";
import { forgetJourney, type StoredJourney } from "./journeyStore";
import { checkOffer, checkPlan, planToExecute } from "./planCheck";
import type { JourneyDetail, TwoHopQuote, WirePlan } from "./types";
import type { CheckedOffer } from "./widgetView";
import { acceptanceOf } from "./routeCards";

const POLL_START_MS = 2_000;
const POLL_MAX_MS = 15_000;

export interface V2JourneyWant {
  sender: string;
  toAsset: string;
  recipient: string;
  tail?: "swap";
  viaAsset?: string;
  historyOwner?: string;
}

export interface V2JourneyState {
  detail: JourneyDetail | null;
  busy: boolean;
  stepNote: string | null;
  error: string | null;
  /** The best new-terms offer after restart, checked locally; null until fetched. */
  newTerms: CheckedOffer | null;
  /** Signs the order the journey is waiting for: the first (if its signature never happened) or the second. */
  signNext: () => Promise<void>;
  fetchNewTerms: () => Promise<void>;
  acceptNewTerms: () => Promise<void>;
  canSignSwap?: boolean;
}

export function useV2Journey(
  client: CrossV2Client,
  journeyId: string | null,
  wallet: WalletPort | null,
  want: V2JourneyWant | null,
  describeError: (e: unknown) => string,
  solanaWallet?: SolanaWalletPort,
): V2JourneyState {
  const [detail, setDetail] = useState<JourneyDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [stepNote, setStepNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newTerms, setNewTerms] = useState<CheckedOffer | null>(null);
  const [nonce, setNonce] = useState(0);
  const advancing = useRef(false);

  // Poll the journey; advance automatically once the first leg's delivery is final (safe to repeat, never resubmits leg 1).
  useEffect(() => {
    if (!journeyId) {
      setDetail(null);
      return;
    }
    const ctl = new AbortController();
    let wait = POLL_START_MS;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        let d = await client.journey(journeyId, ctl.signal);
        if (d.view.nextAction === "advance" && !advancing.current) {
          advancing.current = true;
          try {
            d = await client.advanceJourney(journeyId, ctl.signal);
          } finally {
            advancing.current = false;
          }
        }
        if (ctl.signal.aborted) return;
        setDetail(d);
        if (d.view.state === "completed") {
          if (want) forgetJourney(want.historyOwner ?? want.sender, journeyId);
          return;
        }
        // Waiting on the user: no need to poll fast.
        wait = d.view.nextAction === "sign_hop1" || d.view.nextAction === "sign_hop2" || d.view.nextAction === "restart_hop2" || d.view.nextAction === "review" ? POLL_MAX_MS : Math.min(POLL_MAX_MS, wait * 1.5);
      } catch (e) {
        if (ctl.signal.aborted) return;
        setError(describeError(e));
        wait = POLL_MAX_MS;
      }
      timer = setTimeout(tick, wait);
    };
    void tick();
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, [client, journeyId, nonce, want, describeError]);

  const run = useCallback(
    async (fn: () => Promise<void>) => {
      setBusy(true);
      setError(null);
      try {
        await fn();
      } catch (e) {
        setError(describeError(e));
      } finally {
        setStepNote(null);
        setBusy(false);
        setNonce((n) => n + 1);
      }
    },
    [describeError],
  );

  const signNext = useCallback(
    () =>
      run(async () => {
        if (!journeyId || !want || detail?.view.journeyId !== journeyId) return;
        const d = await client.journey(journeyId);
        const action = d.view.nextAction;
        const p = d.next?.execution?.plan;
        if ((action !== "sign_hop1" && action !== "sign_hop2") || action !== detail.view.nextAction || !p) return;
        const first = action === "sign_hop1";
        const recipient = want.tail === "swap" || !first ? want.recipient : want.sender;
        const signer = first || want.tail !== "swap" ? want.sender : want.recipient;
        const isSolanaOrder = p.journey.from.asset.startsWith("solana:");
        const nativeFirst = first && !p.journey.from.asset.startsWith("eip155:");
        if (isSolanaOrder) {
          if (solanaWallet?.publicKey() !== signer)
            throw new Error("Connect the Solana wallet that owns this order before signing.");
        } else if (!nativeFirst && wallet?.address.toLowerCase() !== signer.toLowerCase()) {
          throw new Error("Connect the wallet that owns this order before signing.");
        }
        const now = Math.floor(Date.now() / 1000);
        const check = first
          ? checkPlan(p, { fromAsset: p.journey.from.asset, amount: p.journey.from.amount, toAsset: p.journey.toAsset, sender: signer, recipient, now })
          : checkSecondOrder(d, { ...want, sender: signer, now });
        if (!check.ok || !check.plan || !d.next) throw new Error(`This order can't be signed: ${check.problems[0]}`);
        await performSteps(client, d.next.intentId, intentKindOf(check.plan), check.plan, check.sourceChainId!, wallet, {
          sender: signer, solanaWallet: isSolanaOrder || first ? solanaWallet : undefined,
          onStep: (id, phase) => setStepNote(phase === "wallet" ? `Confirm in your wallet (${id})` : phase === "confirming" ? `Waiting for confirmation (${id})` : null),
        });
      }),
    [client, journeyId, wallet, want, run, solanaWallet, detail],
  );

  const fetchNewTerms = useCallback(
    () =>
      run(async () => {
        if (!journeyId || !want) return;
        const d = await client.journey(journeyId);
        const received = d.view.received;
        if (!received) throw new Error("The journey does not say what the first order delivered.");
        if (want.tail === "swap" && (received.asset !== want.viaAsset || received.chain !== want.toAsset.split("/")[0]))
          throw new Error("The received asset does not match the committed swap.");
        const res = await client.restartJourneyQuote(journeyId);
        const now = Math.floor(Date.now() / 1000);
        const ctx = { fromAsset: received.asset, amount: received.amount, toAsset: want.toAsset, sender: want.tail === "swap" ? want.recipient : want.sender, recipient: want.recipient, now };
        const checked = (res.plans ?? []).map((offer) => ({ offer, check: checkOffer(offer, ctx) }));
        // nothing passed the value check: a held-back offer, shown with its label, which accepting the new terms accepts
        const held = (res.withheld ?? []).map((offer) => ({ offer, check: checkOffer(offer, { ...ctx, allowHeldBack: true }) }));
        const best = [...checked, ...held].find((o) => o.check.ok && ((want.tail === "swap") === TAIL_SWAP_RAILS.has(o.check.plan?.compiled.rail ?? ""))) ?? null;
        if (!best) throw new Error("No new terms are available for the second order right now. Your funds stay in your wallet; try again later.");
        setNewTerms(best);
      }),
    [client, journeyId, want, run],
  );

  const acceptNewTerms = useCallback(
    () =>
      run(async () => {
        if (!journeyId || !newTerms) return;
        await client.acceptNewTerms(journeyId, newTerms.offer, undefined, acceptanceOf(newTerms.offer.journey.assessment));
        setNewTerms(null);
      }),
    [client, journeyId, newTerms, run],
  );

  const canSignSwap =
    want?.tail === "swap" &&
    (want.toAsset.startsWith("solana:")
      ? solanaWallet?.publicKey() === want.recipient
      : wallet?.address.toLowerCase() === want.recipient.toLowerCase());
  return { detail, busy, stepNote, error, newTerms, signNext, fetchNewTerms, acceptNewTerms, canSignSwap };
}

/** Commits the first order of a checked two-hop quote, remembers the journey for resume, then runs the first order's wallet steps.
 *  One commit key per first-order plan, so a retry after a network failure replays the same journey instead of opening a second one. */
export async function startTwoHop(
  client: CrossV2Client,
  q: TwoHopQuote,
  hop1: { plan: WirePlan; sourceChainId: number },
  wallet: WalletPort | null,
  o: { commitKey: string; remember: (journeyId: string, deposit?: StoredJourney["deposit"]) => void;
    onStep?: ExecuteOptions["onStep"]; sender?: string; solanaWallet?: SolanaWalletPort },
): Promise<{ journeyId: string }> {
  const sender = o.sender ?? wallet?.address;
  if (!sender) throw new Error("The first order has no source address.");
  const { journeyId, hop1IntentId, hop1Plan } = await client.commitJourney(q, sender, o.commitKey, undefined, acceptanceOf(q.journey.assessment));
  o.remember(journeyId);
  const plan = planToExecute(hop1.plan, hop1Plan);
  const result = await performSteps(client, hop1IntentId, intentKindOf(plan), plan, hop1.sourceChainId, wallet, { sender, solanaWallet: o.solanaWallet, onStep: o.onStep });
  if (result.deposit) o.remember(journeyId, { intentId: hop1IntentId, instruction: result.deposit, rail: plan.compiled.rail });
  return { journeyId };
}
