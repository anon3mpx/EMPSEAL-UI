// Live V2 quote for the widget, like V1's useCrossQuote: re-quotes (debounced) whenever the transfer changes, keeps the last offers on
// screen while refreshing, and checks every offer locally before it can be selected. A quote is never reused for a different transfer.
// Uses POST /v2/journeys/quote: `direct` carries the quote, `none` still carries it (with any held-back routes), `two_hop` is shown as
// information until two-order journeys land (plan section 6). Re-quotes before the first offer expires (at least every 60 s) and backs off after a failure, unless paused.
// The quote is streamed: routes are shown (and can be picked) as the server finds them; the final result then replaces them and adds everything else.
import { useCallback, useEffect, useRef, useState } from "react";
import { parseUnits } from "viem";
import type { CrossRailsState } from "../../../design-system/EmpxCrossWidget";
import type { CrossV2Client } from "./client";
import { checkTwoHop, type TwoHopCheck } from "./journeyCheck";
import { checkOffer } from "./planCheck";
import type { BelowMinimum, JourneyQuote, TwoHopQuote, WireOffer, WireQuoteResponse, WithheldOffer } from "./types";
import type { CheckedOffer } from "./widgetView";
import { addressValidFor, chainIdOfCaip2 } from "./nonEvm";
import { placeholderAddressFor } from "./quotePlaceholder";
import { isNonEvmChain } from "@/lib/wallet/chainKind";

export interface V2QuoteInput {
  fromAsset: string;
  fromDecimals: number;
  toAsset: string;
  amount: string;
  sender?: string;
  sourceAddress?: string;
  recipient?: string;
  connectedEvmAddress?: string;
  connectedSolanaAddress?: string;
  /** Stops the expiry re-quote (confirm modal open, or executing). */
  paused?: boolean;
  /** No wallet yet: price routes with stand-in addresses (the result is indicative only). */
  allowPlaceholder?: boolean;
}

export type CheckedWithheld = CheckedOffer & { offer: WithheldOffer };
export interface CheckedSubstitute {
  asset: string;
  offers: CheckedOffer[];
}
export interface TwoHopInfo {
  viaChain: string;
  viaAsset: string;
  journey: JourneyQuote;
  /** The quote exactly as returned (both plans go back unchanged to POST /v2/journeys) and its local check. */
  quote: TwoHopQuote;
  check: TwoHopCheck;
}

export interface V2QuoteState {
  state: CrossRailsState;
  offers: CheckedOffer[];
  gasTopUp: { reason: string; offer: CheckedOffer } | null;
  /** Routes economic eligibility held back from automatic selection. */
  withheld: CheckedWithheld[];
  /** Present only when no route delivers the requested asset. */
  substitutes: CheckedSubstitute[];
  belowMinimum: BelowMinimum[];
  /** No route could be built only because the wallet holds less than the input: the rail and the output it quoted. An estimate, never a plan. */
  unfunded: { rail: string; expected: string } | null;
  /** The server's reason when it returned no route. */
  noneReason: string | null;
  twoHop: TwoHopInfo | null;
  degraded: boolean;
  issuedAt: number | null;
  /** Milliseconds until the first offer expires, from issuedAt. */
  validMs: number | null;
  error: string | null;
  /** A quote for a changed input (amount, tokens, recipient) is in flight: what is on screen is for the previous input. */
  forNewInput: boolean;
  /** Routes on screen came from the stream and more may still arrive (the final result is not in yet). */
  streaming: boolean;
  /** A re-quote of the transfer on screen is in flight (the shown offers are still the previous ones). */
  refreshing: boolean;
  /** The routes on screen were priced with stand-in addresses: show them, never review or commit them. */
  indicative: boolean;
  /** Advisory slippage recommendation in bps returned by the backend diagnostics, if present. */
  recommendedSlippageBps?: number | null;
  refresh: () => void;
}

