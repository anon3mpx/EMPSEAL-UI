// Small balances worth gathering into one token, for the Portfolio "Gather"
// button. The sweep itself is the existing Sweep wallet basket; this only
// picks what to preselect and where to send it.
import type { PortfolioAsset } from "../EmpxPortfolioPanel";

export const GATHER_MIN_USD = 1;
export const GATHER_MAX_USD = 50;
/** The basket's leg limit. */
const MAX_LEGS = 10;
const BASE_USDC = { chainId: 8453, address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", label: "USDC on Base" };
const HEX = /^0x[0-9a-fA-F]{40}$/;

type Target = { chainId: number; address: string };

const erc20Id = (chainId: number, address: string) => `eip155:${chainId}/erc20:${address.toLowerCase()}`;
const isErc20 = (a: PortfolioAsset): a is PortfolioAsset & { chainId: number; address: string } =>
  !a.isNative && a.chainId != null && HEX.test(a.address ?? "");

export function findGatherCandidates(assets: PortfolioAsset[], target: Target): { assets: PortfolioAsset[]; totalUsd: number } {
  const targetId = erc20Id(target.chainId, target.address);
  const picked = assets
    .filter(isErc20)
    .filter((a) => erc20Id(a.chainId, a.address) !== targetId)
    .filter((a) => a.balanceUSD >= GATHER_MIN_USD && a.balanceUSD <= GATHER_MAX_USD)
    .sort((a, b) => b.balanceUSD - a.balanceUSD)
    .slice(0, MAX_LEGS);
  return { assets: picked, totalUsd: picked.reduce((sum, a) => sum + a.balanceUSD, 0) };
}

/** USDC on the chain where the wallet holds the most of it; Base USDC when it holds none. */
export function defaultGatherTarget(assets: PortfolioAsset[]): { chainId: number; address: string; label: string } {
  const best = assets
    .filter(isErc20)
    .filter((a) => a.ticker === "USDC")
    .sort((a, b) => b.balanceUSD - a.balanceUSD)[0];
  return best ? { chainId: best.chainId, address: best.address.toLowerCase(), label: `USDC on ${best.chainName}` } : BASE_USDC;
}

export function gatherHref(target: Target, assets: PortfolioAsset[]): string {
  const select = assets.filter(isErc20).map((a) => encodeURIComponent(erc20Id(a.chainId, a.address))).join(",");
  return `/multi-v2?engine=v2&mode=wallet-liquidator&target=${encodeURIComponent(erc20Id(target.chainId, target.address))}&select=${select}`;
}

const ERC20_ID = /^eip155:(\d+)\/erc20:(0x[0-9a-fA-F]{40})$/;

/** The sweep's link: null unless it asks for Sweep wallet; unreadable ids are dropped. */
export function parseGatherLink(search: string): { target?: Target; select: string[] } | null {
  const q = new URLSearchParams(search);
  if (q.get("mode") !== "wallet-liquidator") return null;
  const m = ERC20_ID.exec(q.get("target") ?? "");
  const select = (q.get("select") ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => ERC20_ID.test(s));
  return { ...(m ? { target: { chainId: Number(m[1]), address: m[2]!.toLowerCase() } } : {}), select };
}
