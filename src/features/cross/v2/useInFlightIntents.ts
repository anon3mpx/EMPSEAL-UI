import { useEffect, useState } from "react";
import { notifyArrivalOnce } from "./arrivalNotice";
import type { CrossV2Client } from "./client";
import { noteIntentStatus, openIntents } from "./journeyStore";
import { TERMINAL_STATUSES } from "./receiptTiming";

const POLL_MS = 15_000;

export interface InFlight {
  count: number;
  /** The newest unfinished transfer, for the navbar link. */
  latestId: string | null;
}

function unfinished(wallet: string) {
  return openIntents(wallet)
    .filter((i) => !i.lastStatus || !TERMINAL_STATUSES.has(i.lastStatus))
    .sort((a, b) => b.createdAt - a.createdAt);
}

function summary(wallet: string | undefined): InFlight {
  if (!wallet) return { count: 0, latestId: null };
  const open = unfinished(wallet);
  return { count: open.length, latestId: open[0]?.intentId ?? null };
}

/**
 * Transfers this wallet started that have not finished, from this device's
 * store. While the page is visible it asks the server for each one's status
 * every 15 s, records it, and shows the arrival notice once.
 */
export function useInFlightIntents(client: CrossV2Client, wallet: string | undefined): InFlight {
  const [state, setRaw] = useState<InFlight>(() => summary(wallet));
  const setState = (next: InFlight) =>
    setRaw((prev) => (prev.count === next.count && prev.latestId === next.latestId ? prev : next));

  useEffect(() => {
    setState(summary(wallet));
    if (!wallet) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") {
        await Promise.all(unfinished(wallet).map(async (i) => {
          try {
            const s = await client.status(i.intentId, ctrl.signal);
            if (ctrl.signal.aborted || !s?.status) return;
            noteIntentStatus(wallet, i.intentId, s.status);
            if (s.status === "delivered") notifyArrivalOnce(i.intentId, "Transfer arrived", "Your funds are in the destination wallet.");
          } catch {
            // offline or server error: try again next round
          }
        }));
        if (ctrl.signal.aborted) return;
        setState(summary(wallet));
      }
      if (unfinished(wallet).length > 0) timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      ctrl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [client, wallet]);

  return state;
}
