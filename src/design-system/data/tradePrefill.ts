// Links that start a trade from a holding, and the parsers Swap and Cross use
// to apply them once on load. Anything unknown or malformed is dropped, so a
// bad link opens the page with its usual defaults.
import { pickToken, type SwapHookToken } from "./swapV2Adapters";
import { getV2Chain } from "./v2ChainView";

type AssetRef = { chainId: number; address?: string; isNative?: boolean };

const AMOUNT = /^\d+(\.\d+)?$/;
const ADDRESS = /^0x[0-9a-fA-F]+$/;
/** Solana mints are base58 and case-sensitive, so they keep their case. */
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

const keyOf = (a: AssetRef) => (a.isNative || !a.address ? "native" : ADDRESS.test(a.address) ? a.address.toLowerCase() : a.address);

export function swapHref(asset: AssetRef): string {
  return `/swap-v2?chain=${asset.chainId}&from=${keyOf(asset)}`;
}

export function crossHref(asset: AssetRef): string {
  return `/cross-v2?engine=v2&fromChain=${asset.chainId}&from=${keyOf(asset)}`;
}

function chainParam(v: string | null): number | undefined {
  if (!v || !/^\d+$/.test(v)) return undefined;
  return Number(v);
}

function tokenKeyParam(v: string | null): string | undefined {
  if (!v) return undefined;
  if (v === "native") return "native";
  if (ADDRESS.test(v)) return v.toLowerCase();
  return BASE58.test(v) ? v : undefined;
}

function findToken(tokens: SwapHookToken[], key: string | undefined): SwapHookToken | undefined {
  if (!key) return undefined;
  return (key === "native" ? pickToken(tokens, { ticker: "", isNative: true }) : pickToken(tokens, { ticker: "", address: key })) ?? undefined;
}

export function parseSwapPrefill(
  search: string,
  tokens: SwapHookToken[],
): { chainId?: number; from?: SwapHookToken; to?: SwapHookToken; amount?: string } {
  const q = new URLSearchParams(search);
  const out: { chainId?: number; from?: SwapHookToken; to?: SwapHookToken; amount?: string } = {};
  const chainId = chainParam(q.get("chain"));
  if (chainId != null && getV2Chain(chainId)) out.chainId = chainId;
  const from = findToken(tokens, tokenKeyParam(q.get("from")));
  if (from) out.from = from;
  const to = findToken(tokens, tokenKeyParam(q.get("to")));
  if (to) out.to = to;
  const amount = q.get("amount");
  if (amount && AMOUNT.test(amount)) out.amount = amount;
  return out;
}

export function parseCrossPrefill(search: string): { fromChainId?: number; fromKey?: string; toChainId?: number; toKey?: string; amount?: string } {
  const q = new URLSearchParams(search);
  const out: { fromChainId?: number; fromKey?: string; toChainId?: number; toKey?: string; amount?: string } = {};
  const fromChainId = chainParam(q.get("fromChain"));
  if (fromChainId != null) out.fromChainId = fromChainId;
  const fromKey = tokenKeyParam(q.get("from"));
  if (fromKey) out.fromKey = fromKey;
  const toChainId = chainParam(q.get("toChain"));
  if (toChainId != null) out.toChainId = toChainId;
  const toKey = tokenKeyParam(q.get("to"));
  if (toKey) out.toKey = toKey;
  const amount = q.get("amount");
  if (amount && AMOUNT.test(amount)) out.amount = amount;
  return out;
}
