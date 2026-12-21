// ─── Split Router API presentation adapters ───────────────────────────────
//
// Pure functions that map a verified SplitQuote into the exact display shapes
// consumed by SwapPage, EmpxSwapWidget, RouteDiagram, RouteSheet, and
// ConfirmTradeModal. Kept separate from React/wagmi so all formatting and
// routing visuals stay deterministic and unit-testable.

import { formatUnits } from "viem";
import type { RouteHop, SplitBranch } from "../components";
import { formatDisplayAmount } from "./displayNumber";
import type { SplitQuote, SplitQuoteLeg } from "./splitApi";
import {
  resolveAdapterDisplayName,
  type SwapHookToken,
  type SwapQuoteFreshness,
} from "./swapV2Adapters";
import type { V2ChainConfig } from "./v2ChainView";

/** Target UI re-quote cadence (12–15s per integration guide). */
export const SPLIT_QUOTE_POLL_MS = 15_000;
/** Safety buffer before `quote.deadline` (never submit past `deadline - 15s`). */
export const SPLIT_QUOTE_DEADLINE_BUFFER_MS = 15_000;

function shortAddress(address: string): string {
  if (!address || address.length < 10) return address || "TOKEN";
  return `${address.slice(0, 6)}…`;
}

function tickerLookup(tokens: ReadonlyArray<Pick<SwapHookToken, "address" | "ticker">>) {
  const byAddress = new Map(tokens.map((t) => [t.address.toLowerCase(), t.ticker]));
  return (address: string) => byAddress.get(address.toLowerCase()) ?? shortAddress(address);
}

/** Human-readable venue label for a single split leg, honoring direct Uniswap V4 pool legs. */
export function resolveSplitLegVenue(chainId: number, leg: SplitQuoteLeg): string {
  if ((leg.v4Pool?.tickSpacing ?? 0) > 0) return "Uniswap V4";
  const names = leg.adapters
    .map((adapter) => resolveAdapterDisplayName(chainId, adapter) ?? "Unknown venue")
    .filter(Boolean);
  return names.length > 0 ? names.join(" → ") : "Unknown venue";
}

export function formatSplitQuoteOutput(quote: SplitQuote | null | undefined, outputDecimals: number): string {
  if (!quote) return "0";
  return formatUnits(BigInt(quote.amountOut), outputDecimals);
}

export function formatSplitQuoteMinReceived(quote: SplitQuote | null | undefined, outputDecimals: number): string {
  if (!quote) return "0";
  return formatDisplayAmount(formatUnits(BigInt(quote.minAmountOut), outputDecimals));
}

/**
 * Quote countdown window: defaults to 15s re-quote cadence, clamped so it
 * always expires at least 15s before the quote's on-chain `deadline`.
 */
export function getSplitQuoteFreshness(
  quote: Pick<SplitQuote, "deadline"> | null | undefined,
  issuedAt: number | null | undefined,
): SwapQuoteFreshness | null {
  if (!quote || !issuedAt || !Number.isFinite(issuedAt) || issuedAt <= 0) return null;
  let validMs = SPLIT_QUOTE_POLL_MS;
  if (Number.isFinite(quote.deadline) && quote.deadline > 0) {
    const safeWindowMs = quote.deadline * 1000 - issuedAt - SPLIT_QUOTE_DEADLINE_BUFFER_MS;
    validMs = Math.max(1_000, Math.min(SPLIT_QUOTE_POLL_MS, safeWindowMs));
  }
  return { issuedAt, validMs };
}

const V4_DYNAMIC_FEE_FLAG = 0x800000;

/** Formats a Uniswap V4 fee (in pips, 1e6 = 100%) into a compact tier label. */
export function formatV4PoolFee(fee: number | null | undefined): string | undefined {
  if (fee == null || !Number.isFinite(fee) || fee <= 0) return undefined;
  if (fee === V4_DYNAMIC_FEE_FLAG) return "Dynamic";
  if (fee >= 1_000_000) return undefined;
  const pct = fee / 10_000;
  return `${pct % 1 === 0 ? pct.toFixed(0) : pct.toFixed(2).replace(/0+$/, "")}%`;
}

/** Multi-leg branches for SplitRouteVisualization / RouteDiagram (returns undefined for single-leg routes). */
export function buildSplitQuoteBranches(
  quote: SplitQuote | null | undefined,
  chainId: number,
  tokenOptions: ReadonlyArray<Pick<SwapHookToken, "address" | "ticker">>,
): SplitBranch[] | undefined {
  if (!quote || quote.legs.length <= 1) return undefined;
  const tickerOf = tickerLookup(tokenOptions);
  return quote.legs.map((leg) => {
    const detail = (leg.v4Pool?.tickSpacing ?? 0) > 0 ? formatV4PoolFee(leg.v4Pool?.fee) : undefined;
    return {
      pct: leg.shareBps / 100,
      via: resolveSplitLegVenue(chainId, leg),
      intermediateTickers: leg.path.slice(1, -1).map(tickerOf),
      ...(detail ? { detail } : {}),
    };
  });
}

