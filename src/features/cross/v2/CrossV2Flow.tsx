import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatUnits, type Address } from "viem";
import { useBalance } from "wagmi";
import V2AddressFields from "./V2AddressFields";
import EmpxCrossWidget from "../../../design-system/EmpxCrossWidget";
import {
  AccountModal, ChainLogo, ChainPicker, ConfirmTradeModal, DappFooter, DappNavbar, NetworkSelector, RouteSheet, Toaster, TokenLogo,
  TokenPicker, WalletButton, WalletModal, toast, useIsMobile, type PickerChain, type PickerToken,
} from "../../../design-system/components";
import { getExplorerAddressUrl } from "../../../design-system/data/explorers";
import { useAccountSnapshot } from "../../../design-system/hooks/useAccountSnapshot";
import { useUnifiedPrice } from "../../../design-system/hooks/useUnifiedPrice";
import { useV2Balances } from "../../../design-system/hooks/useV2Balances";
import { WidgetKitKeyframes } from "../../../design-system/widgetKit";
import type { V2TokenConfig } from "../../../design-system/data/v2TokenView";
import { preloadTopLogos } from "../../../design-system/data/logoPreload";
import { tokenKeyOf } from "../../../design-system/data/tokenTrust";
import { readAcknowledgedTokens, readRecentTokens, rememberAcknowledgedToken, rememberRecentToken } from "../../../design-system/data/recentTokens";
import { assetIdOf, assetInfo, defaultToken, outputTokenOf, tickerForAsset, tokenByKey, v2ChainById, v2Tokens } from "./assets";
import { parseCrossPrefill } from "../../../design-system/data/tradePrefill";
import { gasTopUpDefault } from "../../../design-system/data/gasNudges";
import { createCrossV2Client, CrossV2ApiError } from "./client";
import CrossV2ExecutionPanel from "./CrossV2ExecutionPanel";
import InFlightNav from "./InFlightNav";
import { useCrossReviewPreview } from "./useCrossReviewPreview";
import TransferHistory from "./TransferHistory";
import CrossV2JourneyPanel from "./CrossV2JourneyPanel";
import { describeV2Error, errText } from "./errors";
import { executeCheckedPlan, type ExecuteResult } from "./execute";
import { checkOffer } from "./planCheck";
import type { StoredIntent } from "./journeyStore";
import type { WireStep } from "./types";
import { useV2Corridors } from "./useV2Corridors";
import { claimTx, useV2Intent } from "./useV2Intent";
import { useV2Quote } from "./useV2Quote";
import { useV2TwoHopFlow } from "./useV2TwoHopFlow";
import V2OffersFooter, { swapTailCopy } from "./V2OffersFooter";
import { chooseRoute, routeCardsOf } from "./routeCards";
import { legRowsOf, marketPricingDown, offerValueOf } from "./offerValue";
import { useV2WalletPort } from "./useV2WalletPort";
import { formatUnitsShort, planIdOf, railDisplayName, railNameOf, routeHopsOf, routeKeyOf, selectedOfferView, sourceSwapReviewRow } from "./widgetView";
import { isNonEvmChain, NON_EVM_CHAIN_IDS } from "@/lib/wallet/chainKind";
import { chainIdOfCaip2 } from "./nonEvm";
import { useCrossWallets } from "./useCrossWallets";
import { nextWalletAction, requiredWallets, sourceActionForSteps } from "./requiredWallets";
import { allowSameChain } from "./solanaSwap";
import { useSolanaBalance } from "./useSolanaBalance";