/** The first rail refused only because the wallet is short of the input, with the output it quoted (base units). */
export function unfundedOf(q: WireQuoteResponse): V2QuoteState["unfunded"] {
  const f = (q.diagnostics?.bindFailures ?? []).find((b) => b?.code === "SOLANA_INSUFFICIENT_BALANCE" && typeof b.expected === "string" && /^[0-9]+$/.test(b.expected));
  return f ? { rail: f.rail, expected: f.expected! } : null;
}

const DEBOUNCE_MS = 300;
/** Re-quote this long before the first offer expires, so a selected route is never shown stale. */
const EXPIRY_LEAD_MS = 3_000;
/** Prices move: re-quote at least this often, even when the server's plans stay valid longer (a held-back plan can be valid for 30 min). */
const REFRESH_MAX_MS = 60_000;
const REQUOTE_MIN_WAIT_MS = 15_000;

/** When to start the expiry re-quote: early enough that a quote as slow as the last one lands before this one expires. */
export function requoteDelayMs(q: { issuedAt: number; validMs: number; latencyMs: number; now: number }): number {
  return Math.max(REQUOTE_MIN_WAIT_MS, q.issuedAt + q.validMs - EXPIRY_LEAD_MS - q.latencyMs - q.now);
}
/** After a failed quote: retry in 10 s, then 20, 40, 60 s (never a tight loop against a slow server). */
const retryDelayMs = (failures: number) => Math.min(60_000, 10_000 * 2 ** Math.max(0, failures - 1));

