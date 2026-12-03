import type { StoredIntent } from "./journeyStore";
import type { IntentStatus } from "./types";

/** Statuses after which nothing more happens to a transfer. */
export const TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  "delivered", "claimed", "refunded", "failed", "expired", "canceled",
]);

/**
 * Seconds left on a transfer's estimate. Starts from the server's createdAt
 * when it sends one (gate G2), else the commit time stored on this device;
 * the estimate is the server's etaSec, else the quoted one stored at commit.
 * Null when no estimate is known or the transfer is finished: the receipt then
 * shows no countdown rather than "0 s left".
 */
export function remainingSec(i: {
  status: Pick<IntentStatus, "status" | "createdAt" | "etaSec"> | null;
  stored: Pick<StoredIntent, "createdAt" | "etaSec">;
  nowMs: number;
}): { sec: number; overdue: boolean } | null {
  if (i.status && TERMINAL_STATUSES.has(i.status.status)) return null;
  const eta = i.status?.etaSec ?? i.stored.etaSec;
  if (eta == null || !Number.isFinite(eta)) return null;
  const serverStart = i.status?.createdAt ? Date.parse(i.status.createdAt) : NaN;
  const start = Number.isFinite(serverStart) ? serverStart : i.stored.createdAt;
  const left = Math.ceil((start + eta * 1000 - i.nowMs) / 1000);
  return left > 0 ? { sec: left, overdue: false } : { sec: 0, overdue: true };
}

/** "About 12 s left", or minutes from 90 s. */
export function remainingLabel(sec: number): string {
  return sec >= 90 ? `About ${Math.round(sec / 60)} min left` : `About ${sec} s left`;
}
