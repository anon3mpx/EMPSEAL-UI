// ─── SwapPage — same-chain aggregator swap (drop-in /swap replacement) ─────
//
// Page structure:
//   • DappNavbar (responsive — drawer on mobile)
//   • One centred 480px column holding EmpxSwapWidget — identical on desktop
//     and mobile. No page header (the widget carries its own "Swap"
//     eyebrow) and no side panel: quote freshness, route, slippage settings
//     and quote/execution status all live in the widget now.
//
// Wallet connection wired through useWalletConnection() — bridges wagmi v2
// with the design-system WalletModal / WalletButton components.

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { usePublicClient } from "wagmi";
import { parseUnits } from "viem";
import { isSplitApiChain } from "../data/splitApi";
import {
  buildSplitQuoteBranches,
  buildSplitQuoteReviewTx,
  buildSplitQuoteRouteHops,
  formatSplitQuoteMinReceived,
  formatSplitQuoteOutput,
  getSplitQuoteBestRoute,
  getSplitQuoteFreshness,
  getSplitQuotePairType,
  getSplitQuotePriceImpactBps,
  getSplitQuoteRouteLabel,
} from "../data/splitApiAdapters";
import { useSplitApiSwap } from "../hooks/useSplitApiSwap";
import {
  AccountModal,
  ChainLogo,
  ChainPicker,
  ConfirmTradeModal,
  DappFooter,
  DappNavbar,
  ConnectedNetworkSelector,
  Toaster,
  TokenLogo,
  RouteSheet,
  TokenPicker,
  TradeSuccessModal,
  WalletButton,
  WalletModal,
  useIsMobile,
  toast,
  type PickerChain,
  type RouteHop,
} from "../components";

import { useWalletConnection } from "../hooks/useWalletConnection";
import { useV2Balances } from "../hooks/useV2Balances";
import { useAccountSnapshot } from "../hooks/useAccountSnapshot";
import { V2_AGGREGATOR_CHAINS, getV2Chain } from "../data/v2ChainView";
import { getTokensForChain } from "../data/v2TokenView";
import { importedTokenConfig, importedTokensForChain, lookupImportToken, rememberImportedToken } from "../data/importedTokens";
import { getExplorerAddressUrl, getExplorerTxUrl } from "../data/explorers";
import { formatUSD, useUnifiedPrice } from "../hooks/useUnifiedPrice";
import { modeAFeeBps } from "../data/empxRegistry";

import { resolveSwapPageChain } from "../data/swapPageChainState";
import { calculatePriceImpactBps } from "../data/tradeMetrics";
import { formatDisplayAmount } from "../data/displayNumber";
import { autoSlippageBps } from "../data/autoSlippage";
import { swapCta } from "../data/swapCta";
import { tokenKeyOf } from "../data/tokenTrust";
import { readAcknowledgedTokens, readRecentTokens, rememberAcknowledgedToken, rememberRecentToken } from "../data/recentTokens";
import { RouteDiagram, type SlippageMode } from "../swapWidget";
import { preloadTopLogos } from "../data/logoPreload";
import { SUPPORTED_CHAINS } from "../../config/chains";
import { useSwapBalances } from "../../hooks/swap/useSwapBalances";
import { useSwapExecution } from "../../hooks/swap/useSwapExecution";
import { useSwapQuoteFetch } from "../../hooks/swap/useSwapQuoteFetch";
import {
  checkAllowance as legacyCheckAllowance,
  callApprove as legacyCallApprove,
  swapTokens as legacySwapTokens,
} from "../../utils/contractCalls";
import {
  EMPTY_SWAP_TOKEN_ADDRESS,
  buildDirectSwapTradeInfo,
  buildSwapRouteHops,
  buildSwapSplitBranches,
  buildSwapTradeInfo,
  formatPreparedSwapOutput,
  formatSwapQuoteOutput,
  getSwapQuoteFreshness,
  getSwapRouteLabel,
  normalizeSdkPreparedRoute,
  pickToken,
  swapPairType,
  toSwapHookToken,
  type PreparedSwapRoute,
  type SwapHookToken,
} from "../data/swapV2Adapters";

import EmpxSwapWidget, { type SwapNotice } from "../EmpxSwapWidget";
import { ImpactMeter, WidgetKitKeyframes, venueIconUrls } from "../widgetKit";
import InFlightNav from "../../features/cross/v2/InFlightNav";
import { useSwapReviewPreview } from "../../hooks/swap/useSwapReviewPreview";
import { parseSwapPrefill } from "../data/tradePrefill";

const SWAP_CHAINS: PickerChain[] = V2_AGGREGATOR_CHAINS.map((c) => ({
  id: c.id,
  name: c.name,
  color: c.color,
  ticker: c.ticker,
}));

const SWAP_V2_EXECUTION_MODE = "auto";
const SWAP_V2_CONTRACT_API = {
  checkAllowance: legacyCheckAllowance,
  callApprove: legacyCallApprove,
  swapTokens: legacySwapTokens,
};

// ─── Page state ───────────────────────────────────────────────────────────

type SwapAction = "swap" | "wrap" | "unwrap";