/** Single-leg hop list for RouteVisualization (returns undefined for multi-leg splits). */
export function buildSplitQuoteRouteHops(
  quote: SplitQuote | null | undefined,
  chain: Pick<V2ChainConfig, "id" | "name" | "color">,
  fromToken: Pick<SwapHookToken, "ticker"> | null | undefined,
  toToken: Pick<SwapHookToken, "ticker"> | null | undefined,
  tokenOptions: ReadonlyArray<Pick<SwapHookToken, "address" | "ticker">>,
): RouteHop[] | undefined {
  if (!quote || quote.legs.length !== 1) return undefined;
  const leg = quote.legs[0]!;
  const isDirectV4 = (leg.v4Pool?.tickSpacing ?? 0) > 0;
  const tickerOf = tickerLookup(tokenOptions);

  if (leg.path.length < 2) {
    if (!fromToken || !toToken) return undefined;
    return [
      { ticker: fromToken.ticker, chainName: chain.name, chainColor: chain.color, via: resolveSplitLegVenue(chain.id, leg) },
      { ticker: toToken.ticker, chainName: chain.name, chainColor: chain.color, via: undefined },
    ];
  }

  return leg.path.map((address, index) => {
    const isFirst = index === 0;
    const isLast = index === leg.path.length - 1;
    const ticker = isFirst
      ? (fromToken?.ticker ?? tickerOf(address))
      : isLast
        ? (toToken?.ticker ?? tickerOf(address))
        : tickerOf(address);
    const via = isLast
      ? undefined
      : isDirectV4 && leg.path.length === 2
        ? "Uniswap V4"
        : resolveAdapterDisplayName(chain.id, leg.adapters[index]) ?? (isDirectV4 ? "Uniswap V4" : undefined);
    return {
      ticker,
      chainName: chain.name,
      chainColor: chain.color,
      via,
    };
  });
}

export function getSplitQuoteRouteLabel(quote: SplitQuote | null | undefined): string | undefined {
  if (!quote) return undefined;
  if (quote.mode === "split" && quote.improvementBps > 0) {
    return `+${(quote.improvementBps / 100).toFixed(2)}% via ${quote.legs.length}-way split`;
  }
  if (quote.mode === "split") {
    return `${quote.legs.length}-way split`;
  }
  return "Best route";
}

export function getSplitQuoteBestRoute(quote: SplitQuote | null | undefined): string | undefined {
  if (!quote) return undefined;
  if (quote.mode === "split") {
    return `${quote.legs.length}-way split · Split API`;
  }
  const singleLeg = quote.legs[0];
  if (singleLeg && (singleLeg.v4Pool?.tickSpacing ?? 0) > 0) {
    return "Uniswap V4 · Split API";
  }
  return "Single route · Split API";
}

/** Maps the Split API's pair-tier feeBps (9 S/S, 15 V/S, 28 V/V) back to a display pairType. */
export function getSplitQuotePairType(
  quote: Pick<SplitQuote, "feeBps"> | null | undefined,
  fallback: "V/V" | "V/S" | "S/S",
): "V/V" | "V/S" | "S/S" {
  if (!quote) return fallback;
  if (quote.feeBps === 9) return "S/S";
  if (quote.feeBps === 15) return "V/S";
  if (quote.feeBps === 28) return "V/V";
  return fallback;
}

/** Prefers USD-derived impact when available, falling back to the API's on-chain priceImpactBps. */
export function getSplitQuotePriceImpactBps(
  usdImpactBps: number | undefined,
  quote: Pick<SplitQuote, "priceImpactBps"> | null | undefined,
): number | undefined {
  if (usdImpactBps != null) return usdImpactBps;
  if (quote?.priceImpactBps != null && Number.isFinite(quote.priceImpactBps)) {
    return Math.max(0, Math.round(quote.priceImpactBps));
  }
  return undefined;
}

/** Ready-to-simulate tx for ConfirmTradeModal's `previewTx`, only when quoted for the connected wallet. */
export function buildSplitQuoteReviewTx(
  quote: SplitQuote | null | undefined,
  quoteRecipient: string | null | undefined,
  connectedAccount: string | null | undefined,
): { to: string; data: string; value: string } | null {
  if (!quote?.splitExecutor || !quoteRecipient || !connectedAccount) return null;
  if (quoteRecipient.toLowerCase() !== connectedAccount.toLowerCase()) return null;
  return {
    to: quote.splitExecutor,
    data: quote.executorCalldata,
    value: quote.executorValue,
  };
}
