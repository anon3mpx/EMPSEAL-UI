/**
 * Token trust labels for the picker. Verification is a label, never a gate:
 * every routable token stays selectable (unverified ones after one
 * acknowledgement).
 */
export type TokenTrust = "verified" | "lookalike" | "unverified";

/** Best-ranked holder of a ticker counts as verified only up to this rank. */
export const VERIFIED_RANK_MAX = 250;

export interface TrustInput {
  chainId: number;
  ticker: string;
  isNative?: boolean;
  stable?: boolean;
  whitelisted?: boolean;
  featured?: boolean;
  rank?: number;
}

const rankOf = (t: TrustInput) => (typeof t.rank === "number" && Number.isFinite(t.rank) ? t.rank : Infinity);

/**
 * Groups by chain and upper-cased ticker. Native, stable, whitelisted and
 * featured tokens are verified, as is the best-ranked member of a group when
 * within VERIFIED_RANK_MAX. Other members of a group that has a verified
 * token are look-alikes; everything else is unverified.
 */
export function classifyTokens<T extends TrustInput>(tokens: T[]): Map<T, TokenTrust> {
  const groups = new Map<string, T[]>();
  for (const t of tokens) {
    const key = `${t.chainId}:${t.ticker.toUpperCase()}`;
    const group = groups.get(key);
    if (group) group.push(t);
    else groups.set(key, [t]);
  }

  const out = new Map<T, TokenTrust>();
  for (const group of groups.values()) {
    const best = group.reduce((a, b) => (rankOf(b) < rankOf(a) ? b : a));
    const verified = new Set(group.filter((t) =>
      t.isNative || t.stable || t.whitelisted || t.featured || (t === best && rankOf(t) <= VERIFIED_RANK_MAX)));
    for (const t of group) {
      out.set(t, verified.has(t) ? "verified" : verified.size > 0 ? "lookalike" : "unverified");
    }
  }
  return out;
}

/** Stable key for a token on its chain: lowercased address, or `native`. */
export function tokenKeyOf(t: { address?: string; isNative?: boolean; ticker: string }): string {
  if (t.isNative) return "native";
  return t.address ? t.address.toLowerCase() : t.ticker.toUpperCase();
}

/** 0x25d8…a14e. */
export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
