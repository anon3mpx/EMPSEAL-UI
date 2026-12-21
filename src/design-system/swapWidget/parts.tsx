// ─── Swap widget pieces shared by the standard and compact layouts ────────
// Markup moved out of EmpxSwapWidget unchanged so both layouts render the
// same balance line, flip button and route diagram.

import type { ReactNode } from "react";
import TouchTooltip from "../../components/TouchTooltip";
import { RouteVisualization, type RouteHop, type SplitBranch } from "../components";
import { LogoFrame, MicroLabel, venueIconUrls, wk } from "../widgetKit";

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
  fromTicker?: string;
  toLogo?: ReactNode;
  toTicker?: string;
  splitBranches?: SplitBranch[];
  routeHops?: RouteHop[];
  bestRoute?: string;
}

function formatBranchPct(pct: number): string {
  if (!Number.isFinite(pct)) return "0%";
  if (pct >= 10 || Math.abs(pct - Math.round(pct)) < 0.05) return `${Math.round(pct)}%`;
  return `${pct.toFixed(1)}%`;
}

/** Split branches, multi-hop path, or the best-route line, each with a 24px tail. */
export function RouteDiagram({
  fromLogo,
  fromTicker,
  toLogo,
  toTicker,
  splitBranches,
  routeHops,
  bestRoute,
}: RouteDiagramProps) {
  if (splitBranches && splitBranches.length > 1) {
    const ordered = [...splitBranches].sort((a, b) => b.pct - a.pct);
    return (
      <div style={{ marginBottom: 24 }}>
        {/* Token-to-token flow header */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 7, flexShrink: 0 }}>
            <LogoFrame size={20} round>{fromLogo}</LogoFrame>
            {fromTicker && (
              <span style={{ fontSize: 11, fontWeight: 600, color: wk.t1 }}>{fromTicker}</span>
            )}
          </span>
          <span style={{ flex: 1, height: 1, background: wk.border }} />
          <MicroLabel style={{ flexShrink: 0 }}>{ordered.length} parallel legs</MicroLabel>
          <span style={{ flex: 1, height: 1, background: wk.border }} />
          <span style={{ display: "inline-flex", alignItems: "center", gap: 7, flexShrink: 0 }}>
            {toTicker && (
              <span style={{ fontSize: 11, fontWeight: 600, color: wk.t1 }}>{toTicker}</span>
            )}
            <LogoFrame size={20} round>{toLogo}</LogoFrame>
          </span>
        </div>

        {/* Stacked proportional allocation rows */}
        <div style={{ display: "flex", flexDirection: "column", gap: 11 }}>
          {ordered.map((branch, index) => {
            const icons = venueIconUrls(branch.via);
            const widthPct = Math.max(2, Math.min(100, branch.pct));
            const barOpacity = 0.32 + (Math.min(100, Math.max(0, branch.pct)) / 100) * 0.68;
            const hops = branch.intermediateTickers?.length ? `via ${branch.intermediateTickers.join(" → ")}` : null;
            return (
              <div key={`${branch.via}-${branch.detail ?? ""}-${index}`}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 7, minWidth: 0, flex: 1 }}>
                    {icons.length > 0 && (
                      <span style={{ display: "inline-flex", gap: 3, flexShrink: 0 }}>
                        {icons.map((src) => (
                          <span
                            key={src}
                            style={{
                              width: 15,
                              height: 15,
                              borderRadius: 4,
                              overflow: "hidden",
                              background: "rgba(255,255,255,.05)",
                              flexShrink: 0,
                            }}
                          >
                            <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                          </span>
                        ))}
                      </span>
                    )}
                    <span
                      style={{
                        fontSize: 11.5,
                        fontWeight: 500,
                        color: wk.t1,
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {branch.via}
                    </span>
                    {branch.detail && (
                      <span
                        style={{
                          fontSize: 9.5,
                          color: wk.t3,
                          fontVariantNumeric: "tabular-nums",
                          flexShrink: 0,
                        }}
                      >
                        {branch.detail}
                      </span>
                    )}
                    {hops && (
                      <span
                        style={{
                          fontSize: 9.5,
                          color: wk.t3,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        · {hops}
                      </span>
                    )}
                  </span>
                  <span
                    style={{
                      fontFamily: "'Space Grotesk', sans-serif",
                      fontSize: 12.5,
                      fontWeight: 400,
                      color: index === 0 ? wk.t1 : wk.t2,
                      fontVariantNumeric: "tabular-nums",
                      flexShrink: 0,
                    }}
                  >
                    {formatBranchPct(branch.pct)}
                  </span>
                </div>
                <div
                  style={{
                    height: 3,
                    borderRadius: 2,
                    background: "rgba(255,255,255,.06)",
                    position: "relative",
                    overflow: "hidden",
                    marginTop: 6,
                  }}
                >
                  <i
                    style={{
                      position: "absolute",
                      inset: "0 auto 0 0",
                      width: `${widthPct}%`,
                      borderRadius: 2,
                      background: wk.orange,
                      opacity: barOpacity,
                      transition: "width .35s ease",
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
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