function shortHash(hash: string): string {
  if (!hash || hash.length < 12) return hash;
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

function calculateUSDValue(amount: string, price: number | null): number | null {
  const numericAmount = Number(amount.replace(/,/g, ""));
  if (price == null || !Number.isFinite(numericAmount)) return null;
  return numericAmount * price;
}

function getSwapAction(isDirectRoute: boolean, fromToken: SwapHookToken | null): SwapAction {
  if (!isDirectRoute) return "swap";
  return fromToken?.address.toLowerCase() === EMPTY_SWAP_TOKEN_ADDRESS.toLowerCase()
    ? "wrap"
    : "unwrap";
}

// ─── Page component ──────────────────────────────────────────────────────

export default function SwapPage() {
  const isMobile = useIsMobile();

  // Wallet — uses wagmi v2 via the design-system bridge hook
  const { walletState, walletOptions, onSelectWallet, disconnect, switchChain } =
    useWalletConnection();
  const { nativeBalance, nativeTicker } = useV2Balances();
  const accountSnapshot = useAccountSnapshot(walletState.status === "connected" ? walletState.address : null);
  const [showWalletModal, setShowWalletModal] = useState(false);
  const [showChainPicker, setShowChainPicker] = useState(false);
  const [showAccountModal, setShowAccountModal] = useState(false);
  const [showTokenPicker, setShowTokenPicker] = useState<"from" | "to" | null>(null);
  const [showRouteSheet, setShowRouteSheet] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [executionError, setExecutionError] = useState<string | null>(null);
  const swapNotify = useMemo(() => ({ error: (msg: string) => setExecutionError(msg), success: () => {} }), []);

  // Active chain — driven by wallet connection, defaults to Arbitrum
  const defaultChain = SWAP_CHAINS[0]; // Arbitrum (42161) — first in V2_AGGREGATOR_CHAINS
  // A Portfolio "Swap" link (`?chain=&from=&to=&amount=`) is applied once, when its chain is active; then the page is the user's.
  const prefillSearch = useRef<string | null>(window.location.search || null);
  const prefillChainId = useMemo(() => {
    const id = prefillSearch.current ? parseSwapPrefill(prefillSearch.current, []).chainId : undefined;
    return id != null && SWAP_CHAINS.some((c) => c.id === id) ? id : undefined;
  }, []);
  const [selectedChainId, setSelectedChainId] = useState(prefillChainId ?? defaultChain.id);
  const prefillSwitchAsked = useRef(false);
  const prefillAppliedOn = useRef<number | null>(null);
  useEffect(() => {
    if (prefillChainId == null || prefillSwitchAsked.current || walletState.status !== "connected") return;
    prefillSwitchAsked.current = true;
    if (walletState.chain?.id !== prefillChainId) switchChain({ chainId: prefillChainId });
  }, [prefillChainId, walletState, switchChain]);
  const activeChain = resolveSwapPageChain({
    walletState,
    selectedChainId,
    chains: SWAP_CHAINS,
    defaultChain,
  });
  const activeV2Chain = getV2Chain(activeChain.id) ?? V2_AGGREGATOR_CHAINS.find((chain) => chain.id === activeChain.id) ?? V2_AGGREGATOR_CHAINS[0];
  const activeChainConfig = SUPPORTED_CHAINS[activeChain.id];

  // Trade settings
  const [customSlippageBps, setSlippageBps] = useState(50);
  const [slippageMode, setSlippageMode] = useState<SlippageMode>("auto");

  // Swap state — tokens sourced from shared V2 registry.
  const listedTokens: SwapHookToken[] = useMemo(() => {
    const configs = getTokensForChain(activeChain.id);
    return configs.map((token) => toSwapHookToken(token, activeV2Chain));
  }, [activeChain.id, activeV2Chain]);
  // The list plus tokens the user imported by address. Kept apart from
  // listedTokens so an import does not reset the trade below.
  const [importVersion, setImportVersion] = useState(0);
  const tokensForChain: SwapHookToken[] = useMemo(() => {
    const imported = importedTokensForChain(activeChain.id, getTokensForChain(activeChain.id));
    return [...listedTokens, ...imported.map((token) => toSwapHookToken(token, activeV2Chain))];
    // importVersion re-reads storage after an import
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChain.id, activeV2Chain, listedTokens, importVersion]);
  const importClient = usePublicClient({ chainId: activeChain.id });
  const lookupToken = useCallback(async (address: string): Promise<SwapHookToken | null> => {
    if (!importClient) throw new Error(`No RPC for chain ${activeChain.id}`);
    const token = await lookupImportToken(importClient, address);
    return token && toSwapHookToken(importedTokenConfig(activeChain.id, token, getTokensForChain(activeChain.id)), activeV2Chain);
  }, [activeChain.id, activeV2Chain, importClient]);
  const [fromToken, setFromToken] = useState<SwapHookToken | null>(null);
  // Picker rows: the chain's list with the wallet's balances merged in.
  const pickerTokens: SwapHookToken[] = useMemo(() => {
    const held = new Map(accountSnapshot.tokens
      .filter((b) => b.chainId === activeChain.id)
      .map((b) => [b.isNative ? "native" : (b.address ?? "").toLowerCase(), b]));
    return tokensForChain.map((t) => {
      const b = held.get(tokenKeyOf(t));
      return b ? { ...t, balance: b.balance, balanceUSD: b.balanceUSD } : t;
    });
  }, [accountSnapshot.tokens, activeChain.id, tokensForChain]);
  const [recentVersion, setRecentVersion] = useState(0);
  const recentPickerTokens = useMemo(() => {
    const byKey = new Map(pickerTokens.map((t) => [tokenKeyOf(t), t]));
    return readRecentTokens(activeChain.id).map((k) => byKey.get(k)).filter((t): t is SwapHookToken => !!t);
    // recentVersion re-reads storage after a pick
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChain.id, pickerTokens, recentVersion]);
  const [acknowledgedTokens, setAcknowledgedTokens] = useState(readAcknowledgedTokens);
  const [toToken,   setToToken]   = useState<SwapHookToken | null>(null);
  const [fromAmount, setFromAmount] = useState("1");
  const deferredFromAmount = useDeferredValue(fromAmount);

  // Reset tokens when chain changes
  useEffect(() => {
    const toks = listedTokens;
    // Idempotent (StrictMode runs this twice): the link keeps applying on the chain it first applied to, and is dropped once the chain changes.
    if (prefillAppliedOn.current != null && prefillAppliedOn.current !== activeChain.id) prefillSearch.current = null;
    const pending = prefillSearch.current;
    const p = pending ? parseSwapPrefill(pending, toks) : {};
    const applies = pending != null && (p.chainId == null || p.chainId === activeChain.id);
    if (applies) prefillAppliedOn.current = activeChain.id;
    const from = (applies && p.from) || toks[0] || null;
    const to = (applies && p.to && p.to !== from ? p.to : null) ?? toks.find((t) => t !== from) ?? null;
    setFromToken(from);
    setToToken(to);
    setFromAmount((applies && p.amount) || "1");
  }, [activeChain.id, listedTokens]);

  const connectedAddress = walletState.status === "connected" ? walletState.address : undefined;
  const {
    formattedBalance,
    formattedChainBalance,
    formattedChainBalanceTokenB,
    isTokenBalanceLoading,
  } = useSwapBalances({
    address: connectedAddress,
    selectedTokenA: fromToken,
    selectedTokenB: toToken,
  });

  const fromBalance = useMemo(() => {
    if (!walletState.status || walletState.status !== "connected" || !fromToken) return undefined;
    return fromToken.address === EMPTY_SWAP_TOKEN_ADDRESS ? formattedBalance : formattedChainBalance;
  }, [formattedBalance, formattedChainBalance, fromToken, walletState.status]);
  const toBalance = useMemo(() => {
    if (!walletState.status || walletState.status !== "connected" || !toToken) return undefined;
    return toToken.address === EMPTY_SWAP_TOKEN_ADDRESS ? formattedBalance : formattedChainBalanceTokenB;
  }, [formattedBalance, formattedChainBalanceTokenB, toToken, walletState.status]);

  const selectedFromToken = fromToken ? { ...fromToken, balance: fromBalance } : null;
  const selectedToToken = toToken ? { ...toToken, balance: toBalance } : null;

  const pairType = fromToken && toToken ? swapPairType(fromToken, toToken) : "V/V";
  const feeBps = modeAFeeBps(pairType);
  const autoSlippage = autoSlippageBps(pairType);
  // Auto follows the pair; execution, review and min-received all use this value.
  const slippageBps = slippageMode === "auto" ? autoSlippage : customSlippageBps;

  // Direct native↔wrapped wrap/unwrap pairs never go through the Split API.
  const isDirectWrapPair = useMemo(() => {
    const weth = activeChainConfig?.wethAddress?.toLowerCase();
    if (!weth || weth === EMPTY_SWAP_TOKEN_ADDRESS || !fromToken || !toToken) return false;
    const fromAddr = fromToken.address.toLowerCase();
    const toAddr = toToken.address.toLowerCase();
    return (
      (fromAddr === EMPTY_SWAP_TOKEN_ADDRESS && toAddr === weth) ||
      (fromAddr === weth && toAddr === EMPTY_SWAP_TOKEN_ADDRESS)
    );
  }, [activeChainConfig?.wethAddress, fromToken, toToken]);

  // ─── Split Router API — primary path on enabled chains, SDK/local fallback ─
  const splitApiAmountIn = useMemo(() => {
    if (!fromToken) return 0n;
    try {
      return parseUnits(deferredFromAmount.replace(/,/g, "") || "0", Number(fromToken.decimal) || 18);
    } catch {
      return 0n;
    }
  }, [deferredFromAmount, fromToken]);
  const splitApi = useSplitApiSwap({
    enabled: isSplitApiChain(activeChain.id) && !isDirectWrapPair,
    chainId: activeChain.id,
    tokenIn: fromToken?.address,
    tokenOut: toToken?.address,
    amountIn: splitApiAmountIn,
    slippageBps,
    account: connectedAddress,
  });
  const useSplitApi = splitApi.active && !splitApi.quoteError;
  const splitQuote = useSplitApi ? splitApi.quote : null;

  const {
    data: quoteData,
    preparedRoute: rawPreparedRoute,
    quoteLoading,
    splitQuoteLoading,
    quoteFallbackActive,
    quoteError,
    isDirectRoute,
    refreshQuotes,
  } = useSwapQuoteFetch({
    enabled: !useSplitApi,
    chainId: activeChain.id,
    routerAddress: activeChainConfig?.routerAddress,
    wethAddress: activeChainConfig?.wethAddress,
    maxHops: activeChainConfig?.maxHops ?? 3,
    selectedTokenA: fromToken,
    selectedTokenB: toToken,
    debouncedAmountIn: deferredFromAmount,
    recipient: connectedAddress,
    slippageBps,
    pairType,
  });

  const fromPriceAddress = fromToken?.address === EMPTY_SWAP_TOKEN_ADDRESS
    ? activeChainConfig?.wethAddress
    : fromToken?.address;
  const toPriceAddress = toToken?.address === EMPTY_SWAP_TOKEN_ADDRESS
    ? activeChainConfig?.wethAddress
    : toToken?.address;
  const fromTokenPriceUSD = useUnifiedPrice(activeChain.id, fromToken?.ticker, fromPriceAddress);
  const toTokenPriceUSD = useUnifiedPrice(activeChain.id, toToken?.ticker, toPriceAddress);
  const nativePriceUSD = useUnifiedPrice(activeChain.id, nativeTicker, activeChainConfig?.wethAddress);
  const fromUSDValue = calculateUSDValue(fromAmount, fromTokenPriceUSD);
  const protocolFeeUSD = null;
  const preparedRoute: PreparedSwapRoute | null = useMemo(() => {
    if (!rawPreparedRoute || !fromToken || !toToken) return null;
    if (rawPreparedRoute.source === "sdk" && rawPreparedRoute.sdkResult) {
      const normalized = normalizeSdkPreparedRoute({
        prepared: rawPreparedRoute.sdkResult,
        selectedTokenA: fromToken,
        selectedTokenB: toToken,
        tokenOptions: tokensForChain,
        recipient: connectedAddress,
      });
      return {
        ...normalized,
        executionRequest: rawPreparedRoute.executionRequest,
      };
    }

    const tradeInfo = isDirectRoute
      ? buildDirectSwapTradeInfo({
          amountIn: deferredFromAmount,
          selectedTokenA: fromToken,
          selectedTokenB: toToken,
        })
      : buildSwapTradeInfo({
          quote: rawPreparedRoute.quote,
          selectedTokenA: fromToken,
          selectedTokenB: toToken,
          tokenOptions: tokensForChain,
          slippageBps,
          protocolFeeBps: feeBps,
        });
    return tradeInfo
      ? {
          source: "local",
          routing: "single",
          tradeInfo,
          recipient: connectedAddress,
          sdkError: rawPreparedRoute.sdkError,
        }
      : null;
  }, [
    connectedAddress,
    deferredFromAmount,
    feeBps,
    fromToken,
    isDirectRoute,
    rawPreparedRoute,
    slippageBps,
    toToken,
    tokensForChain,
  ]);
  const quoteTradeInfo = preparedRoute?.tradeInfo ?? null;
  const activePairType = getSplitQuotePairType(splitQuote, pairType);
  const activeFeeBps = splitQuote ? splitQuote.feeBps : feeBps;
  const toDecimals = toToken?.decimal ?? 18;
  const toAmount = useMemo(
    () => (isDirectRoute
      ? fromAmount
      : useSplitApi
        ? formatSplitQuoteOutput(splitQuote, toDecimals)
        : formatPreparedSwapOutput(preparedRoute, quoteData, toDecimals)),
    [fromAmount, isDirectRoute, preparedRoute, quoteData, splitQuote, toDecimals, useSplitApi],
  );
  const toUSDValue = calculateUSDValue(toAmount, toTokenPriceUSD);
  const toAmountDisplay = toAmount ? formatDisplayAmount(toAmount) : toAmount;
  const totalCostUsd = fromUSDValue != null && toUSDValue != null ? Math.max(0, fromUSDValue - toUSDValue) : null;
  const priceImpactBps = getSplitQuotePriceImpactBps(
    calculatePriceImpactBps(fromUSDValue, toUSDValue),
    splitQuote,
  );
  const minimumReceived = useMemo(
    () => (useSplitApi
      ? formatSplitQuoteMinReceived(splitQuote, toDecimals)
      : formatSwapQuoteOutput(
        quoteTradeInfo
          ? { amounts: [quoteTradeInfo.amountIn, quoteTradeInfo.amountOut], path: quoteTradeInfo.path, adapters: quoteTradeInfo.adapters }
          : null,
        toDecimals,
      )),
    [quoteTradeInfo, splitQuote, toDecimals, useSplitApi],
  );
  const quoteFreshness = useMemo(
    () => (useSplitApi
      ? getSplitQuoteFreshness(splitQuote, splitApi.issuedAt)
      : getSwapQuoteFreshness(quoteTradeInfo)),
    [quoteTradeInfo, splitApi.issuedAt, splitQuote, useSplitApi],
  );
  const routeHops: RouteHop[] | undefined = useMemo(
    () => (useSplitApi
      ? buildSplitQuoteRouteHops(splitQuote, activeV2Chain, fromToken, toToken, tokensForChain)
      : preparedRoute?.routing === "single"
        ? buildSwapRouteHops(quoteTradeInfo, activeV2Chain)
        : undefined),
    [activeV2Chain, fromToken, preparedRoute?.routing, quoteTradeInfo, splitQuote, toToken, tokensForChain, useSplitApi],
  );
  const splitBranches = useMemo(
    () => (useSplitApi
      ? buildSplitQuoteBranches(splitQuote, activeChain.id, tokensForChain)
      : buildSwapSplitBranches(preparedRoute, activeChain.id)),
    [activeChain.id, preparedRoute, splitQuote, tokensForChain, useSplitApi],
  );
  const routeLabel = useSplitApi
    ? getSplitQuoteRouteLabel(splitQuote)
    : getSwapRouteLabel(preparedRoute);
  const routeVenueLogos = useMemo(() => {
    const venues = splitBranches?.map((branch) => branch.via) ?? routeHops?.map((hop) => hop.via) ?? [];
    return venueIconUrls(venues.filter((venue): venue is string => !!venue).join(" → "));
  }, [routeHops, splitBranches]);
  const swapAction = getSwapAction(isDirectRoute, fromToken);
  const swapActionLabel = swapAction === "swap"
    ? "Swap"
    : `${swapAction === "wrap" ? "Wrap" : "Unwrap"} ${fromToken?.ticker ?? "token"}`;
  const bestRoute = useMemo(() => {
    if (useSplitApi) return getSplitQuoteBestRoute(splitQuote);
    if (preparedRoute?.routing === "split") {
      return `${preparedRoute.splits?.length ?? 0} route SDK split`;
    }
    if (isDirectRoute) return `Native ${swapAction}`;
    if (quoteTradeInfo?.pathTokens?.length) {
      return `${Math.max(quoteTradeInfo.pathTokens.length - 1, 1)} hop ${preparedRoute?.source === "local" ? "local fallback" : "SDK route"}`;
    }
    return undefined;
  }, [isDirectRoute, preparedRoute?.routing, preparedRoute?.source, preparedRoute?.splits?.length, quoteTradeInfo?.pathTokens, splitQuote, swapAction, useSplitApi]);

  const isQuoteLoading = useSplitApi ? splitApi.loading && !splitQuote : quoteLoading;
  const isRefreshingQuote = deferredFromAmount !== fromAmount || isQuoteLoading;
  const {
    swapStatus: sdkSwapStatus,
    swapHash: sdkSwapHash,
    needsApproval: sdkNeedsApproval,
    executionError: swapExecutionError,
    handleApprove,
    confirmSwap,
  } = useSwapExecution({
    chainId: activeChain.id,
    address: connectedAddress,
    selectedTokenA: fromToken,
    selectedTokenB: toToken,
    amountIn: fromAmount,
    debouncedAmountIn: useSplitApi ? "" : deferredFromAmount,
    tradeInfo: quoteTradeInfo,
    preparedRoute,
    protocolFee: feeBps,
    isRefreshingQuote,
    swapContractApi: SWAP_V2_CONTRACT_API,
    executionMode: SWAP_V2_EXECUTION_MODE,
    onSwapSubmitted: () => {
      setShowConfirm(false);
      setShowSuccess(true);
      setExecutionError(null);
    },
    // No toasts on this page: errors land in the notice line and the review
    // modal's warning, success in TradeSuccessModal.
    notify: swapNotify,
  });
  const swapStatus = useSplitApi ? splitApi.status : sdkSwapStatus;
  const swapHash = useSplitApi ? splitApi.txHash : sdkSwapHash;
  const needsApproval = useSplitApi ? splitApi.needsApproval : sdkNeedsApproval;
  const isExecuting = ["APPROVING", "WAITING_FOR_CONFIRMATION", "SWAPPING"].includes(swapStatus);
  const splitReviewTx = useMemo(
    () => (useSplitApi ? buildSplitQuoteReviewTx(splitQuote, splitApi.quoteRecipient, connectedAddress) : null),
    [connectedAddress, splitApi.quoteRecipient, splitQuote, useSplitApi],
  );
  const reviewPreview = useSwapReviewPreview({
    open: showConfirm && !isExecuting,
    chainId: activeChain.id,
    account: connectedAddress,
    preparedRoute: useSplitApi ? null : preparedRoute,
    directTx: splitReviewTx,
    approvalSpenderLabel: useSplitApi ? "EMPX split executor" : "EMPX router",
    needsApproval: Boolean(needsApproval),
    fromTicker: fromToken?.ticker ?? "",
    fromAmount,
    toTicker: toToken?.ticker ?? "",
    expected: toAmountDisplay,
    minimum: minimumReceived || undefined,
    nativeUsd: nativePriceUSD,
  });
  const hasQuote = useSplitApi ? !!splitQuote : !!preparedRoute && !!quoteTradeInfo;
  const canOpenConfirm = hasQuote && Number(fromAmount.replace(/,/g, "")) > 0;
  const cta = swapCta({
    walletConnected: walletState.status === "connected",
    amountEntered: Number(fromAmount.replace(/,/g, "")) > 0,
    quoteLoading: isQuoteLoading,
    hasQuote,
    balance: selectedFromToken?.balance,
    amount: fromAmount,
    fromTicker: fromToken?.ticker,
    action: swapAction,
  });

  // One status line under the quote row — replaces the old side panel's
  // quote-source pill and error text.
  const quoteNotice: SwapNotice | undefined = executionError
    ? { tone: "error", text: executionError }
    : useSplitApi
      ? (splitQuote?.mode === "split" && splitQuote.improvementBps > 0
        ? { tone: "info", text: `Split route saves +${(splitQuote.improvementBps / 100).toFixed(2)}% across ${splitQuote.legs.length} legs.` }
        : !splitQuote && splitApi.loading
          ? { tone: "info", text: "Finding best split route…" }
          : undefined)
    : splitApi.active && splitApi.quoteError
      ? { tone: "info", text: `Split router unavailable (${splitApi.quoteError}) — using standard route.` }
    : quoteError && !quoteLoading
      ? { tone: "error", text: "SDK and local route preparation failed. Refresh the quote or try a different amount." }
      : splitQuoteLoading
        ? { tone: "info", text: "Optimizing for a split route…" }
        : quoteFallbackActive
          ? { tone: "info", text: "Quoted via the local fallback router — SDK route unavailable." }
          : undefined;

  const numericFromAmount = Number(fromAmount.replace(/,/g, ""));
  const numericToAmount = Number(toAmount.replace(/,/g, ""));
  const rate = fromToken && toToken && numericFromAmount > 0 && numericToAmount > 0
    ? `1 ${fromToken.ticker} = ${(numericToAmount / numericFromAmount).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${toToken.ticker}`
    : undefined;

  // Flip
  const flipTokens = () => {
    setFromToken(toToken);
    setToToken(fromToken);
    setFromAmount(toAmount);
  };

  // Submit flow
  const onSwap = () => {
    if (walletState.status !== "connected") {
      setShowWalletModal(true);
      return;
    }
    if (!canOpenConfirm || cta.disabled) return;
    setExecutionError(null);
    setShowConfirm(true);
  };

  useEffect(() => {
    if (swapStatus === "ERROR") {
      setExecutionError(
        (useSplitApi ? splitApi.executionError : swapExecutionError) ??
          "Swap failed. Check wallet status, quote freshness, and token approval, then retry.",
      );
    }
  }, [splitApi.executionError, swapExecutionError, swapStatus, useSplitApi]);

  useEffect(() => {
    if (quoteTradeInfo?.quoteId || splitApi.issuedAt) setExecutionError(null);
  }, [quoteTradeInfo?.quoteId, splitApi.issuedAt]);

  useEffect(() => {
    preloadTopLogos(activeChain.id);
  }, [activeChain.id]);

  return (
    <div style={{ minHeight: "100vh", background: "#05050c", color: "#fff", fontFamily: "Inter, sans-serif" }}>
      <DappNavbar
        activeHref="/swap-v2"
        controls={
          <>
            <InFlightNav wallet={walletState.status === "connected" ? walletState.address : undefined} />
            <ConnectedNetworkSelector walletState={walletState} onClick={() => setShowChainPicker(true)} />
            <WalletButton
              connected={walletState.status === "connected"}
              address={walletState.status === "connected" ? walletState.address : undefined}
              balanceUSD={accountSnapshot.balanceUSD}
              onConnect={() => setShowWalletModal(true)}
              onClick={() => setShowAccountModal(true)}
            />
          </>
        }
      />

      <WidgetKitKeyframes />

      {/* Single centred 480px column — identical desktop and mobile. 480 is
          the widget's measure, so the column is 480 + its own padding. */}
      <main
        style={{
          maxWidth: 480 + (isMobile ? 32 : 40),
          margin: "0 auto",
          padding: isMobile ? "24px 16px 40px" : "38px 20px 48px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        <EmpxSwapWidget
          layout="compact"
          totalCostUsd={totalCostUsd}
          onOpenRoute={() => setShowRouteSheet(true)}
          slippageMode={slippageMode}
          autoSlippageBps={autoSlippage}
          onSlippageModeChange={setSlippageMode}
          chain={{
            ...activeChain,
            logo: (
              <ChainLogo
                chainId={activeChain.id}
                symbol={activeChain.name.slice(0, 3).toUpperCase()}
                bg={activeChain.color}
                size={17}
              />
            ),
          }}
          onSelectChain={() => setShowChainPicker(true)}
          fromToken={fromToken ? {
            ticker: fromToken.ticker,
            address: fromToken.address,
            decimals: fromToken.decimal,
            logo: (
              <TokenLogo
                ticker={fromToken.ticker}
                chainId={fromToken.chainId}
                address={fromToken.address}
                logoUrl={fromToken.logoUrl}
                isNative={fromToken.isNative}
                size={30}
              />
            ),
          } : null}
          fromAmount={fromAmount}
          fromBalance={isTokenBalanceLoading ? "Loading..." : selectedFromToken?.balance}
          fromUsdValue={fromUSDValue}
          onFromAmountChange={setFromAmount}
          onSelectFromToken={() => setShowTokenPicker("from")}
          onPercentClick={(pct) => {
            const bal = Number((selectedFromToken?.balance || "0").replace(/,/g, ""));
            if (Number.isFinite(bal)) setFromAmount(String((bal * pct) / 100));
          }}
          toToken={toToken ? {
            ticker: toToken.ticker,
            address: toToken.address,
            decimals: toToken.decimal,
            logo: (
              <TokenLogo
                ticker={toToken.ticker}
                chainId={toToken.chainId}
                address={toToken.address}
                logoUrl={toToken.logoUrl}
                isNative={toToken.isNative}
                size={30}
              />
            ),
          } : null}
          toAmount={toAmountDisplay}
          toUsdValue={toUSDValue}
          onSelectToToken={() => setShowTokenPicker("to")}
          rate={rate}
          pairType={activePairType}
          protocolFeeBps={activeFeeBps}
          protocolFeeUSD={protocolFeeUSD ?? undefined}
          bestRoute={bestRoute}
          routeLabel={routeLabel}
          minimumReceived={`${minimumReceived} ${toToken?.ticker || ""}`}
          slippageBps={slippageBps}
          priceImpactBps={priceImpactBps}
          routeHops={routeHops}
          splitBranches={splitBranches}
          onSlippageChange={(bps) => {
            setSlippageBps(bps);
            toast.info(`Slippage set to ${(bps / 100).toFixed(2)}%`);
          }}
          quote={walletState.status === "connected" && quoteFreshness ? {
            issuedAt: quoteFreshness.issuedAt,
            validMs: quoteFreshness.validMs,
            onRefresh: () => {
              if (useSplitApi) splitApi.refresh();
              else void refreshQuotes();
            },
            // Never swap the route out from under an open review or a tx in flight.
            paused: showConfirm || isExecuting,
          } : undefined}
          notice={walletState.status === "connected" ? quoteNotice : undefined}
          swapDisabled={cta.disabled || isRefreshingQuote}
          swapLoading={isQuoteLoading && !hasQuote}
          walletConnected={walletState.status === "connected"}
          onConnect={() => setShowWalletModal(true)}
          onSwap={onSwap}
          onFlip={flipTokens}
          swapLabel={cta.label}
        />
      </main>

      {/* ─── Overlays ─────────────────────────────────────────────────── */}

      <WalletModal
        open={showWalletModal}
        onClose={() => setShowWalletModal(false)}
        wallets={walletOptions}
        onSelect={(w) => {
          setShowWalletModal(false);
          onSelectWallet(w);
        }}
      />

      <ChainPicker
        open={showChainPicker}
        onClose={() => setShowChainPicker(false)}
        chains={SWAP_CHAINS.map((c) => ({
          ...c,
        }))}
        selectedId={activeChain.id}
        mode="swap"
        onSelect={(c) => {
          setShowChainPicker(false);
          setSelectedChainId(c.id);
          if (walletState.status === "connected") {
            switchChain({ chainId: c.id });
          }
        }}
      />

      {showTokenPicker && (
        <TokenPicker
          open={!!showTokenPicker}
          onClose={() => setShowTokenPicker(null)}
          tokens={pickerTokens}
          recent={recentPickerTokens}
          chains={[{ name: activeChain.name, color: activeChain.color }]}
          selected={(() => { const t = showTokenPicker === "from" ? fromToken : toToken; return t ? tokenKeyOf(t) : ""; })()}
          showBalances={walletState.status === "connected"}
          showBadges
          acknowledged={acknowledgedTokens}
          onAcknowledge={(key) => setAcknowledgedTokens(rememberAcknowledgedToken(key))}
          onLookup={lookupToken}
          onSelect={(t) => {
            // The exact row clicked: a look-alike never resolves to the first token with its ticker.
            // A token found by address is not in the list yet; the picker passes back the one lookupToken returned.
            const nextToken = pickToken(tokensForChain, t) ?? ((t as SwapHookToken).imported ? (t as SwapHookToken) : null);
            if (!nextToken) return;
            if (nextToken.imported) {
              rememberImportedToken(activeChain.id, nextToken);
              setImportVersion((v) => v + 1);
            }
            if (showTokenPicker === "from") setFromToken(nextToken);
            else setToToken(nextToken);
            rememberRecentToken(activeChain.id, tokenKeyOf(nextToken));
            setRecentVersion((v) => v + 1);
            setShowTokenPicker(null);
          }}
        />
      )}

      {/* One route until the SDK returns alternatives (gate G3); the sheet already
          takes a list. Output and time only: cost stays in the Total cost stat. */}
      <RouteSheet
        open={showRouteSheet}
        onClose={() => setShowRouteSheet(false)}
        title="Route"
        routes={hasQuote && toToken ? [{
          name: splitQuote?.mode === "split"
            ? `${splitQuote.legs.length}-way split`
            : (routeLabel ?? "Best route"),
          tag: splitQuote?.mode === "split" && splitQuote.improvementBps > 0
            ? `+${(splitQuote.improvementBps / 100).toFixed(2)}%`
            : undefined,
          mode: "A",
          outAmount: `${toAmountDisplay} ${toToken.ticker}`,
          eta: "~1 block",
          isActive: true,
          logos: routeVenueLogos,
        }] : []}
        detail={(
          <>
            <RouteDiagram
              fromLogo={fromToken ? <TokenLogo ticker={fromToken.ticker} chainId={fromToken.chainId} address={fromToken.address} logoUrl={fromToken.logoUrl} isNative={fromToken.isNative} size={20} /> : undefined}
              fromTicker={fromToken?.ticker}
              toLogo={toToken ? <TokenLogo ticker={toToken.ticker} chainId={toToken.chainId} address={toToken.address} logoUrl={toToken.logoUrl} isNative={toToken.isNative} size={20} /> : undefined}
              toTicker={toToken?.ticker}
              splitBranches={splitBranches}
              routeHops={routeHops}
              bestRoute={bestRoute}
            />
            {priceImpactBps != null && <ImpactMeter bps={priceImpactBps} />}
          </>
        )}
      />

      <ConfirmTradeModal
        open={showConfirm}
        onClose={() => {
          setShowConfirm(false);
          setExecutionError(null);
          if (splitApi.status === "ERROR") splitApi.resetExecution();
        }}
        onConfirm={() => {
          setExecutionError(null);
          if (useSplitApi) {
            void splitApi.execute().then((hash) => {
              if (!hash) return;
              setShowConfirm(false);
              setShowSuccess(true);
            });
            return;
          }
          void (needsApproval ? handleApprove() : confirmSwap());
        }}
        confirming={isExecuting}
        eyebrow={`REVIEW · ${swapAction.toUpperCase()}`}
        title={`Confirm ${swapAction}`}
        confirmLabel={needsApproval ? `Approve and ${swapAction}` : `Confirm ${swapAction}`}
        fromTicker={fromToken?.ticker || ""}
        fromAmount={fromAmount}
        fromUsdValue={fromUSDValue ?? undefined}
        fromChainName={activeChain.name}
        toTicker={toToken?.ticker || ""}
        toAmount={toAmountDisplay}
        toUsdValue={toUSDValue ?? undefined}
        toChainName={activeChain.name}
        routeHops={routeHops}
        routeLabel={routeLabel}
        splitBranches={splitBranches}
        feeRows={[
          { label: "Pair type",     value: activePairType.replace("/", " / ") },
          { label: "Protocol fee",  value: `${activeFeeBps} bps`, sub: protocolFeeUSD == null ? undefined : `· ${formatUSD(protocolFeeUSD)}`, accent: true },
          ...(splitQuote ? [{ label: "Split executor", value: shortHash(splitQuote.splitExecutor ?? ""), muted: true }] : []),
          { label: "Best route",    value: bestRoute ?? "SDK route unavailable" },
          ...(routeLabel ? [{ label: "Route type", value: routeLabel, accent: true as const }] : []),
          { label: "Min. received", value: `${minimumReceived} ${toToken?.ticker || ""}`, muted: true },
          { label: "Slippage",      value: `${(slippageBps / 100).toFixed(2)}%`, muted: true },
          ...(priceImpactBps !== undefined
            ? [{ label: "Price impact", value: `${(priceImpactBps / 100).toFixed(2)}%`, muted: true, accent: priceImpactBps > 100 }]
            : []),
          ...(needsApproval ? [{ label: "Approval", value: `${fromToken?.ticker ?? "Token"} approval required`, accent: true as const }] : []),
        ]}
        quoteIssuedAt={quoteFreshness?.issuedAt}
        quoteValidMs={quoteFreshness?.validMs}
        onRefreshQuote={() => {
          if (useSplitApi) splitApi.refresh();
          else void refreshQuotes();
        }}
        warning={executionError ?? undefined}
        preview={reviewPreview}
      />

      <TradeSuccessModal
        open={showSuccess}
        onClose={() => setShowSuccess(false)}
        kind="SWAP"
        fromTicker={fromToken?.ticker || ""}
        fromAmount={fromAmount}
        fromChainName={activeChain.name}
        toTicker={toToken?.ticker || ""}
        toAmount={toAmountDisplay}
        toChainName={activeChain.name}
        message={`${toToken?.ticker || "Tokens"} arrived in your wallet`}
        timeline={[
          { label: "Wallet confirmation", description: `${activeChain.name} transaction submitted`, state: "complete" },
          { label: "DEX execution",       description: bestRoute ?? "SDK route executed",             state: "complete" },
          { label: "Tokens delivered",    description: `${toToken?.ticker || "Tokens"} in wallet`,   state: "complete" },
        ]}
        txHashes={swapHash ? [
          {
            label: "Swap tx",
            chainName: activeChain.name,
            chainColor: activeChain.color,
            hashShort: shortHash(swapHash),
            url: getExplorerTxUrl(activeChain.id, swapHash) ?? undefined,
          },
        ] : []}
        onNewTrade={() => setShowSuccess(false)}
        onViewPortfolio={() => { setShowSuccess(false); toast.info("Navigate to /portfolio-v2"); }}
      />

      {walletState.status === "connected" && (
        <AccountModal
          open={showAccountModal}
          onClose={() => setShowAccountModal(false)}
          address={walletState.address}
          providerName={walletState.providerName}
          chainName={walletState.chain.name}
          chainColor={walletState.chain.color}
          balanceUSD={accountSnapshot.balanceUSD}
          portfolioStatus={accountSnapshot.status}
          activityAvailable={false}
          tokens={accountSnapshot.tokens}
          networks={accountSnapshot.networks}
          nativeBalance={nativeBalance}
          nativeTicker={nativeTicker}
          explorerUrl={getExplorerAddressUrl(walletState.chain.id, walletState.address) ?? undefined}
          onCopy={() => toast.success("Address copied")}
          onSwitchNetwork={() => { setShowAccountModal(false); setShowChainPicker(true); }}
          onSwitchWallet={() => { setShowAccountModal(false); setShowWalletModal(true); }}
          onDisconnect={() => {
            setShowAccountModal(false);
            disconnect();
            toast.info("Wallet disconnected");
          }}
        />
      )}

      <DappFooter />
      <Toaster />
    </div>
  );
}
