// ─── EmpxSwapWidget — same-chain swap, the pattern-setting surface ────────
//
// Layout ported from public/swap-experience.html (design-locked 2026-08-19):
// frameless, "You pay" input → "You receive" orange outcome numeral, route,
// cost + impact, then ONE CTA with the quote countdown as a 2px bar on its
// bottom edge, the quote row, and the min-received / slippage line.
//
// Data contract is the local one (ReactNode logos, SDK route hops / split
// branches, page-computed CTA state). Everything the locked layout added on
// top — quote lifecycle, slippage settings, chain switching, rate, notice —
// is optional, so /widget/swap (SwapEmbed) renders unchanged when it doesn't
// opt in.
//
// Quote lifecycle rule (owner decision): auto-refresh when the quote expires
// (60s for SDK quotes), manual refresh from 30s, and the swap stays enabled
// while the quote ages — blocking it would punish hesitation. The window
// comes from the quote itself, so a 30s local-fallback quote scales down
// rather than outliving useSwapExecution's expiry guard.

import { ReactNode, useState } from "react";
import type { RouteHop, SplitBranch } from "./components";
import { useQuoteLifecycle } from "./hooks/useQuoteLifecycle";
import {
  ChainPill,
  ImpactMeter,
  MicroLabel,
  QuoteStatusRow,
  TokenIdentityRow,
  WidgetCTA,
  WidgetShell,
  amountUsd,
  eyebrow,
  grid2,
  numeral,
  rule,
  unit,
  wk,
  type CtaState,
} from "./widgetKit";
import { FlipButton, PayHeader, RouteDiagram, SettingsToggle, SlippageSettings, usdLine, type SlippageMode } from "./swapWidget";
import { CompactSwapBody, SlippageOverlay } from "./swapWidget/CompactSwapBody";

export interface SwapToken {
  ticker: string;
  logo?: ReactNode;
  decimals?: number;
  address?: string;
}

export interface SwapChain {
  id: number;
  name: string;
  color?: string;
  logo?: ReactNode;
}

export interface SwapQuoteTiming {
  issuedAt?: number | null;
  validMs?: number | null;
  onRefresh: () => void;
  /** Hold auto-refresh — e.g. while the review modal is open. */
  paused?: boolean;
}

export interface SwapNotice {
  tone: "info" | "error";
  text: string;
}

export interface EmpxSwapWidgetProps {
  chain: SwapChain;
  /** Makes the chain pill a network switcher. */
  onSelectChain?: () => void;

  fromToken: SwapToken | null;
  fromAmount: string;
  fromBalance?: string;
  fromUsdValue?: number | null;
  onFromAmountChange: (v: string) => void;
  onSelectFromToken: () => void;
  onPercentClick?: (pct: number) => void;

  toToken: SwapToken | null;
  toAmount: string;
  toUsdValue?: number | null;
  onSelectToToken: () => void;
  /** e.g. "1 ETH = 3,184.2 USDC" — shown on the receive identity row. */
  rate?: string;

  pairType?: "V/V" | "V/S" | "S/S";
  protocolFeeBps?: number;
  protocolFeeUSD?: number;
  bestRoute?: string;
  minimumReceived?: string;
  slippageBps?: number;
  /** When set, a settings toggle in the header lets the user edit slippage. */
  onSlippageChange?: (bps: number) => void;
  priceImpactBps?: number;

  routeHops?: RouteHop[];
  routeLabel?: string;
  splitBranches?: SplitBranch[];

  swapDisabled?: boolean;
  swapLoading?: boolean;
  swapLabel?: string;
  onSwap: () => void;
  onFlip?: () => void;

  /** Quote age + refresh. Omit to hide the quote row and timer bar. */
  quote?: SwapQuoteTiming;
  /** One status line under the quote row (quote source, errors). */
  notice?: SwapNotice;

  walletConnected?: boolean;
  onConnect?: () => void;

  // ── Compact layout (opt-in; SwapEmbed keeps the standard one) ──
  layout?: "standard" | "compact";
  /** Pay value minus receive value, in USD: the "Total cost" stat. */
  totalCostUsd?: number | null;
  /** Opens the route sheet; without it the Route stat expands inline. */
  onOpenRoute?: () => void;
  slippageMode?: SlippageMode;
  autoSlippageBps?: number;
  onSlippageModeChange?: (mode: SlippageMode) => void;
}

