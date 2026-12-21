// ─── TokenPicker — token selection modal, slab theme ───────────────────────
//
// Chain filter tabs (All / per-chain), recent quick-pick chips, and list rows
// split into "Your balances" / "All tokens". Chrome follows the locked
// prototype's picker (public/swap-experience.html): slab modal, inset search
// with a left accent bar, underline tabs, flat chips, square chain badge.

import { ReactNode, useEffect, useMemo, useState } from "react";
import { isAddress } from "viem";
import Modal from "./Modal";
import TokenLogo from "./TokenLogo";
import TokenTrustConfirm from "./TokenTrustConfirm";
import { ChainTab, GroupHeader, TokenRow } from "./TokenPickerRows";
import { tokenKeyOf, type TokenTrust } from "../data/tokenTrust";

export interface PickerToken {
  tokenKey?: string;
  address?: string;
  ticker: string;
  name?: string;
  logo?: ReactNode;
  balance?: string;
  balanceUSD?: number;
  chainName?: string;
  chainColor?: string;
  chainId?: number;
  logoUrl?: string;
  isNative?: boolean;
  badge?: "TRENDING" | "VERIFIED" | "NEW" | "LP" | "WARNING" | "UNCONFIRMED";
  /** Trust label; look-alike and unverified tokens ask once before selection. */
  trust?: TokenTrust;
}

/** Key for the one-time acknowledgement of an unverified token. */
export function ackKeyOf(t: PickerToken): string {
  return `${t.chainId ?? ""}:${tokenKeyOf(t)}`;
}

/** `selected` is a lowercased address or "native"; older callers pass the raw address or ticker. */
function matchesSelected(t: PickerToken, selected?: string): boolean {
  if (!selected) return false;
  const key = selected.toLowerCase();
  if (key === "native") return !!t.isNative;
  return t.address ? t.address.toLowerCase() === key : t.ticker.toLowerCase() === key;
}

interface TokenPickerProps {
  open: boolean;
  onClose: () => void;
  tokens: PickerToken[];
  selected?: string;
  onSelect: (token: PickerToken) => void;
  /** Recent tokens shown as chips above the list */
  recent?: PickerToken[];
  /** Chains the user can filter on. If omitted, no tabs are shown. */
  chains?: { name: string; color?: string }[];
  title?: string;
  /** When the list is filtered by rail capability, show this banner explaining why. */
  restrictedReason?: string;
  showBalances?: boolean;
  showBadges?: boolean;
  /** Unverified tokens already confirmed once (`ackKeyOf` keys). */
  acknowledged?: Set<string>;
  onAcknowledge?: (key: string) => void;
  /** Finds a token that is not listed by its pasted address; null when there is none. */
  onLookup?: (address: string) => Promise<PickerToken | null>;
}

