// ─── Compact swap body: pay → receive → cost / route, one screen tall ─────
// Same kit pieces as the standard layout, rearranged: each token control sits
// on its amount's row, the fee and impact fold into one "Total cost" stat,
// and the route diagram plus impact meter sit one tap behind "Route".

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RouteHop, SplitBranch } from "../components";
import { ImpactMeter, MicroLabel, TokenIdentityRow, amountUsd, grid2, numeral, rule, wk } from "../widgetKit";
import { FlipButton, PayHeader, RouteDiagram, usdLine } from "./parts";
import { SlippageSettings, type SlippageMode } from "./SlippageSettings";

interface CompactToken {
  ticker: string;
  logo?: ReactNode;
}

export interface CompactSwapBodyProps {
  fromToken: CompactToken | null;
  fromAmount: string;
  fromBalance?: string;
  fromUsdValue?: number | null;
  onFromAmountChange: (v: string) => void;
  onSelectFromToken: () => void;
  onPercentClick?: (pct: number) => void;
  toToken: CompactToken | null;
  toAmount: string;
  toUsdValue?: number | null;
  onSelectToToken: () => void;
  rate?: string;
  onFlip?: () => void;
  totalCostUsd?: number | null;
  protocolFeeBps?: number;
  priceImpactBps?: number;
  bestRoute?: string;
  routeLabel?: string;
  routeHops?: RouteHop[];
  splitBranches?: SplitBranch[];
  onOpenRoute?: () => void;
}

const statValue = { fontSize: 12.5, fontWeight: 500, marginTop: 6, fontVariantNumeric: "tabular-nums" as const };
const statSub = { fontSize: 9.5, color: wk.t3, marginTop: 4 };

export function costSubline(protocolFeeBps?: number, priceImpactBps?: number): string {
  return [
    protocolFeeBps != null ? `${protocolFeeBps} bps fee` : null,
    priceImpactBps != null ? `${(priceImpactBps / 100).toFixed(2)}% impact` : null,
  ].filter(Boolean).join(" · ");
}

export function CompactSwapBody(props: CompactSwapBodyProps) {
  const { fromToken, toToken, rate, onOpenRoute } = props;
  const [routeOpen, setRouteOpen] = useState(false);
  const usdAndRate = rate && props.toUsdValue != null ? `${usdLine(props.toUsdValue)} · ${rate}` : rate ?? usdLine(props.toUsdValue);
  const routeName = props.routeLabel ?? props.bestRoute ?? "—";
  const costSub = costSubline(props.protocolFeeBps, props.priceImpactBps);

  return (
    <>
      <PayHeader balance={props.fromBalance} onPercentClick={props.onPercentClick} />
      <div data-row="pay" style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <input
          value={props.fromAmount}
          onChange={(e) => props.onFromAmountChange(e.target.value)}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.0"
          aria-label="Amount to pay"
          style={{ ...numeral(40), background: "transparent", border: "none", outline: "none", flex: 1, minWidth: 0, width: "100%", padding: 0 }}
        />
        <TokenIdentityRow
          compact
          logo={fromToken?.logo}
          name={fromToken?.ticker ?? "Select a token"}
          onClick={props.onSelectFromToken}
          ariaLabel={`Select from token${fromToken?.ticker ? `, current ${fromToken.ticker}` : ""}`}
        />
      </div>
      <div style={amountUsd}>{usdLine(props.fromUsdValue)}</div>

      <FlipButton onFlip={props.onFlip} margin="8px 0" />

      {/* You receive: the outcome, one of orange's four roles */}
      <div style={{ marginBottom: 10 }}>
        <MicroLabel>You receive</MicroLabel>
      </div>
      <div data-row="receive" style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ ...numeral(40, true), flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {props.toAmount || "0.0"}
        </span>
        <TokenIdentityRow
          compact
          logo={toToken?.logo}
          name={toToken?.ticker ?? "Select a token"}
          onClick={props.onSelectToToken}
          ariaLabel={`Select to token${toToken?.ticker ? `, current ${toToken.ticker}` : ""}`}
        />
      </div>
      <div style={amountUsd}>{usdAndRate}</div>

      <div style={rule} />

      <div style={{ ...grid2, marginBottom: 24 }}>
        <div>
          <MicroLabel>Total cost</MicroLabel>
          <div style={{ ...statValue, color: wk.orange }}>
            {props.totalCostUsd != null ? `$${props.totalCostUsd.toFixed(2)}` : "—"}
          </div>
          {costSub && <div style={statSub}>{costSub}</div>}
        </div>
        <button
          type="button"
          aria-expanded={onOpenRoute ? undefined : routeOpen}
          onClick={() => (onOpenRoute ? onOpenRoute() : setRouteOpen((v) => !v))}
          style={{ background: "none", border: "none", padding: 0, textAlign: "left", cursor: "pointer", color: "inherit", fontFamily: "inherit", minWidth: 0 }}
        >
          <MicroLabel>Route ›</MicroLabel>
          <div style={{ ...statValue, color: wk.t1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{routeName}</div>
          <div style={statSub}>{onOpenRoute ? "Tap to compare" : routeOpen ? "Tap to hide" : "Tap for details"}</div>
        </button>
      </div>

      {routeOpen && !onOpenRoute && (
        <>
          <RouteDiagram
            fromLogo={fromToken?.logo}
            fromTicker={fromToken?.ticker}
            toLogo={toToken?.logo}
            toTicker={toToken?.ticker}
            splitBranches={props.splitBranches}
            routeHops={props.routeHops}
            bestRoute={props.bestRoute}
          />
          {props.priceImpactBps != null && (
            <div style={{ marginBottom: 24 }}>
              <ImpactMeter bps={props.priceImpactBps} />
            </div>
          )}
        </>
      )}
    </>
  );
}

interface SlippageOverlayProps {
  valueBps: number;
  onChange: (bps: number) => void;
  mode?: SlippageMode;
  autoBps?: number;
  onModeChange?: (mode: SlippageMode) => void;
  onClose: () => void;
}

/** Slippage panel floating under the header, so nothing below it moves. */
export function SlippageOverlay({ onClose, ...settings }: SlippageOverlayProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const onDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (!ref.current || ref.current.contains(target)) return;
      if (target?.closest?.("[aria-label='Trade settings']")) return; // the toggle closes it itself
      onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onDown);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Slippage"
      style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 20, background: "#05050c", border: `1px solid ${wk.border}`, borderRadius: 4 }}
    >
      <SlippageSettings {...settings} overlay />
    </div>
  );
}