const MANUAL_UNLOCK_MS = 30_000;

export default function EmpxSwapWidget({
  chain,
  onSelectChain,
  fromToken,
  fromAmount,
  fromBalance,
  fromUsdValue,
  onFromAmountChange,
  onSelectFromToken,
  onPercentClick,
  toToken,
  toAmount,
  toUsdValue,
  onSelectToToken,
  rate,
  pairType,
  protocolFeeBps,
  protocolFeeUSD,
  bestRoute,
  minimumReceived,
  slippageBps,
  onSlippageChange,
  priceImpactBps,
  routeHops,
  routeLabel,
  splitBranches,
  swapDisabled,
  swapLoading,
  swapLabel = "Swap",
  onSwap,
  onFlip,
  quote,
  notice,
  walletConnected = true,
  onConnect,
  layout = "standard",
  totalCostUsd,
  onOpenRoute,
  slippageMode,
  autoSlippageBps,
  onSlippageModeChange,
}: EmpxSwapWidgetProps) {
  const compact = layout === "compact";
  const [settingsOpen, setSettingsOpen] = useState(false);

  const lifecycle = useQuoteLifecycle({
    issuedAt: quote?.issuedAt,
    validMs: quote?.validMs,
    onRefresh: quote?.onRefresh,
    autoRefresh: true,
    manualUnlockMs: quote?.validMs ? Math.min(MANUAL_UNLOCK_MS, quote.validMs / 2) : undefined,
    paused: quote?.paused,
  });

  const amountEntered = Number((fromAmount || "0").replace(/,/g, "")) > 0;
  const ctaState: CtaState = !walletConnected
    ? "connect"
    : swapLoading
      ? "working"
      : swapDisabled || !amountEntered
        ? "idle"
        : "ready";
  const ctaLabel =
    ctaState === "connect"
      ? "Connect wallet"
      : ctaState === "idle" && !amountEntered
        ? "Enter an amount"
        : swapLabel;

  // Dollars only: the V/S pair-type code meant nothing to users.
  const feeSub = protocolFeeUSD != null ? `$${protocolFeeUSD.toFixed(2)}` : "";

  const hasRoute =
    !!routeLabel || !!bestRoute || (splitBranches?.length ?? 0) > 1 || (routeHops?.length ?? 0) > 1;

  return (
    <WidgetShell edge>
      {/* Header — eyebrow, the chain stated once, settings toggle */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: settingsOpen && !compact ? 12 : 22, position: compact ? "relative" : undefined }}>
        <span style={eyebrow}>Swap</span>
        <span style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <ChainPill
            logo={chain.logo}
            name={chain.name}
            fallbackLabel={chain.name.slice(0, 3).toUpperCase()}
            onClick={onSelectChain}
          />
          {onSlippageChange && (
            <SettingsToggle open={settingsOpen} onToggle={() => setSettingsOpen((v) => !v)} />
          )}
        </span>
        {compact && settingsOpen && onSlippageChange && (
          <SlippageOverlay
            valueBps={slippageBps ?? 50}
            onChange={onSlippageChange}
            mode={slippageMode}
            autoBps={autoSlippageBps}
            onModeChange={onSlippageModeChange}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </div>

      {!compact && settingsOpen && onSlippageChange && (
        <SlippageSettings valueBps={slippageBps ?? 50} onChange={onSlippageChange} />
      )}

      {compact ? (
        <CompactSwapBody
          fromToken={fromToken}
          fromAmount={fromAmount}
          fromBalance={fromBalance}
          fromUsdValue={fromUsdValue}
          onFromAmountChange={onFromAmountChange}
          onSelectFromToken={onSelectFromToken}
          onPercentClick={onPercentClick}
          toToken={toToken}
          toAmount={toAmount}
          toUsdValue={toUsdValue}
          onSelectToToken={onSelectToToken}
          rate={rate}
          onFlip={onFlip}
          totalCostUsd={totalCostUsd}
          protocolFeeBps={protocolFeeBps}
          priceImpactBps={priceImpactBps}
          bestRoute={bestRoute}
          routeLabel={routeLabel}
          routeHops={routeHops}
          splitBranches={splitBranches}
          onOpenRoute={onOpenRoute}
        />
      ) : (
      <>

      {/* ── You pay ── */}
      <PayHeader balance={fromBalance} onPercentClick={onPercentClick} />
      <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
        <input
          value={fromAmount}
          onChange={(e) => onFromAmountChange(e.target.value)}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.0"
          aria-label="Amount to pay"
          style={{ ...numeral(40), background: "transparent", border: "none", outline: "none", width: "100%", padding: 0 }}
        />
        <span style={unit}>{fromToken?.ticker ?? ""}</span>
      </div>
      <div style={amountUsd}>{usdLine(fromUsdValue)}</div>
      <TokenIdentityRow
        logo={fromToken?.logo}
        name={fromToken?.ticker ?? "Select a token"}
        sub={fromBalance ? `${fromBalance} available` : undefined}
        onClick={onSelectFromToken}
        ariaLabel={`Select from token${fromToken?.ticker ? `, current ${fromToken.ticker}` : ""}`}
      />

      {/* ── flip ── */}
      <FlipButton onFlip={onFlip} />

      {/* ── You receive — the OUTCOME, one of orange's four roles ── */}
      <div style={{ marginBottom: 10 }}>
        <MicroLabel>You receive</MicroLabel>
      </div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
        <span style={numeral(40, true)}>{toAmount || "0.0"}</span>
        <span style={unit}>{toToken?.ticker ?? ""}</span>
      </div>
      <div style={amountUsd}>{usdLine(toUsdValue)}</div>
      <TokenIdentityRow
        logo={toToken?.logo}
        name={toToken?.ticker ?? "Select a token"}
        sub={rate}
        onClick={onSelectToToken}
        ariaLabel={`Select to token${toToken?.ticker ? `, current ${toToken.ticker}` : ""}`}
      />

      <div style={rule} />

      {/* ── Route ── */}
      {hasRoute && (
        <>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 13 }}>
            <MicroLabel>Route</MicroLabel>
            {routeLabel && <span style={{ fontSize: 9, color: wk.t3 }}>{routeLabel}</span>}
          </div>
          <RouteDiagram
            fromLogo={fromToken?.logo}
            fromTicker={fromToken?.ticker}
            toLogo={toToken?.logo}
            toTicker={toToken?.ticker}
            splitBranches={splitBranches}
            routeHops={routeHops}
            bestRoute={bestRoute}
          />
        </>
      )}

      {/* ── Cost + impact ── */}
      <div style={{ ...grid2, marginBottom: 24 }}>
        <div>
          <MicroLabel>Protocol fee</MicroLabel>
          <div style={{ fontSize: 12.5, fontWeight: 500, color: wk.orange, marginTop: 6, fontVariantNumeric: "tabular-nums" }}>
            {protocolFeeBps != null ? `${protocolFeeBps} bps` : "—"}
          </div>
          {feeSub && <div style={{ fontSize: 9.5, color: wk.t3, marginTop: 4 }}>{feeSub}</div>}
        </div>
        {priceImpactBps != null && <ImpactMeter bps={priceImpactBps} />}
      </div>
      </>
      )}

      {/* ── CTA + quote lifecycle ── */}
      <WidgetCTA
        state={ctaState}
        label={ctaLabel}
        onClick={ctaState === "connect" ? onConnect : ctaState === "ready" ? onSwap : undefined}
        timerPct={lifecycle.active ? lifecycle.remainingPct : undefined}
      />

      {lifecycle.active && (
        <QuoteStatusRow
          ageSeconds={lifecycle.ageSeconds}
          totalSeconds={lifecycle.totalSeconds}
          canRefresh={lifecycle.canRefresh}
          refreshing={lifecycle.refreshing}
          onRefresh={lifecycle.refresh}
        />
      )}

      {notice && (
        <p
          role={notice.tone === "error" ? "alert" : "status"}
          style={{
            margin: "11px 0 0",
            fontSize: 10,
            lineHeight: 1.55,
            color: notice.tone === "error" ? "#FCA5A5" : wk.t3,
          }}
        >
          {notice.text}
        </p>
      )}

      {(minimumReceived || slippageBps != null) && (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, marginTop: 11 }}>
          {minimumReceived && <span style={{ fontSize: 9.5, color: wk.t3 }}>Min. received {minimumReceived}</span>}
          {slippageBps != null && (
            <span style={{ fontSize: 9.5, color: wk.t3, whiteSpace: "nowrap" }}>Slippage {(slippageBps / 100).toFixed(2)}%</span>
          )}
        </div>
      )}
    </WidgetShell>
  );
}