export default function TokenPicker({
  open,
  onClose,
  tokens,
  selected,
  onSelect,
  recent,
  chains,
  title = "Select a token",
  restrictedReason,
  showBalances = true,
  showBadges = true,
  acknowledged,
  onAcknowledge,
  onLookup,
}: TokenPickerProps) {
  const [query, setQuery] = useState("");
  const [activeChain, setActiveChain] = useState<string>("ALL");
  const [checking, setChecking] = useState<PickerToken | null>(null);

  const pick = (token: PickerToken) => {
    const needsCheck = (token.trust === "lookalike" || token.trust === "unverified") && !acknowledged?.has(ackKeyOf(token));
    if (needsCheck) setChecking(token);
    else onSelect(token);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tokens.filter((t) => {
      if (activeChain !== "ALL" && t.chainName !== activeChain) return false;
      if (!q) return true;
      return (
        t.ticker.toLowerCase().includes(q) ||
        t.name?.toLowerCase().includes(q) ||
        t.address?.toLowerCase().includes(q)
      );
    });
  }, [tokens, query, activeChain]);

  // A pasted address that matches nothing in the list is looked up on chain.
  const pasted = query.trim();
  const lookupAddress = onLookup && filtered.length === 0 && isAddress(pasted, { strict: false }) ? pasted : null;
  const [lookup, setLookup] = useState<PickerToken | "loading" | "missing" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!lookupAddress || !onLookup) return;
    let stale = false;
    setLookup("loading");
    onLookup(lookupAddress).then(
      (token) => { if (!stale) setLookup(token ?? "missing"); },
      () => { if (!stale) setLookup("failed"); },
    );
    return () => { stale = true; };
  }, [lookupAddress, onLookup, attempt]);

  // Sort: balance-holders first (by value), then verified, then the incoming
  // order (token lists arrive rank-sorted). Array.sort is stable.
  const sorted = useMemo(() => {
    return [...filtered].sort((a, b) => {
      if (showBalances) {
        const aHas = (a.balanceUSD ?? 0) > 0 ? 1 : 0;
        const bHas = (b.balanceUSD ?? 0) > 0 ? 1 : 0;
        if (aHas !== bHas) return bHas - aHas;
        if (aHas) return (b.balanceUSD ?? 0) - (a.balanceUSD ?? 0);
      }
      return (a.trust === "verified" ? 0 : 1) - (b.trust === "verified" ? 0 : 1);
    });
  }, [filtered, showBalances]);

  // "Your balances" / "All tokens" split — ported from the draft's `.ghead`
  // grouping. Only when balances are shown; otherwise one flat list.
  const held = useMemo(
    () => (showBalances ? sorted.filter((t) => (t.balanceUSD ?? 0) > 0) : []),
    [sorted, showBalances],
  );
  const rest = useMemo(
    () => (showBalances ? sorted.filter((t) => !((t.balanceUSD ?? 0) > 0)) : sorted),
    [sorted, showBalances],
  );

  return (
    <Modal open={open} onClose={onClose} title={title} eyebrow="TOKEN" maxWidth={500} theme="slab">
      {/* Search — left accent bar inset, matching the draft's .search::before */}
      <div style={{ position: "relative", marginBottom: 13, borderRadius: 4, overflow: "hidden", background: "rgba(255,255,255,0.03)" }}>
        <span aria-hidden style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 2, background: "var(--widget-primary, #FF8A00)", opacity: 0.5 }} />
        <svg
          width="13"
          height="13"
          viewBox="0 0 14 14"
          style={{
            position: "absolute",
            left: 13,
            top: "50%",
            transform: "translateY(-50%)",
            color: "rgba(255,255,255,0.36)",
          }}
        >
          <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.5" fill="none" />
          <path d="M9.5 9.5L13 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <input
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search ticker, name, or paste address"
          style={{
            width: "100%",
            padding: "11px 12px 11px 34px",
            background: "transparent",
            border: "none",
            color: "#fff",
            fontFamily: "Inter, sans-serif",
            fontSize: 12.5,
            outline: "none",
          }}
        />
      </div>

      {/* Restriction banner — explains why the list is rail-limited */}
      {restrictedReason && (
        <div
          style={{
            display: "flex",
            alignItems: "flex-start",
            gap: 8,
            padding: "9px 11px",
            marginBottom: 12,
            background: "rgba(96,165,250,0.06)",
            border: "1px solid rgba(96,165,250,0.20)",
            borderRadius: 4,
            fontSize: 11,
            color: "rgba(255,255,255,0.75)",
            lineHeight: 1.5,
          }}
        >
          <span style={{ color: "#93C5FD", flexShrink: 0, marginTop: 1, fontWeight: 700 }}>i</span>
          <span>{restrictedReason}</span>
        </div>
      )}

      {/* Chain filter tabs */}
      {chains && chains.length > 0 && (
        <div
          style={{
            display: "flex",
            gap: 20,
            marginBottom: 14,
            overflowX: "auto",
            borderBottom: "1px solid rgba(255,255,255,0.07)",
          }}
        >
          <ChainTab name="ALL" active={activeChain === "ALL"} onClick={() => setActiveChain("ALL")} />
          {chains.map((c) => (
            <ChainTab
              key={c.name}
              name={c.name}
              color={c.color}
              active={activeChain === c.name}
              onClick={() => setActiveChain(c.name)}
            />
          ))}
        </div>
      )}

      {/* Recent chips */}
      {recent && recent.length > 0 && (
        <>
          <p
            style={{
              fontSize: 9,
              letterSpacing: "0.35em",
              color: "rgba(255,255,255,0.40)",
              textTransform: "uppercase",
              fontWeight: 700,
              margin: "0 0 8px",
            }}
          >
            Recent
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 16 }}>
            {recent.map((t) => {
              const isSelected = matchesSelected(t, selected);
              return (
              <button
                key={ackKeyOf(t)}
                type="button"
                onClick={() => pick(t)}
                style={{
                  // Flat chip from the draft's `.chip` — no border box, state
                  // reads from the background wash alone. The logo stays (the
                  // draft's chip is text-only) so identity matches the list.
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "5px 10px 5px 6px",
                  background: isSelected ? "rgba(var(--widget-primary-rgb, 255, 138, 0), 0.15)" : "rgba(255,255,255,0.035)",
                  border: "none",
                  borderRadius: 3,
                  color: isSelected ? "var(--widget-primary, #FF8A00)" : "rgba(255,255,255,0.85)",
                  fontFamily: "Inter, sans-serif",
                  fontSize: 10.5,
                  fontWeight: 500,
                  cursor: "pointer",
                  transition: "all 150ms ease",
                }}
                onMouseEnter={(e) => {
                  if (!isSelected) e.currentTarget.style.background = "rgba(var(--widget-primary-rgb, 255, 138, 0), 0.10)";
                }}
                onMouseLeave={(e) => {
                  if (!isSelected) e.currentTarget.style.background = "rgba(255,255,255,0.035)";
                }}
              >
                {/* Compact tile for the recents row — TokenLogo tries TrustWallet image first. */}
                <TokenLogo
                  ticker={t.ticker}
                  chainId={t.chainId}
                  address={t.address}
                  logoUrl={t.logoUrl}
                  isNative={t.isNative}
                  size={16}
                />
                {t.ticker}
              </button>
              );
            })}
          </div>
        </>
      )}

      {/* List, or the one-time check for an unverified token */}
      {checking ? (
        <TokenTrustConfirm
          token={checking}
          onBack={() => setChecking(null)}
          onConfirm={() => {
            onAcknowledge?.(ackKeyOf(checking));
            setChecking(null);
            onSelect(checking);
          }}
        />
      ) : (
      <div role="listbox" aria-label="Tokens" style={{ display: "flex", flexDirection: "column", marginRight: -8, paddingRight: 8 }}>
        {lookupAddress && typeof lookup === "object" ? (
          <>
            <GroupHeader label="Found by address" />
            <TokenRow
              token={lookup}
              isSelected={matchesSelected(lookup, selected)}
              onSelect={pick}
              showBalances={showBalances}
              showBadges={showBadges}
            />
          </>
        ) : lookupAddress ? (
          <div role="status" style={{ padding: "32px 20px", textAlign: "center", color: "rgba(255,255,255,0.40)", fontSize: 13 }}>
            {lookup === "loading" && "Looking up this address…"}
            {lookup === "missing" && "No supported token at this address on this network."}
            {lookup === "failed" && (
              <>
                <p style={{ margin: "0 0 8px" }}>Could not read this address.</p>
                <button
                  type="button"
                  onClick={() => setAttempt((n) => n + 1)}
                  style={{ background: "none", border: "none", color: "var(--widget-primary, #FF8A00)", fontSize: 12, fontWeight: 600, cursor: "pointer", fontFamily: "Inter, sans-serif" }}
                >
                  Try again
                </button>
              </>
            )}
          </div>
        ) : sorted.length === 0 ? (
          <div
            style={{
              padding: "32px 20px",
              textAlign: "center",
              color: "rgba(255,255,255,0.40)",
              fontSize: 13,
            }}
          >
            <p style={{ margin: "0 0 4px" }}>No tokens match "{query}"</p>
            <p style={{ margin: 0, fontSize: 11 }}>
              {onLookup ? "Try a different search or paste a token address." : "Try a different search."}
            </p>
          </div>
        ) : (
          <>
            {held.length > 0 && <GroupHeader label="Your balances" />}
            {held.map((token) => (
              <TokenRow
                key={(token.address || "") + token.ticker + (token.chainName || "")}
                token={token}
                isSelected={matchesSelected(token, selected)}
                onSelect={pick}
                showBalances={showBalances}
                showBadges={showBadges}
              />
            ))}
            {showBalances && rest.length > 0 && <GroupHeader label="All tokens" />}
            {rest.map((token) => (
              <TokenRow
                key={(token.address || "") + token.ticker + (token.chainName || "")}
                token={token}
                isSelected={matchesSelected(token, selected)}
                onSelect={pick}
                showBalances={showBalances}
                showBadges={showBadges}
              />
            ))}
          </>
        )}
      </div>
      )}
    </Modal>
  );
}
