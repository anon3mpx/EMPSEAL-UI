/**
 * Browser notification when a transfer arrives. Every access is guarded: the
 * API is missing on iOS Safari and in some embeds, and permission may be
 * denied. Nothing here throws.
 */
type NotificationLike = {
  permission?: NotificationPermission;
  requestPermission?: () => Promise<NotificationPermission>;
  new?: (title: string, options?: NotificationOptions) => unknown;
};

function api(): NotificationLike | undefined {
  try {
    return (globalThis as { Notification?: NotificationLike }).Notification ?? undefined;
  } catch {
    return undefined;
  }
}

/** True when a notice can be shown now or the user can still be asked. */
export function canNotify(): boolean {
  const N = api();
  return !!N && (N.permission === "granted" || N.permission === "default");
}

/** True when the browser already allows notices from this site. */
export function notifyGranted(): boolean {
  return api()?.permission === "granted";
}

/** Ask for permission. Call from a click handler. */
export async function requestArrivalNotice(): Promise<boolean> {
  const N = api();
  if (!N || typeof N.requestPermission !== "function") return N?.permission === "granted";
  try {
    return (await N.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

export function notifyArrival(title: string, body: string): void {
  const N = api();
  if (!N || N.permission !== "granted") return;
  try {
    new (N as unknown as new (t: string, o: NotificationOptions) => unknown)(title, { body });
  } catch {
    // some browsers only allow notifications from a service worker
  }
}

const notified = new Set<string>();

/** One notice per transfer, whichever poller sees the arrival first. */
export function notifyArrivalOnce(intentId: string, title: string, body: string): void {
  if (notified.has(intentId)) return;
  notified.add(intentId);
  notifyArrival(title, body);
}
