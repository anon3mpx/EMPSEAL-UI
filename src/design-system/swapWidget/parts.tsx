// ─── Swap widget pieces shared by the standard and compact layouts ────────
// Markup moved out of EmpxSwapWidget unchanged so both layouts render the
// same balance line, flip button and route diagram.

import type { ReactNode } from "react";
import TouchTooltip from "../../components/TouchTooltip";
import { RouteVisualization, type RouteHop, type SplitBranch } from "../components";
import { LogoFrame, MicroLabel, wk } from "../widgetKit";

export function usdLine(value?: number | null) {
  return value != null ? `≈ $${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}` : "\u00a0";
}

export function PayHeader({ balance, onPercentClick }: { balance?: string; onPercentClick?: (pct: number) => void }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
      <MicroLabel>You pay</MicroLabel>
      {balance && (
        <span style={{ fontSize: 10, color: wk.t3 }}>
          Balance {balance}
          {onPercentClick && (
            <>
              {" · "}
              <button
                type="button"
                onClick={() => onPercentClick(100)}
                style={{
                  background: "none",
                  border: "none",
                  color: wk.orange,
                  fontWeight: 600,
                  cursor: "pointer",
                  padding: 0,
                  fontSize: 10,
                  fontFamily: "inherit",
                }}
              >
                MAX
              </button>
            </>
          )}
        </span>
      )}
    </div>
  );
}

export function FlipButton({ onFlip, margin = "12px 0" }: { onFlip?: () => void; margin?: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "center", margin }}>
      <TouchTooltip content="Flip tokens">
        <button
          type="button"
          onClick={onFlip}
          aria-label="Flip tokens"
          style={{
            width: 44,
            height: 44,
            border: "none",
            background: "transparent",
            borderRadius: 4,
            display: "grid",
            placeItems: "center",
            cursor: "pointer",
            color: wk.t2,
            fontSize: 15,
            transition: ".2s",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = wk.orange;
            e.currentTarget.style.background = "rgba(255,255,255,.035)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = wk.t2;
            e.currentTarget.style.background = "transparent";
          }}
        >
          ↓
        </button>
      </TouchTooltip>
    </div>
  );
}

export interface RouteDiagramProps {
  fromLogo?: ReactNode;
  toLogo?: ReactNode;
  splitBranches?: SplitBranch[];
  routeHops?: RouteHop[];
  bestRoute?: string;
}

/** Split branches, multi-hop path, or the best-route line, each with a 24px tail. */
export function RouteDiagram({ fromLogo, toLogo, splitBranches, routeHops, bestRoute }: RouteDiagramProps) {
  if (splitBranches && splitBranches.length > 1) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 24, gap: 8, flexWrap: "wrap" }}>
        <LogoFrame size={22} round>{fromLogo}</LogoFrame>
        {splitBranches.map((branch) => (
          <span key={branch.via} style={{ display: "flex", alignItems: "center", gap: 7, flex: 1, minWidth: 0 }}>
            <span style={{ flex: 1, height: 1, background: "rgba(255,255,255,.13)", margin: "0 9px" }} />
            <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <span style={{ fontSize: 10, color: wk.orange }}>{branch.via}</span>
              <span style={{ fontSize: 9, color: wk.t3, fontVariantNumeric: "tabular-nums" }}>{branch.pct}%</span>
            </span>
          </span>
        ))}
        <span style={{ flex: 1, height: 1, background: "rgba(255,255,255,.13)", margin: "0 9px" }} />
        <LogoFrame size={22} round>{toLogo}</LogoFrame>
      </div>
    );
  }
  if (routeHops && routeHops.length > 1) {
    return (
      <div style={{ marginBottom: 24 }}>
        <RouteVisualization hops={routeHops} animated compact />
      </div>
    );
  }
  if (bestRoute) return <div style={{ fontSize: 10.5, color: wk.t2, marginBottom: 24 }}>{bestRoute}</div>;
  return <div style={{ marginBottom: 24 }} />;
}