/** SOL kept back by MAX on a native SOL source: the signature fee, priority fee and a wrapped-SOL account's rent (~0.002 SOL), with margin. */
const SOL_FEE_RESERVE = 0.01;
const client = createCrossV2Client();
type Side = "from" | "to";
export default function CrossV2Flow() {
  const isMobile = useIsMobile();
  const [showAccountModal, setShowAccountModal] = useState(false);
  const corridors = useV2Corridors(client);
  // A Portfolio "Move" link (`?fromChain=&from=&toChain=&to=&amount=`) seeds the first render; the corridor check below still applies.
  const [prefill] = useState(() => parseCrossPrefill(window.location.search));
  const [fromChainId, setFromChainId] = useState(prefill.fromChainId ?? 8453);
  const [toChainId, setToChainId] = useState(prefill.toChainId ?? 42161);
  const [fromToken, setFromToken] = useState<V2TokenConfig | undefined>(() => tokenByKey(prefill.fromChainId, prefill.fromKey) ?? defaultToken(prefill.fromChainId ?? 8453));
  const [toToken, setToToken] = useState<V2TokenConfig | undefined>(() => tokenByKey(prefill.toChainId, prefill.toKey) ?? defaultToken(prefill.toChainId ?? 42161));
  const [fromAmount, setFromAmount] = useState(prefill.amount ?? "10");
  const [chainPicker, setChainPicker] = useState<Side | null>(null);
  const [tokenPicker, setTokenPicker] = useState<Side | null>(null);
  const destinations = corridors.destinationsFor(fromChainId);
  const fromChain = corridors.sources.find((c) => c.id === fromChainId) ?? corridors.sources[0]!;
  const toChain = destinations.find((c) => c.id === toChainId) ?? destinations[0] ?? fromChain;
  const wallets = useCrossWallets(fromChain.id, toChain.id);
  const sender = wallets.evm;
  const port = useV2WalletPort(sender);
  const walletDisplay = wallets.source;
  const isEvmDisplay = walletDisplay?.kind === "evm";
  const accountSnapshot = useAccountSnapshot(isEvmDisplay ? sender ?? null : null);
  const connectedBalance = useV2Balances();
  const isSolana = fromChain.id === NON_EVM_CHAIN_IDS.SOL;
  const sourceIsNative = isNonEvmChain(fromChain.id);
  const requestSourceWallet = () => {
    if (wallets.canConnect("source")) void wallets.connect("source");
    else document.getElementById("cross-v2-source-address")?.focus();
  };
  // When the live corridors drop the current pair, move to the first one they offer.
  useEffect(() => {
    if (fromChain.id !== fromChainId) {
      setFromChainId(fromChain.id);
      setFromToken(defaultToken(fromChain.id, fromToken?.ticker));
    }
    if (toChain.id !== toChainId) {
      setToChainId(toChain.id);
      setToToken(defaultToken(toChain.id, toToken?.ticker ?? fromToken?.ticker));
    }
  }, [fromChain.id, toChain.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const fromAsset = fromToken ? assetIdOf(fromToken) : "";
  const toAsset = toToken ? assetIdOf(toToken) : "";
  const quoteSender = wallets.sourceAddress;
  const solanaAddress = isSolana ? quoteSender : undefined;
  const recipientOrSender = wallets.recipient ?? "";
  const destinationSigner = wallets.destination?.actions.includes("evm-sign") ? wallets.destination.address : undefined;
  const destinationSolanaSigner = wallets.destination?.actions.includes("solana-sign-only") ? wallets.destination.address : undefined;
  const accountKey = JSON.stringify([fromChain.id, toChain.id, quoteSender, walletDisplay?.address, walletDisplay?.providerId, walletDisplay?.actions, recipientOrSender, destinationSigner, destinationSolanaSigner]);
  const [reviewKey, setReviewKey] = useState<string | null>(null);
  const showConfirm = reviewKey === accountKey;
  useEffect(() => { setReviewKey(null); }, [accountKey]);
  useEffect(() => { preloadTopLogos(fromChain.id); preloadTopLogos(toChain.id); }, [fromChain.id, toChain.id]);
  const [executing, setExecuting] = useState(false);
  const quote = useV2Quote(
    client,
    {
      fromAsset, fromDecimals: fromToken?.decimals ?? 18, toAsset, amount: fromAmount,
      sender: sourceIsNative ? undefined : quoteSender, sourceAddress: sourceIsNative ? quoteSender : undefined,
      recipient: recipientOrSender, connectedEvmAddress: destinationSigner, connectedSolanaAddress: destinationSolanaSigner, paused: showConfirm || executing,
      // No wallet or recipient yet: price routes with stand-ins; connecting requotes with the real addresses.
      allowPlaceholder: !quoteSender || !recipientOrSender,
    },
    errText,
  );
  const [pickedPlanId, setPickedPlanId] = useState<string | null>(null);
  const [showRouteSheet, setShowRouteSheet] = useState(false);
  // Nothing is blocked (owner decision 2026-11-24): a held-back route is shown with its value and the user may pick it; its label is accepted at commit.
  const { chosen, chosenAssessment, humanAcceptance, isSubstitute } = chooseRoute(quote.offers, quote.withheld, quote.substitutes.flatMap((s) => s.offers), pickedPlanId);
  const destinationOwnsSwapTail =
    toAsset.startsWith("solana:")
      ? Boolean(destinationSolanaSigner && destinationSolanaSigner === recipientOrSender)
      : Boolean(destinationSigner && destinationSigner.toLowerCase() === recipientOrSender.toLowerCase());
  const offered = quote.twoHop, twoHopOffer = offered?.quote.tail !== "swap" || (destinationOwnsSwapTail && !quote.forNewInput && offered.check.ok) ? offered : null;
  const [pickedTwoHop, setPickedTwoHop] = useState<string | null>(null);
  const twoHopKey = twoHopOffer ? `${twoHopOffer.viaChain}|${twoHopOffer.viaAsset}|${twoHopOffer.quote.tail ?? ""}` : null;
  // Auto-select a verified two-step route when no direct or substitute route is chosen so the user immediately sees the output and steps.
  const twoHop = !chosen && twoHopOffer?.check.ok && (pickedTwoHop === null || twoHopKey === pickedTwoHop) ? twoHopOffer : null;
  const checkedPlan = chosen?.check.plan ?? twoHop?.check.hop1?.plan;
  const walletAction = nextWalletAction(requiredWallets(fromChain.id, toChain.id, {
    phase: checkedPlan ? "review" : "quote", sourceAction: checkedPlan ? sourceActionForSteps(checkedPlan.steps) : undefined,
    destinationSwap: twoHop?.quote.tail === "swap",
  }), wallets);
  // An indicative quote (stand-in addresses) is for looking only: never review it.
  const walletsReady = walletAction.kind === "ready" && !quote.indicative;
  useEffect(() => { if (!walletsReady) setReviewKey(null); }, [walletsReady]);
  const viaName = twoHop ? (v2ChainById(chainIdOfCaip2(twoHop.viaChain) ?? NaN)?.name ?? twoHop.viaChain) : "";
  const journeyFlow = useV2TwoHopFlow(client, quoteSender, port, errText, wallets.solanaWallet), storedJourney = journeyFlow.stored;
  const chosenToAsset = chosen?.offer.execution.plan.journey.toAsset ?? toAsset;
  const delivers = chosen?.offer.execution.plan.delivers;
  // the output field shows what the chosen route really delivers (a substitute delivers another token than the one picked)
  // (only a substitute: a route for the requested token keeps the picked token, also while a re-quote for a new pick is in flight)
  const outToken = outputTokenOf(toChainId, toToken, delivers && isSubstitute ? delivers.asset : undefined);
  const [gasEnabled, setGasEnabled] = useState(true);
  const gas = quote.gasTopUp?.offer;
  const primaryPlan = chosen?.offer.execution.plan;
  const gasOffer = gas?.check.ok && primaryPlan && primaryPlan.compiled.rail !== "gaszip" && !(primaryPlan.compiled.rail === "garden" && primaryPlan.journey.from.asset.includes("/slip44:")) && gas.offer.journey.toAsset.split("/")[0] === chosenToAsset.split("/")[0] && gas.offer.journey.recipient === primaryPlan.journey.recipient ? gas : null;
  // The top-up starts on when the destination wallet is short of native gas (or its balance is unknown); the user can still turn it off.
  // Until the server exposes its own threshold, "short" means less than the top-up would deliver.
  const destGasAddress = !isNonEvmChain(toChain.id) && /^0x[0-9a-fA-F]{40}$/.test(recipientOrSender) ? (recipientOrSender as Address) : undefined;
  const destGas = useBalance({ address: destGasAddress, chainId: toChain.id as never, query: { enabled: Boolean(destGasAddress && gas) } });
  const destNativeWei = destGas.data?.value;
  const gasShort = gasTopUpDefault({ destNativeWei, minWei: gas ? BigInt(gas.offer.journey.expectedOutput.amount) : 0n });
  useEffect(() => setGasEnabled(gasShort), [gas?.offer.execution.plan.hash, primaryPlan?.hash, gasShort]);

  const fromPrice = useUnifiedPrice(fromChainId, fromToken?.ticker, fromToken?.address);
  const toPrice = useUnifiedPrice(toChainId, toToken?.ticker, toToken?.address);
  const priceOf = useCallback((asset: string) => (asset === fromAsset ? fromPrice : asset === toAsset ? toPrice : null), [fromAsset, toAsset, fromPrice, toPrice]);
  const ticker = useCallback((asset: string) => (asset === toAsset ? toToken?.ticker : undefined) ?? tickerForAsset(asset) ?? asset.split("/").pop()?.slice(0, 10) ?? asset, [toAsset, toToken?.ticker]);
  const gasUsd = gasOffer ? offerValueOf(gasOffer.offer, ticker)?.outUsd : undefined;
  const noGasLine = gasOffer && destNativeWei === 0n
    ? `Your ${toChain.name} wallet has no ${ticker(gasOffer.offer.journey.expectedOutput.asset)} for gas, so we're adding ${gasUsd != null ? `$${gasUsd.toFixed(2)}` : `~${formatUnitsShort(gasOffer.offer.journey.expectedOutput)} ${ticker(gasOffer.offer.journey.expectedOutput.asset)}`}.`
    : undefined;
  const routes = routeCardsOf(quote.offers, quote.withheld, chosen ? planIdOf(chosen.offer) : null, ticker);
  const pickRoute = (name: string) => {
    const hit = routes.offerOf(name);
    if (hit) setPickedPlanId(routeKeyOf(hit.offer));
  };
  // the server's own USD value of what the chosen route delivers; the page's price only for the token the user picked
  const outUsd = chosen ? offerValueOf(chosen.offer, ticker)?.outUsd : undefined;
  const steps = chosen ? legRowsOf(chosen.offer, ticker, (c) => v2ChainById(chainIdOfCaip2(c) ?? NaN)?.name ?? c) : [];
  const swapReview = showConfirm ? sourceSwapReviewRow(chosen?.check.plan, (asset) => asset === fromAsset && fromToken ? fromToken.ticker : ticker(asset)) : undefined;
  const view = useMemo(
    () =>
      chosen
        ? selectedOfferView(chosen.offer.journey, railNameOf(chosen.offer), ticker, priceOf, chosen.offer.sponsoredRelayerFee)
        : twoHop
          ? selectedOfferView(
              twoHop.journey,
              twoHop.quote.tail === "swap"
                ? `${railDisplayName(twoHop.quote.execution.hop1.plan.compiled.rail)} + ${railDisplayName(twoHop.quote.execution.hop2Preview.plan.compiled.rail)} (2 steps)`
                : `Two orders via ${viaName}`,
              ticker,
              priceOf,
            )
          : null,
    [chosen, twoHop, viaName, ticker, priceOf],
  );
  const { data: fromBalance } = useBalance({
    address: sender as Address | undefined,
    chainId: fromChainId as never,
    token: fromToken && !fromToken.isNative && fromToken.address ? (fromToken.address as Address) : undefined,
    query: { enabled: Boolean(sender && fromToken && !isNonEvmChain(fromChainId)) },
  });
  const solBalance = useSolanaBalance(client, solanaAddress, isSolana ? fromAsset : undefined, fromToken?.decimals);
  const sourceBalance = isSolana ? solBalance && { value: solBalance.amount, decimals: solBalance.decimals } : fromBalance;
  const fromBalanceNum = sourceBalance ? Number(formatUnits(sourceBalance.value, sourceBalance.decimals)) : 0;
  // MAX on native SOL leaves room for the network fee and a temporary wrapped-SOL account's rent.
  const spendableNum = isSolana && fromToken?.isNative ? Math.max(0, fromBalanceNum - SOL_FEE_RESERVE) : fromBalanceNum;
  const amountNum = Number(fromAmount.replace(/,/g, ""));
  const [stepNote, setStepNote] = useState<string | null>(null);
  const [deposit, setDeposit] = useState<{ instruction: NonNullable<ExecuteResult["deposit"]>; rail: string; sourceAddress: string; client: typeof client }>();
  const [execError, setExecError] = useState<string | null>(null);
  const [execErrorRef, setExecErrorRef] = useState<string | undefined>(undefined);
  const intent = useV2Intent(client, quoteSender, port, errText);
  // a shared or navbar link (`?intent=<id>`) reopens that transfer's receipt once, when it is in this wallet's history
  const linkedIntent = useRef(new URLSearchParams(window.location.search).get("intent"));
  useEffect(() => {
    const id = linkedIntent.current;
    const entry = id ? intent.history.find((h) => h.intentId === id) : undefined;
    if (!entry) return;
    linkedIntent.current = null;
    intent.track(entry);
  }, [intent.history, intent.track]);
  const { intentId, status } = intent;
  const [inFlight, setInFlight] = useState(false);
  const commitKeys = useRef(new Map<string, string>());
  async function execute() {
    if (!showConfirm || !walletsReady) return;
    setReviewKey(null);
    if (twoHop) {
      setExecuting(true);
      const err = await journeyFlow.start(twoHop, { fromAsset, amount: twoHop.journey.input.amount, toAsset, recipient: recipientOrSender }, setStepNote);
      setExecuting(false);
      if (err) toast.error(err);
      return;
    }
    if (!chosen || !quoteSender || (!port && !isNonEvmChain(fromChainId))) return;
    // Re-check at the moment of signing: the quote may have aged while the user read it.
    const recheck = checkOffer(chosen.offer, {
      fromAsset, amount: chosen.offer.execution.plan.journey.from.amount, toAsset: chosenToAsset, sender: quoteSender!, recipient: recipientOrSender, now: Math.floor(Date.now() / 1000), allowHeldBack: Boolean(humanAcceptance),
    });
    const gasCheck = gasEnabled && gasOffer ? checkOffer(gasOffer.offer, { fromAsset: gasOffer.offer.journey.input.asset, amount: gasOffer.offer.journey.input.amount, toAsset: gasOffer.offer.journey.toAsset, sender: quoteSender, recipient: recipientOrSender, now: Math.floor(Date.now() / 1000), allowHeldBack: true }) : null;
    if (gasCheck && !gasCheck.ok) { setExecError("Gas quote expired or changed. Refresh before signing."); return; }
    setInFlight(true);
    intent.clear();
    setExecErrorRef(undefined);
    setDeposit(undefined);
    if (!recheck.ok) {
      setExecError(`This route can no longer be signed: ${recheck.problems[0]}. Refresh the quote.`);
      return;
    }
    setExecuting(true);
    setExecError(null);
    const plan = recheck.plan;
    const selectionKey = `${plan.hash}:${gasCheck?.ok ? gasCheck.plan.hash : "plain"}`;
    const commitKey = commitKeys.current.get(selectionKey) ?? `commit-${crypto.randomUUID()}`;
    commitKeys.current.set(selectionKey, commitKey);
    const record: StoredIntent = { intentId: "", sender: quoteSender, recipient: recipientOrSender, outputDecimals: plan.amounts.quoted.decimals, createdAt: Date.now(), fromChain: fromAsset.split("/")[0], toChain: chosenToAsset.split("/")[0]!, toAsset: chosenToAsset, rail: plan.compiled.rail, sourceTxs: [], etaSec: chosen.offer.journey.etaSec ?? null };
    try {
      const r = await executeCheckedPlan(client, { plan, journey: chosen.offer.journey }, recheck.sourceChainId, port, {
        commitKey,
        sender: quoteSender, solanaWallet: wallets.solanaWallet,
        humanAcceptance,
        ...(gasCheck?.ok && gasOffer ? { gasTopUp: { offer: gasOffer.offer, sourceChainId: gasCheck.sourceChainId } } : {}),
        onComposition: (id) => { record.compositionId = id; },
        onCommitted: (id) => { record.intentId = id; intent.track({ ...record }); },
        onSent: (t) => {
          record.sourceTxs = [...record.sourceTxs, { chainId: t.chainId, hash: t.hash, stepId: t.stepId }];
          if (record.intentId) intent.track({ ...record });
        },
        onStep: (id, phase) => setStepNote(phase === "wallet" ? `Confirm in your wallet (${id})` : phase === "confirming" ? `Waiting for confirmation (${id})` : null),
      });
      record.intentId = r.intentId;
      if (r.deposit) setDeposit({ instruction: r.deposit, rail: plan.compiled.rail, sourceAddress: quoteSender, client });
      intent.track({ ...record });
      if (r.waiting.length) setExecError(`Steps still waiting: ${r.waiting.join(", ")}`);
      if (r.gasError) setExecError(`Transfer submitted. Gas top-up: ${r.gasError}`);
      if (r.tracking === "unavailable" || r.tracking === "failed")
        toast.info("Sent. Live tracking for this provider is not linked yet, so the status may stay pending: check the provider's explorer.");
    } catch (e) {
      // the server refused the attempt (4xx) before any transaction left the wallet: nothing moved, so it is not kept in the history
      if (record.intentId && record.sourceTxs.length === 0 && e instanceof CrossV2ApiError && e.status >= 400 && e.status < 500)
        intent.forget(record.intentId, record.sender);
      const v = describeV2Error(e);
      setExecError(v.text);
      setExecErrorRef(v.requestId);
      if (v.requote) quote.refresh();
    } finally {
      setStepNote(null);
      setExecuting(false);
    }
  }

  const toasted = useRef<string | null>(null);
  useEffect(() => {
    if (!intentId || toasted.current === intentId) return;
    if (intent.composition?.state === "delivered_without_gas") { toasted.current = intentId; toast.info("Delivered, gas top-up failed"); }
    else if ((!intent.composition || intent.composition.state === "delivered") && (status?.status === "delivered" || status?.status === "claimed")) { toasted.current = intentId; toast.success("Delivered"); }
  }, [intentId, status?.status, intent.composition?.state]);
  async function claimParked() {
    const err = await intent.claim();
    if (err) toast.error(err);
    else toast.info("Claim sent. The status updates once it confirms.");
  }

  const selectChain = (side: Side, c: PickerChain) => {
    if (side === "from") {
      setFromChainId(c.id);
      setFromToken(defaultToken(c.id, fromToken?.ticker));
    } else {
      setToChainId(c.id);
      setToToken(defaultToken(c.id, toToken?.ticker ?? fromToken?.ticker));
    }
    setPickedPlanId(null);
    setChainPicker(null);
  };
  const [acknowledgedTokens, setAcknowledgedTokens] = useState(readAcknowledgedTokens);
  const [recentVersion, setRecentVersion] = useState(0);
  const selectToken = (side: Side, t: PickerToken) => {
    const chainId = side === "from" ? fromChainId : toChainId;
    const hit = v2Tokens(chainId).find((x) => assetIdOf(x) === t.tokenKey);
    if (side === "from") setFromToken(hit);
    else setToToken(hit);
    if (hit) { rememberRecentToken(chainId, tokenKeyOf(hit)); setRecentVersion((v) => v + 1); }
    setPickedPlanId(null);
    setTokenPicker(null);
  };
  const flip = () => {
    if (!corridors.destinationsFor(toChain.id).some((c) => c.id === fromChain.id)) return;
    setFromChainId(toChainId);
    setToChainId(fromChainId);
    setFromToken(toToken);
    setToToken(fromToken);
    setPickedPlanId(null);
  };
  const chainList = (side: Side): PickerChain[] =>
    (side === "from" ? corridors.sources : destinations).map((c) => ({ id: c.id, name: c.name, ticker: c.ticker, color: c.color, kind: c.kind, tier: c.tier }));
  const pickerTokens = (side: Side): PickerToken[] => {
    const chainId = side === "from" ? fromChainId : toChainId;
    const chainName = side === "from" ? fromChain.name : toChain.name;
    const held = new Map((accountSnapshot.tokens ?? [])
      .filter((b) => b.chainId === chainId)
      .map((b) => [b.isNative ? "native" : (b.address ?? "").toLowerCase(), b]));
    return v2Tokens(chainId).map((t) => {
      const b = held.get(tokenKeyOf(t));
      return {
        tokenKey: assetIdOf(t), address: t.address, ticker: t.ticker, name: t.name, chainId, chainName, logoUrl: t.logoUrl, isNative: t.isNative,
        // Rail-catalog tokens outside our lists carry no label rather than a false "Unverified".
        trust: t.trust ?? (t.isNative ? "verified" : undefined),
        balance: b?.balance, balanceUSD: b?.balanceUSD,
        logo: <TokenLogo ticker={t.ticker} chainId={chainId} address={t.address} logoUrl={t.logoUrl} isNative={t.isNative} size={28} />,
      };
    });
  };
  const recentPickerTokens = (side: Side, list: PickerToken[]): PickerToken[] => {
    void recentVersion; // re-read storage after a pick
    const byKey = new Map(list.map((t) => [tokenKeyOf(t), t]));
    return readRecentTokens(side === "from" ? fromChainId : toChainId).map((k) => byKey.get(k)).filter((t): t is PickerToken => !!t);
  };
  const sameChain = fromChainId === toChainId && !allowSameChain(fromChainId, toChainId);
  // A provider's own fee in the source chain's gas token, sent on top of the transfer (shown before signing).
  const extraNative = chosen?.check.extraNative;
  const extraNativeText = extraNative ? `${formatUnitsShort({ amount: extraNative.toString(), decimals: 18 })} ${fromChain.ticker}` : null;
  // What the user must know before signing the chosen route, in the order it matters (also shown in the confirm modal).
  const routeWarning = !chosen
    ? undefined
    : delivers && isSubstitute
      ? `This route delivers ${ticker(delivers.asset)}, not ${toToken?.ticker ?? "the token you picked"}.`
      : chosenAssessment
        ? `${quote.offers.length ? "This route did not pass the automatic value check" : "No route passed the automatic value check. Compare the routes and pick one"}. Selected: ${offerValueOf(chosen.offer, ticker)?.note ?? chosenAssessment.label}. Reviewing it accepts this.`
        : delivers?.fallback
          ? `If the swap on arrival cannot meet the minimum, you receive at least ${formatUnitsShort({ amount: delivers.fallback.minAmount, decimals: assetInfo(delivers.fallback.asset)?.decimals ?? 6 })} ${ticker(delivers.fallback.asset)} instead.`
          : chosen.offer.journey.outputGuarantee === "estimate_only"
            ? "This route only estimates the output: there is no guaranteed minimum."
            : undefined;
  const notice = wallets.error ? { tone: "error" as const, text: wallets.error } : sameChain
    ? { tone: "error" as const, text: "Pick two different chains for a cross-chain transfer." }
    : quote.error
      ? { tone: "error" as const, text: quote.error }
      : chosen && !chosen.check.ok
        ? { tone: "error" as const, text: `Route failed the local check: ${chosen.check.problems[0]}` }
        : routeWarning
          ? { tone: "info" as const, text: routeWarning }
          : marketPricingDown([...quote.offers, ...quote.withheld].map((o) => o.offer))
            ? { tone: "info" as const, text: "Market pricing is unavailable right now: routes are labelled and values could not be checked." }
            : undefined;
  // A wallet short of the input still sees what the swap would give (an estimate, never a plan to sign).
  const unfundedOut = quote.state === "empty" && quote.unfunded && toToken ? formatUnitsShort({ amount: quote.unfunded.expected, decimals: toToken.decimals }) : null;
  const railsMessage =
    quote.state === "empty"
      ? // The server's own reason text is for integrators: say what the user can do instead.
        quote.substitutes.length
        ? `No route delivers ${toToken?.ticker ?? "this token"} right now. The routes below deliver another token instead.`
        : twoHop
          ? undefined
          : quote.twoHop || quote.belowMinimum.length
            ? "No automatic route: see the options below."
          : unfundedOut
            ? `${sourceBalance ? `This wallet holds ${fromBalanceNum.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${fromToken?.ticker ?? ""}, less` : "This wallet holds less"} than this swap needs. It would give about ${unfundedOut} ${toToken?.ticker ?? ""} (${railDisplayName(quote.unfunded!.rail)}): add funds to the wallet, then refresh to swap.`
            : "No route is available for this transfer right now."
      : quote.error ?? undefined;
  const quoting = Boolean(quoteSender) && (quote.state === "loading" || (quote.state === "refreshing" && quote.forNewInput));
  const routeJourney = chosen?.offer.journey ?? twoHop?.journey;
  const routeHops = useMemo(
    () => (routeJourney ? routeHopsOf(routeJourney, ticker, (c) => v2ChainById(chainIdOfCaip2(c) ?? NaN)) : []),
    [routeJourney, ticker],
  );
  const reviewPreview = useCrossReviewPreview({
    open: showConfirm && walletsReady && !executing,
    steps: checkedPlan?.steps as WireStep[] | undefined,
    account: quoteSender,
    fromTicker: fromToken?.ticker ?? "",
    fromAmount,
    toTicker: chosen ? outToken?.ticker ?? ticker(chosenToAsset) : toToken?.ticker ?? "",
    expected: view?.toAmount ?? "0",
    minimum: view?.minimumReceived,
    toChainName: toChain.name,
  });
  const deliveredLine = status?.deliveredAmount && status.deliveredAsset
    ? `${formatUnitsShort({ amount: status.deliveredAmount, decimals: assetInfo(status.deliveredAsset)?.decimals ?? (intent.stored?.toAsset === status.deliveredAsset ? intent.stored.outputDecimals : undefined) ?? 18 })} ${ticker(status.deliveredAsset)}`
    : null;
  return (
    <div style={{ minHeight: "100vh", background: "#05050c", color: "#fff", fontFamily: "Inter, sans-serif" }}>
      <DappNavbar activeHref="/cross-v2" controls={<>
        <InFlightNav wallet={quoteSender} />
        {walletDisplay && <NetworkSelector name={fromChain.name} color={fromChain.color}
          logo={<ChainLogo chainId={fromChainId} symbol={fromChain.name.slice(0, 3).toUpperCase()} bg={fromChain.color} size={14} />}
          onClick={() => setChainPicker("from")} />}
        <WalletButton connected={Boolean(walletDisplay)} address={walletDisplay?.address} balanceUSD={accountSnapshot.balanceUSD}
          onConnect={requestSourceWallet} onClick={() => setShowAccountModal(true)} />
      </>} />
      <WidgetKitKeyframes />
      <main style={{ maxWidth: 480 + (isMobile ? 32 : 40), margin: "0 auto", padding: isMobile ? "24px 16px 40px" : "38px 20px 48px", display: "flex", flexDirection: "column", alignItems: "center" }}>
        <EmpxCrossWidget
          fromChain={{ id: fromChain.id, name: fromChain.name, color: fromChain.color, logo: <ChainLogo chainId={fromChainId} symbol={fromChain.name.slice(0, 3).toUpperCase()} bg={fromChain.color} size={17} /> }}
          fromToken={fromToken ? { ticker: fromToken.ticker, logo: <TokenLogo ticker={fromToken.ticker} chainId={fromChainId} address={fromToken.address} logoUrl={fromToken.logoUrl} isNative={fromToken.isNative} size={30} /> } : null}
          fromAmount={fromAmount}
          fromBalance={sourceBalance && fromToken ? `${fromBalanceNum.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${fromToken.ticker}` : undefined}
          fromUsdValue={fromPrice != null && Number.isFinite(amountNum) ? amountNum * fromPrice : null}
          onFromAmountChange={(v) => { setFromAmount(v); setPickedPlanId(null); }}
          onSelectFromToken={() => setTokenPicker("from")}
          onSelectFromChain={() => setChainPicker("from")}
          onPercentClick={(pct) => setFromAmount(String(Math.min(spendableNum, (fromBalanceNum * pct) / 100)))}
          toChain={{ id: toChain.id, name: toChain.name, color: toChain.color, logo: <ChainLogo chainId={toChainId} symbol={toChain.name.slice(0, 3).toUpperCase()} bg={toChain.color} size={17} /> }}
          toToken={outToken ? { ticker: outToken.ticker, logo: <TokenLogo ticker={outToken.ticker} chainId={toChainId} address={outToken.address} logoUrl={outToken.logoUrl} isNative={outToken.isNative} size={30} /> } : null}
          toAmount={quoting ? "..." : view?.toAmount ?? unfundedOut ?? "0"}
          toUsdValue={outUsd ?? (view && toPrice != null && outToken === toToken ? Number(view.toAmount.replace(/,/g, "")) * toPrice : null)}
          onSelectToToken={() => setTokenPicker("to")}
          onSelectToChain={() => setChainPicker("to")}
          destinationSlot={<V2AddressFields fromChain={fromChain} toChain={toChain} wallets={wallets} />}
          railName={view?.railName}
          routeHops={routeHops}
          steps={steps}
          railBadge={view?.railBadge}
          protocolFeeBps={view?.protocolFeeBps}
          protocolFeeUSD={view?.protocolFeeUSD}
          bridgeFeeUSD={view?.bridgeFeeUSD}
          relayerFeeUSD={view?.relayerFeeUSD} feeRows={view?.feeRows}
          estimatedTime={view?.estimatedTime}
          minimumReceived={view?.minimumReceived}
          slippageBps={view?.slippageBps}
          rails={routes.cards}
          onSelectRail={pickRoute}
          routesCompact={isMobile}
          onOpenRoute={() => setShowRouteSheet(true)}
          railsFooter={
            sameChain ? undefined : (
              <V2OffersFooter
                gasTopUp={gasOffer ? { offer: gasOffer.offer, reason: quote.gasTopUp!.reason, enabled: gasEnabled, chain: toChain.name, onToggle: () => setGasEnabled(v => !v), noGasLine } : undefined}
                substitutes={quote.substitutes}
                twoHop={twoHopOffer}
                selectedPlanId={chosen ? planIdOf(chosen.offer) : null}
                ticker={ticker}
                onPick={(id) => { const o = [...quote.offers, ...quote.withheld, ...quote.substitutes.flatMap((s) => s.offers)].find((x) => planIdOf(x.offer) === id); setPickedPlanId(o ? routeKeyOf(o.offer) : id); }}
                twoHopSelected={Boolean(twoHop)}
                onPickTwoHop={() => setPickedTwoHop(twoHopKey)}
                belowMinimum={quote.belowMinimum}
                onUseAmount={(m) => { setFromAmount(formatUnits(BigInt(m.amount), m.decimals)); setPickedPlanId(null); }}
              />
            )
          }
          railsState={sameChain ? "idle" : quote.state === "empty" && routes.cards.length ? "ready" : quote.state} railsPending={quote.streaming}
          railsMessage={sameChain ? "Pick two different chains." : railsMessage}
          walletConnected={walletsReady || executing}
          connectLabel={walletAction.label}
          onConnect={() => {
            if (walletAction.kind === "connect-source") void wallets.connect("source");
            else if (walletAction.kind === "connect-destination") void wallets.connect("destination");
            else document.getElementById(walletAction.kind === "enter-source" ? "cross-v2-source-address" : "cross-v2-recipient")?.focus();
          }}
          onSwap={() => { if (!walletsReady) return; if (chosen) setPickedPlanId(routeKeyOf(chosen.offer)); setReviewKey(accountKey); }}
          onFlip={flip}
          swapDisabled={!(chosen?.check.ok || twoHop) || (!port && !sourceIsNative) || executing || sameChain || quoting}
          swapLoading={quoting || executing}
          swapLabel={quoting ? "Fetching route..." : chosen || twoHop ? walletAction.label : twoHopOffer?.check.ok ? "Pick the two-step route" : unfundedOut ? `Not enough ${fromToken?.ticker ?? "funds"}` : "No route"}
          quote={quoteSender && (quote.issuedAt || quote.streaming) ? { issuedAt: quote.issuedAt, validMs: quote.validMs, onRefresh: quote.refresh, refreshing: quote.refreshing, streaming: quote.streaming } : undefined}
          notice={notice}
        />
        {journeyFlow.journeyId && storedJourney && (
          <CrossV2JourneyPanel journeyId={journeyFlow.journeyId}
            j={{ ...journeyFlow.j, stepNote: journeyFlow.j.stepNote ?? (executing ? stepNote : null) }}
            fromChain={storedJourney.fromChain} viaChain={storedJourney.viaChain} toChain={storedJourney.toChain} tail={storedJourney.tail} ticker={ticker}
            deposit={storedJourney.deposit && { ...storedJourney.deposit, client, sourceAddress: storedJourney.sender, account: wallets.source }}
            onDone={() => { journeyFlow.clear(); setPickedTwoHop(null); quote.refresh(); }}
          />
        )}

        {(inFlight || intentId) && (
          <CrossV2ExecutionPanel
            stepNote={stepNote}
            deposit={deposit && { ...deposit, account: wallets.source }}
            intentId={intentId}
            status={status}
            composition={intent.composition}
            delivered={deliveredLine}
            error={execError ?? intent.pollError}
            errorRef={execErrorRef}
            sentTxs={intent.stored?.sourceTxs}
            rail={intent.stored?.rail}
            stored={intent.stored}
            canClaim={Boolean(claimTx(status, sender))}
            claiming={intent.claiming}
            onClaim={() => void claimParked()}
            onDone={() => { setInFlight(false); intent.clear(); setExecError(null); setExecErrorRef(undefined); quote.refresh(); }} onHide={executing ? undefined : () => { setInFlight(false); intent.clear(); }}
          />
        )}
        <TransferHistory entries={intent.history} activeId={intentId} onOpen={(e) => { setExecError(null); intent.track(e); }} onRemove={(e) => intent.forget(e.intentId)} ticker={ticker} />
      </main>
      {wallets.picker && <WalletModal open onClose={wallets.picker.close} wallets={wallets.picker.wallets} onSelect={wallets.picker.select} />}
      {chainPicker && (
        <ChainPicker open onClose={() => setChainPicker(null)} chains={chainList(chainPicker)}selectedId={chainPicker === "from" ? fromChainId : toChainId} mode="cross" onSelect={(c) => selectChain(chainPicker, c)} />
      )}
      {tokenPicker && (
        (() => {
          const list = pickerTokens(tokenPicker);
          const current = tokenPicker === "from" ? fromToken : toToken;
          return (
            <TokenPicker open onClose={() => setTokenPicker(null)} tokens={list} recent={recentPickerTokens(tokenPicker, list)}
              selected={current ? tokenKeyOf(current) : ""} showBalances={Boolean(walletDisplay)} showBadges
              acknowledged={acknowledgedTokens} onAcknowledge={(key) => setAcknowledgedTokens(rememberAcknowledgedToken(key))}
              onSelect={(t) => selectToken(tokenPicker, t)} />
          );
        })()
      )}
      <RouteSheet open={showRouteSheet} onClose={() => setShowRouteSheet(false)} title="Routes" routes={routes.cards}
        onPick={(name) => { pickRoute(name); setShowRouteSheet(false); }} />
      <ConfirmTradeModal
        open={showConfirm && walletsReady}
        onClose={() => setReviewKey(null)}
        onConfirm={execute}
        confirming={executing}
        eyebrow="REVIEW · CROSS-CHAIN · V2"
        title="Confirm transfer"
        fromTicker={fromToken?.ticker ?? ""}
        fromAmount={fromAmount}
        fromChainName={fromChain.name}
        toTicker={chosen ? outToken?.ticker ?? ticker(chosenToAsset) : toToken?.ticker ?? ""}
        toAmount={view?.toAmount ?? "0"}
        toChainName={toChain.name}
        feeRows={view ? [
          { label: "Via rail", value: view.railName },
          ...(swapReview ? [swapReview] : []),
          ...steps.map((r, i) => ({ label: `Step ${i + 1} · ${r.step}`, value: `${r.detail} · ${r.out}${r.valueText ? ` · ${r.valueText}` : ""}` })),
          { label: "Guarantee", value: view.railBadge },
          ...view.feeRows.map((f, i) => ({ ...f, accent: i === 0 })),
          ...(extraNativeText ? [{ label: "Provider fee (gas token)", value: extraNativeText }] : []),
          ...(gasEnabled && gasOffer ? [{ label: "Independent gas top-up", value: `${formatUnitsShort(gasOffer.offer.journey.expectedOutput)} native for ${formatUnitsShort(gasOffer.offer.journey.input)} ${ticker(gasOffer.offer.journey.input.asset)}` }] : []),
          { label: "Est. time", value: view.estimatedTime },
          { label: "Recipient", value: recipientOrSender ? `${recipientOrSender.slice(0, 6)}…${recipientOrSender.slice(-4)}` : "—", muted: true },
          { label: "Minimum received", value: view.minimumReceived, muted: true },
        ] : []}
        quoteIssuedAt={quote.issuedAt ?? undefined}
        quoteValidMs={quote.validMs ?? undefined}
        onRefreshQuote={quote.refresh}
        preview={reviewPreview}
        warning={
          twoHop
            ? swapTailCopy(twoHop, ticker) ?? `Two separate orders: you sign the first now; when it lands, the funds wait in your own wallet on ${viaName} until you sign the second.`
            : routeWarning
        }
      />
      {walletDisplay && (
        <AccountModal
          open={showAccountModal} onClose={() => setShowAccountModal(false)}
          address={walletDisplay.address} providerName={walletDisplay.brand}
          chainName={fromChain.name} chainColor={fromChain.color}
          balanceUSD={accountSnapshot.balanceUSD} portfolioStatus={accountSnapshot.status} activityAvailable={false}
          tokens={accountSnapshot.tokens} networks={accountSnapshot.networks}
          nativeBalance={isEvmDisplay ? connectedBalance.nativeBalance : undefined}
          nativeTicker={isEvmDisplay ? connectedBalance.nativeTicker : undefined}
          explorerUrl={getExplorerAddressUrl(fromChainId, walletDisplay.address) ?? undefined}
          onCopy={() => toast.success("Address copied")}
          onSwitchNetwork={() => { setShowAccountModal(false); setChainPicker("from"); }}
          onSwitchWallet={() => { setShowAccountModal(false); requestSourceWallet(); }}
          onDisconnect={() => { setShowAccountModal(false); wallets.disconnect("source"); }}
        />
      )}

      <DappFooter />
      <Toaster />
    </div>
  );
}
