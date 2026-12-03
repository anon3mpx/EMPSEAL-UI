// Journeys and transfers per wallet, so a reload or a closed tab can pick one up again (plan 6.3, 7.3); single transfers are also the
// wallet's history (kept after they finish, with their last status). Browser storage only: it is a convenience, never the record —
// the server's status is the truth, and a missing or cleared store loses nothing on-chain.
const MAX_PER_WALLET = 10;
const MAX_HISTORY = 30;
const walletKey = (wallet: string) => /^0x[0-9a-f]{40}$/i.test(wallet) ? wallet.toLowerCase() : wallet;

function walletList<T extends { id: string }>(key: string, max = MAX_PER_WALLET) {
  const readAll = (): Record<string, T[]> => {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? "{}");
      return v && typeof v === "object" && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  };
  const writeAll = (v: Record<string, T[]>) => {
    try {
      localStorage.setItem(key, JSON.stringify(v));
    } catch {
      /* storage unavailable: resume simply is not offered */
    }
  };
  return {
    list(wallet: string): T[] {
      const l = readAll()[walletKey(wallet)];
      return Array.isArray(l) ? l.filter((x) => typeof x?.id === "string") : [];
    },
    remember(wallet: string, item: T) {
      const all = readAll();
      const w = walletKey(wallet);
      all[w] = [item, ...(all[w] ?? []).filter((x) => x.id !== item.id)].slice(0, max);
      writeAll(all);
    },
    /** Changes a kept item in place (its position is unchanged); an unknown id is ignored. */
    update(wallet: string, id: string, patch: Partial<T>) {
      const all = readAll();
      const w = walletKey(wallet);
      if (!(all[w] ?? []).some((x) => x.id === id)) return;
      all[w] = all[w]!.map((x) => (x.id === id ? { ...x, ...patch } : x));
      writeAll(all);
    },
    forget(wallet: string, id: string) {
      const all = readAll();
      const w = walletKey(wallet);
      all[w] = (all[w] ?? []).filter((x) => x.id !== id);
      writeAll(all);
    },
  };
}

export interface StoredJourney {
  journeyId: string;
  createdAt: number;
  /** CAIP-2 ids, for labels before the server answers. */
  fromChain: string;
  viaChain: string;
  toChain: string;
  toAsset: string;
  recipient: string;
  /** Swap tails resume from the destination wallet even if the source address was pasted. */
  tail?: "swap";
  viaAsset?: string;
  sender?: string;
  deposit?: { intentId: string; instruction: import("./planCheck").DepositInstruction; rail: string };
}
const journeys = walletList<StoredJourney & { id: string }>("empx.v2.journeys");
export const openJourneys = (wallet: string): StoredJourney[] => journeys.list(wallet);
export const rememberJourney = (wallet: string, j: StoredJourney) => journeys.remember(wallet, { ...j, id: j.journeyId });
export const forgetJourney = (wallet: string, journeyId: string) => journeys.forget(wallet, journeyId);

/** A single-order transfer the wallet started, with the source transactions it sent (for explorer links before the server lists them). */
export interface StoredIntent {
  intentId: string;
  compositionId?: string;
  sender?: string;
  recipient?: string;
  outputDecimals?: number;
  createdAt: number;
  fromChain: string;
  toChain: string;
  toAsset: string;
  /** The compiled rail (for its explorer link). Absent on transfers stored before it was recorded. */
  rail?: string;
  /** `stepId` says what each transaction was (fee, approval, transfer). Absent on transfers stored before it was recorded. */
  sourceTxs: Array<{ chainId: number; hash: string; stepId?: string }>;
  /** The last status the page saw (the intent's, or the combined state with a gas top-up), for the history list. */
  lastStatus?: string;
  /** The quoted arrival estimate at commit, for the receipt countdown. */
  etaSec?: number | null;
}
const intents = walletList<StoredIntent & { id: string }>("empx.v2.intents", MAX_HISTORY);
export const openIntents = (wallet: string): StoredIntent[] => intents.list(wallet);
export const rememberIntent = (wallet: string, i: StoredIntent) => intents.remember(wallet, { ...i, id: i.intentId });
export const forgetIntent = (wallet: string, intentId: string) => intents.forget(wallet, intentId);
export const noteIntentStatus = (wallet: string, intentId: string, lastStatus: string) => intents.update(wallet, intentId, { lastStatus });

export interface StoredBasket {
  basketId: string;
  createdAt: number;
}
const baskets = walletList<StoredBasket & { id: string }>("empx.v2.baskets");
export const openBaskets = (wallet: string): StoredBasket[] => baskets.list(wallet);
export const rememberBasket = (wallet: string, b: StoredBasket) => baskets.remember(wallet, { ...b, id: b.basketId });
export const forgetBasket = (wallet: string, basketId: string) => baskets.forget(wallet, basketId);
