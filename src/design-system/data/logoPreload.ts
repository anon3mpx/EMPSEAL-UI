import { getTokensForChain } from "./v2TokenView";

const preloaded = new Set<number>();

/** Warm the browser cache with the first `count` token logos of a chain, once per chain. */
export function preloadTopLogos(chainId: number, count = 50): void {
  if (preloaded.has(chainId) || typeof Image === "undefined") return;
  preloaded.add(chainId);
  for (const token of getTokensForChain(chainId).slice(0, count)) {
    if (!token.logoUrl) continue;
    const img = new Image();
    img.src = token.logoUrl;
  }
}
