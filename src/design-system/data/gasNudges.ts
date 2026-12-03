// Gas nudges: default the cross-chain gas top-up on when the destination wallet
// has nothing to pay gas with, and point Portfolio at chains where the wallet
// holds value but no native token.
import type { PortfolioAsset } from "../EmpxPortfolioPanel";

/** On when the destination's native balance is unknown or below `minWei`. */
export function gasTopUpDefault(i: { destNativeWei: bigint | undefined; minWei: bigint }): boolean {
  return i.destNativeWei === undefined || i.destNativeWei < i.minWei;
}

const hasGas = (a: PortfolioAsset) => a.balanceUSD > 0 || Number(String(a.balance).replace(/,/g, "")) > 0;

/** Chains where non-native holdings total at least `minUsd` and there is no native balance, largest first. */
export function chainsNeedingGas(assets: PortfolioAsset[], minUsd = 5): Array<{ chainId: number; chainName: string; heldUsd: number }> {
  const byChain = new Map<number, { chainName: string; heldUsd: number; gas: boolean }>();
  for (const a of assets) {
    if (a.chainId == null) continue;
    const c = byChain.get(a.chainId) ?? { chainName: a.chainName, heldUsd: 0, gas: false };
    if (a.isNative) c.gas ||= hasGas(a);
    else c.heldUsd += a.balanceUSD;
    byChain.set(a.chainId, c);
  }
  return [...byChain.entries()]
    .filter(([, c]) => !c.gas && c.heldUsd >= minUsd)
    .map(([chainId, c]) => ({ chainId, chainName: c.chainName, heldUsd: c.heldUsd }))
    .sort((a, b) => b.heldUsd - a.heldUsd);
}

/** The Gas page with a destination chain preselected. */
export const gasTopUpHref = (chainId: number) => `/gas-v2?to=${chainId}`;

/** The `?to=` destination chain id, or undefined when absent or not a number. */
export function parseGasTarget(search: string): number | undefined {
  const v = new URLSearchParams(search).get("to");
  return v && /^\d+$/.test(v) ? Number(v) : undefined;
}
