/** Pair volatility class, as `classifyPair` returns it (V = volatile, S = stable). */
export type PairType = "V/V" | "V/S" | "S/S";

/**
 * Default slippage when the user leaves it on Auto: tight for stable pairs,
 * wider as volatility grows. Unknown pairs get the middle value.
 */
export function autoSlippageBps(pairType: PairType | undefined): number {
  if (pairType === "S/S") return 10;
  if (pairType === "V/V") return 100;
  return 50;
}
