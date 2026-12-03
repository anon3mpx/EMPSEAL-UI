// ─── TokenPicker rows, group header and chain tab ─────────────────────────
// Moved out of TokenPicker.tsx; each row now carries its trust word and short
// address, and reports selection through aria-selected.

import Pill from "./Pill";
import TokenLogo from "./TokenLogo";
import ChainLogo from "./ChainLogo";
import { shortAddress } from "../data/tokenTrust";
import type { PickerToken } from "./TokenPicker";

export function GroupHeader({ label }: { label: string }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 9, padding: "13px 2px 8px" }}>
      <span style={{ fontSize: 8.5, fontWeight: 600, letterSpacing: "0.22em", textTransform: "uppercase", color: "rgba(255,255,255,0.22)", whiteSpace: "nowrap" }}>
        {label}
      </span>
      <span style={{ flex: 1, height: 1, background: "rgba(255,255,255,0.05)" }} />
    </div>
  );
}

export function TokenRow({
  token,
  isSelected,
  onSelect,
  showBalances,
  showBadges,
}: {
  token: PickerToken;
  isSelected: boolean;
  onSelect: (token: PickerToken) => void;
  showBalances: boolean;
  showBadges: boolean;
}) {
  const trustWord = token.trust === "lookalike" ? "Look-alike" : token.trust === "unverified" ? "Unverified" : null;
  const showVerified = showBadges && (token.trust === "verified" || (!token.trust && token.badge === "VERIFIED"));
  const otherBadge = token.badge && token.badge !== "VERIFIED" && (showBadges || token.badge === "UNCONFIRMED") ? token.badge : null;
  const where = token.isNative ? "Native" : token.address ? shortAddress(token.address) : null;
  return (
    <button
      type="button"
      role="option"
      aria-selected={isSelected}
      onClick={() => onSelect(token)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "11px 10px",
        background: isSelected ? "rgba(var(--widget-primary-rgb, 255, 138, 0), 0.06)" : "transparent",
        border: "none",
        borderLeft: isSelected ? "2px solid var(--widget-primary, #FF8A00)" : "2px solid transparent",
        width: "100%",
        cursor: "pointer",
        color: "#fff",
        transition: "background 140ms ease",
        textAlign: "left",
      }}
      onMouseEnter={(e) => {
        if (!isSelected) e.currentTarget.style.background = "rgba(255,255,255,0.035)";
      }}
      onMouseLeave={(e) => {
        if (!isSelected) e.currentTarget.style.background = "transparent";
      }}
    >
      {/* Main row — TokenLogo with a real chain-logo badge overlay (not a
          flat colour dot), matching the draft's row: a 14px square chain
          icon at the token logo's bottom-right corner with a dark ring. */}
      <div style={{ position: "relative", flexShrink: 0 }}>
        <TokenLogo
          ticker={token.ticker}
          chainId={token.chainId}
          address={token.address}
          logoUrl={token.logoUrl}
          isNative={token.isNative}
          size={34}
        />
        {token.chainId !== undefined && (
          <span
            aria-hidden
            style={{
              position: "absolute",
              right: -3,
              bottom: -3,
              width: 14,
              height: 14,
              borderRadius: 4,
              overflow: "hidden",
              border: "1.5px solid #0a0a12",
              display: "flex",
            }}
          >
            <ChainLogo
              symbol={token.chainName?.slice(0, 3).toUpperCase() || "?"}
              chainId={token.chainId}
              bg={token.chainColor || "#888"}
              size={14}
            />
          </span>
        )}
      </div>

      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <span style={{ fontWeight: 600, fontSize: 13.5 }}>{token.ticker}</span>
          {showVerified && <Pill variant="success">VERIFIED</Pill>}
          {/* Trust words stay muted: semantic colours belong to price impact. */}
          {trustWord && <span style={{ fontSize: 10, fontWeight: 600, letterSpacing: "0.08em", color: "rgba(255,255,255,0.45)" }}>{trustWord}</span>}
          {/* Route status is functional, not decorative: shown even when badges are off. */}
          {otherBadge && (
            <Pill variant={otherBadge === "TRENDING" ? "accent" : otherBadge === "LP" ? "info" : "default"}>
              {otherBadge === "UNCONFIRMED" ? "Route unconfirmed" : otherBadge}
            </Pill>
          )}
        </div>
        {(token.name || token.chainName || where) && (
          <p
            style={{
              margin: "2px 0 0",
              fontSize: 11,
              color: "rgba(255,255,255,0.45)",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {token.name}
            {token.chainName && (
              <span style={{ color: "rgba(255,255,255,0.30)" }}> · {token.chainName}</span>
            )}
            {where && <span style={{ color: "rgba(255,255,255,0.30)", fontVariantNumeric: "tabular-nums" }}> · {where}</span>}
          </p>
        )}
      </div>

      {showBalances && token.balance && (
        <div style={{ textAlign: "right" }}>
          <p
            style={{
              margin: 0,
              fontSize: 13,
              fontWeight: 500,
              fontFamily: "'Space Grotesk', sans-serif",
            }}
          >
            {token.balance}
          </p>
          {token.balanceUSD !== undefined && token.balanceUSD > 0 && (
            <p
              style={{
                margin: "2px 0 0",
                fontSize: 11,
                color: "rgba(255,255,255,0.40)",
              }}
            >
              ${token.balanceUSD.toLocaleString("en-US", { maximumFractionDigits: 2 })}
            </p>
          )}
        </div>
      )}
    </button>
  );
}

export function ChainTab({
  name,
  color,
  active,
  onClick,
}: {
  name: string;
  color?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "0 0 9px",
        margin: "0 0 -1px",
        background: "transparent",
        border: "none",
        color: active ? "var(--widget-primary, #FF8A00)" : "rgba(255,255,255,0.36)",
        fontFamily: "Inter, sans-serif",
        fontSize: 10,
        fontWeight: 600,
        letterSpacing: "0.16em",
        textTransform: "uppercase",
        cursor: "pointer",
        whiteSpace: "nowrap",
        transition: "color 160ms ease",
      }}
      onMouseEnter={(e) => {
        if (active) return;
        e.currentTarget.style.color = "rgba(255,255,255,0.65)";
      }}
      onMouseLeave={(e) => {
        if (active) return;
        e.currentTarget.style.color = "rgba(255,255,255,0.36)";
      }}
    >
      {color && (
        <span
          style={{
            display: "inline-block",
            width: 6,
            height: 6,
            borderRadius: "50%",
            background: color,
          }}
        />
      )}
      {name}
      {active && (
        <span
          aria-hidden
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: -1,
            height: 1.5,
            background: "var(--widget-primary, #FF8A00)",
          }}
        />
      )}
    </button>
  );
}
