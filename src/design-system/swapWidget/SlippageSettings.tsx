// ─── Swap widget trade settings: the toggle and the slippage panel ────────
// Moved out of EmpxSwapWidget unchanged; the Auto preset, the overlay
// variant and the high-slippage line are used by the compact layout only.

import { useState } from "react";
import TouchTooltip from "../../components/TouchTooltip";
import { MicroLabel, wk } from "../widgetKit";

const SLIPPAGE_PRESETS_BPS = [10, 25, 50, 100];
const HIGH_SLIPPAGE_BPS = 300;

export type SlippageMode = "auto" | "custom";

export function SettingsToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <TouchTooltip content="Trade settings">
      <button
        type="button"
        onClick={onToggle}
        aria-label="Trade settings"
        aria-expanded={open}
        style={{
          width: 32,
          height: 32,
          display: "grid",
          placeItems: "center",
          border: "none",
          borderRadius: 3,
          background: open ? "rgba(255,255,255,.05)" : "transparent",
          color: open ? wk.orange : wk.t3,
          cursor: "pointer",
          transition: "color .2s, background .2s",
        }}
        onMouseEnter={(e) => {
          if (!open) e.currentTarget.style.color = wk.t1;
        }}
        onMouseLeave={(e) => {
          if (!open) e.currentTarget.style.color = wk.t3;
        }}
      >
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
          <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
          <circle cx="16" cy="7" r="2" />
          <circle cx="8" cy="17" r="2" />
        </svg>
      </button>
    </TouchTooltip>
  );
}

function presetStyle(active: boolean) {
  return {
    padding: "6px 10px",
    background: active ? "rgba(var(--widget-primary-rgb, 255, 138, 0), .12)" : "rgba(255,255,255,.035)",
    border: "none",
    borderRadius: 3,
    color: active ? wk.orange : wk.t2,
    fontFamily: "Inter, sans-serif",
    fontSize: 10.5,
    fontWeight: 600,
    cursor: "pointer",
    fontVariantNumeric: "tabular-nums" as const,
  };
}

interface SlippageSettingsProps {
  valueBps: number;
  onChange: (bps: number) => void;
  /** Compact layout only: Auto preset state and its value. */
  mode?: SlippageMode;
  autoBps?: number;
  onModeChange?: (mode: SlippageMode) => void;
  /** Overlay: no rules or bottom margin, the dialog supplies the frame. */
  overlay?: boolean;
}

export function SlippageSettings({ valueBps, onChange, mode, autoBps, onModeChange, overlay }: SlippageSettingsProps) {
  const [custom, setCustom] = useState("");
  const withAuto = mode != null;
  const auto = mode === "auto";
  const shownBps = auto && autoBps != null ? autoBps : valueBps;
  const isPreset = auto || SLIPPAGE_PRESETS_BPS.includes(valueBps);

  const pick = (bps: number) => {
    onChange(bps);
    onModeChange?.("custom");
  };
  const commitCustom = () => {
    const v = Number(custom);
    if (Number.isFinite(v) && v > 0) pick(Math.round(v * 100));
  };

  return (
    <div
      style={overlay
        ? { padding: "12px 14px 13px" }
        : { borderTop: `1px solid ${wk.border}`, borderBottom: `1px solid ${wk.border}`, padding: "12px 0 13px", marginBottom: 20 }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 9 }}>
        <MicroLabel>Max slippage</MicroLabel>
        <span style={{ fontSize: 10, color: wk.t2, fontVariantNumeric: "tabular-nums" }}>{(shownBps / 100).toFixed(2)}%</span>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
        {withAuto && (
          <button type="button" onClick={() => onModeChange?.("auto")} aria-pressed={auto} style={presetStyle(auto)}>
            Auto
          </button>
        )}
        {SLIPPAGE_PRESETS_BPS.map((bps) => {
          const active = !auto && valueBps === bps;
          return (
            <button key={bps} type="button" onClick={() => pick(bps)} aria-pressed={active} style={presetStyle(active)}>
              {(bps / 100).toFixed(2)}%
            </button>
          );
        })}
        <span style={{ position: "relative", display: "inline-flex" }}>
          <input
            type="text"
            inputMode="decimal"
            value={custom}
            placeholder={isPreset ? "Custom" : (valueBps / 100).toFixed(2)}
            aria-label="Custom slippage percent"
            onChange={(e) => setCustom(e.target.value.replace(/[^0-9.]/g, ""))}
            onBlur={commitCustom}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitCustom();
            }}
            style={{
              width: 76,
              padding: "6px 20px 6px 9px",
              background: !isPreset ? "rgba(var(--widget-primary-rgb, 255, 138, 0), .12)" : "rgba(255,255,255,.035)",
              border: "none",
              borderRadius: 3,
              color: wk.t1,
              fontFamily: "Inter, sans-serif",
              fontSize: 10.5,
              fontWeight: 600,
              outline: "none",
            }}
          />
          <span style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", fontSize: 10, color: wk.t3 }}>%</span>
        </span>
      </div>
      <p style={{ margin: "9px 0 0", fontSize: 9.5, color: wk.t3, lineHeight: 1.5 }}>
        Higher slippage tolerates volatile pools; lower protects price.
      </p>
      {withAuto && !auto && valueBps > HIGH_SLIPPAGE_BPS && (
        <p style={{ margin: "6px 0 0", fontSize: 9.5, color: wk.t2, lineHeight: 1.5 }}>
          High slippage can cost you more than the price impact.
        </p>
      )}
    </div>
  );
}