export function useV2Quote(client: CrossV2Client, input: V2QuoteInput, describeError: (e: unknown) => string): V2QuoteState {
  const [state, setState] = useState<CrossRailsState>("idle");
  const [offers, setOffers] = useState<CheckedOffer[]>([]);
  const [gasTopUp, setGasTopUp] = useState<V2QuoteState["gasTopUp"]>(null);
  const [withheld, setWithheld] = useState<CheckedWithheld[]>([]);
  const [substitutes, setSubstitutes] = useState<CheckedSubstitute[]>([]);
  const [belowMinimum, setBelowMinimum] = useState<BelowMinimum[]>([]);
  const [unfunded, setUnfunded] = useState<V2QuoteState["unfunded"]>(null);
  const [noneReason, setNoneReason] = useState<string | null>(null);
  const [twoHop, setTwoHop] = useState<TwoHopInfo | null>(null);
  const [degraded, setDegraded] = useState(false);
  const [issuedAt, setIssuedAt] = useState<number | null>(null);
  const [validMs, setValidMs] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [forNewInput, setForNewInput] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [indicative, setIndicative] = useState(false);
  const [recommendedSlippageBps, setRecommendedSlippageBps] = useState<number | null>(null);
  const shownKey = useRef<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const hasOffers = useRef(false);
  // A quote takes many seconds (every rail answers); a refresh request during one must not abort it and start over.
  const inFlight = useRef(false);
  const latencyMs = useRef(0);
  hasOffers.current = offers.length > 0 || withheld.length > 0;

  const { fromAsset, fromDecimals, toAsset, amount, recipient, connectedEvmAddress, connectedSolanaAddress, paused, allowPlaceholder } = input;
  const fromChainId = chainIdOfCaip2(fromAsset.split("/")[0]);
  const toChainId = chainIdOfCaip2(toAsset.split("/")[0]);
  const realSender = (isNonEvmChain(fromChainId) ? input.sourceAddress : input.sender)?.trim();
  const sender = realSender || (allowPlaceholder ? placeholderAddressFor(fromChainId) : undefined);

  const clear = () => {
    setOffers([]);
    setGasTopUp(null);
    setWithheld([]);
    setSubstitutes([]);
    setBelowMinimum([]);
    setUnfunded(null);
    setNoneReason(null);
    setTwoHop(null);
    setRecommendedSlippageBps(null);
  };

  useEffect(() => {
    let base: bigint;
    try {
      base = parseUnits((amount || "0").replace(/,/g, ""), fromDecimals);
    } catch {
      base = 0n;
    }
    const realTo = recipient?.trim() || (isNonEvmChain(toChainId) ? undefined : input.sender?.trim());
    const to = realTo || (allowPlaceholder ? placeholderAddressFor(toChainId) : undefined);
    const standIn = !realSender || !realTo;
    const ready = Boolean(sender && to && fromChainId !== undefined && toChainId !== undefined && addressValidFor(fromChainId, sender) && addressValidFor(toChainId, to) && base > 0n && fromAsset !== toAsset);
    if (!ready) {
      inFlight.current = false;
      setStreaming(false);
      shownKey.current = null;
      setForNewInput(false);
      clear();
      setIndicative(false);
      setError(null);
      setIssuedAt(null);
      setState("idle");
      return;
    }
    const ctl = new AbortController();
    // Show the fetch at once (not after the typing pause): the offers on screen are for the previous input until the new quote lands.
    const key = [fromAsset, fromDecimals, toAsset, base.toString(), sender, to, connectedEvmAddress, connectedSolanaAddress].join("|");
    setForNewInput(key !== shownKey.current);
    setState(hasOffers.current ? "refreshing" : "loading");
    inFlight.current = true;
    const timer = setTimeout(async () => {
      const started = Date.now();
      setError(null);
      const check = <T extends WireOffer>(offer: T, asset: string, allowHeldBack = false) => ({
        offer,
        check: checkOffer(offer, { fromAsset, amount: base.toString(), toAsset: asset, sender: sender!, recipient: to!, now: Math.floor(Date.now() / 1000), allowHeldBack }),
      });
      // The routes found so far: shown at once and selectable (each is a bound, assessed and locally checked plan); the rest of the quote waits for the result.
      let streamed = false;
      const onPartial = (p: WireQuoteResponse) => {
        // A refresh of the same transfer keeps the full previous list until the final result: a partial set holds only the fastest rails, and
        // replacing the list with it made the selection jump to whichever rail answered first.
        if (ctl.signal.aborted || (key === shownKey.current && hasOffers.current)) return;
        const plans = (Array.isArray(p.plans) ? p.plans : []).map((o) => check(o, toAsset));
        const held = (p.withheld ?? []).map((o) => check(o, toAsset, true));
        if (plans.length + held.length === 0) return;
        streamed = true;
        setOffers(plans);
        setWithheld(held);
        setIndicative(standIn);
        setStreaming(true);
        shownKey.current = key;
        setForNewInput(false);
        setState("ready");
      };
      try {
        const res = await client.journeyQuote(
          {
            fromAsset, amount: base.toString(), decimals: fromDecimals, toAsset, sender: sender!, recipient: to!, maxTier: 3,
            ...(connectedEvmAddress ? { connectedEvmAddress } : {}),
            ...(connectedSolanaAddress ? { connectedSolanaAddress } : {}),
          },
          ctl.signal,
          onPartial,
        );
        if (ctl.signal.aborted) return;
        inFlight.current = false;
        latencyMs.current = Date.now() - started;
        const now = Math.floor(Date.now() / 1000);
        const q: WireQuoteResponse = res.kind === "two_hop" ? { plans: [] } : res.quote ?? { plans: [] };
        const plans = Array.isArray(q.plans) ? q.plans : [];
        const checked = plans.map((o) => check(o, toAsset));
        const held = (q.withheld ?? []).map((o) => check(o, toAsset, true));
        const subs = (q.substitutes ?? []).map((s) => ({ asset: s.asset, offers: (s.plans ?? []).map((o) => check(o, s.asset)) }));
        const primaryExpiries = plans.map((p) => p.journey.expiresAt);
        const fallbackExpiries = [...(q.withheld ?? []), ...(q.substitutes ?? []).flatMap((s) => s.plans ?? [])].map((p) => p.journey.expiresAt);
        const expiries = primaryExpiries.length > 0 ? primaryExpiries : fallbackExpiries;
        if (res.kind === "two_hop") expiries.push(res.journey.expiresAt);
        const firstExpiry = Math.min(...expiries);
        setOffers(checked);
        setIndicative(standIn);
        const gas = q.gasTopUp?.plan;
        setGasTopUp(gas ? { reason: q.gasTopUp!.reason, offer: {
          offer: gas,
          check: checkOffer(gas, { fromAsset: gas.journey.input.asset, amount: gas.journey.input.amount, toAsset: gas.journey.toAsset, sender: sender!, recipient: to!, now, allowHeldBack: true }),
        } } : null);
        setWithheld(held);
        setSubstitutes(subs);
        // Only rails that need more of what the user is sending: anything else could not be acted on here.
        setBelowMinimum((Array.isArray(q.belowMinimum) ? q.belowMinimum : []).filter((b) => b?.minimumInput?.asset === fromAsset));
        setUnfunded(checked.length || held.length ? null : unfundedOf(q));
        setNoneReason(res.kind === "none" ? res.reason : null);
        setTwoHop(
          res.kind === "two_hop"
            ? {
                viaChain: res.via.chain, viaAsset: res.via.asset, journey: res.journey, quote: res,
                check: checkTwoHop(res, { fromAsset, amount: base.toString(), toAsset, sender: sender!, recipient: to!, connectedEvmAddress, connectedSolanaAddress, now }),
              }
            : null,
        );
        setRecommendedSlippageBps(typeof q.diagnostics?.recommendedSlippageBps === "number" ? q.diagnostics.recommendedSlippageBps : null);
        setDegraded(q.degraded === true);
        setIssuedAt(Date.now());
        setValidMs(Number.isFinite(firstExpiry) ? Math.min(REFRESH_MAX_MS, Math.max(0, firstExpiry * 1000 - Date.now())) : REFRESH_MAX_MS);
        setFailures(0);
        shownKey.current = key;
        setForNewInput(false);
        setStreaming(false);
        setState(checked.length ? "ready" : "empty");
      } catch (e) {
        if (ctl.signal.aborted) return;
        inFlight.current = false;
        setStreaming(false);
        // the routes already streamed are real plans for this input: keep them rather than blank the page (the expiry re-quote still runs)
        if (streamed) {
          setIssuedAt(Date.now());
          setValidMs(REFRESH_MAX_MS);
          return;
        }
        clear();
        // No quote is on screen, so no age or countdown either.
        setIssuedAt(null);
        setValidMs(null);
        setError(describeError(e));
        setFailures((f) => f + 1);
        shownKey.current = null;
        setForNewInput(false);
        setState("error");
      }
    }, DEBOUNCE_MS);
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, [client, fromAsset, fromDecimals, toAsset, amount, sender, realSender, recipient, input.sender, allowPlaceholder, connectedEvmAddress, connectedSolanaAddress, fromChainId, toChainId, nonce, describeError]);

  // Expiry re-quote: never while the user is reviewing or signing (the confirm modal has its own refresh), or while streaming.
  useEffect(() => {
    if (paused || streaming || issuedAt === null || validMs === null || state === "loading" || state === "refreshing") return;
    const wait = requoteDelayMs({ issuedAt, validMs, latencyMs: latencyMs.current, now: Date.now() });
    const t = setTimeout(() => setNonce((n) => n + 1), wait);
    return () => clearTimeout(t);
  }, [paused, streaming, issuedAt, validMs, state]);

  // Retry after a failure, backing off.
  useEffect(() => {
    if (paused || state !== "error" || failures === 0) return;
    const t = setTimeout(() => setNonce((n) => n + 1), retryDelayMs(failures));
    return () => clearTimeout(t);
  }, [paused, state, failures]);

  const refresh = useCallback(() => { if (!inFlight.current) setNonce((n) => n + 1); }, []);
  return { refreshing: state === "refreshing", state, offers, gasTopUp, withheld, substitutes, belowMinimum, unfunded, noneReason, twoHop, degraded, issuedAt, validMs, error, forNewInput, streaming, indicative, recommendedSlippageBps, refresh };
}
