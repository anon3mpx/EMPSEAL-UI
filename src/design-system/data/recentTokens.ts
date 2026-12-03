/**
 * Recently picked tokens per chain, newest first. Keys are `tokenKeyOf`
 * values (lowercased address or `native`). Storage failures (private mode,
 * blocked storage) read as an empty list and drop writes.
 */
const MAX_RECENT = 4;
const storageKey = (chainId: number) => `empx.recentTokens.${chainId}`;

export function readRecentTokens(chainId: number): string[] {
  try {
    const raw = localStorage.getItem(storageKey(chainId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string").slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

export function rememberRecentToken(chainId: number, key: string): void {
  const next = [key, ...readRecentTokens(chainId).filter((k) => k !== key)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(storageKey(chainId), JSON.stringify(next));
  } catch {
    // storage unavailable: recents simply don't persist
  }
}

const ACK_KEY = "empx.ackTokens";

/** Unverified tokens the user has already confirmed once (`chainId:tokenKey`). */
export function readAcknowledgedTokens(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(ACK_KEY) ?? "[]");
    return new Set(Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

export function rememberAcknowledgedToken(key: string): Set<string> {
  const next = readAcknowledgedTokens();
  next.add(key);
  try {
    localStorage.setItem(ACK_KEY, JSON.stringify([...next]));
  } catch {
    // storage unavailable: the user is asked again next session
  }
  return next;
}
