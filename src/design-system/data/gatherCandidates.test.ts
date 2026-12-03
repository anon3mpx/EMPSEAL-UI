import { describe, expect, it } from "vitest";
import type { PortfolioAsset } from "../EmpxPortfolioPanel";
import { GATHER_MAX_USD, GATHER_MIN_USD, defaultGatherTarget, findGatherCandidates, gatherHref, parseGatherLink } from "./gatherCandidates";

const BASE_USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const ARB_USDC = "0xaf88d065e77c8cc2239327c5edb3a432268e5831";
let n = 0;
const addr = () => `0x${(++n).toString(16).padStart(40, "0")}`;
const dust = (usd: number, chainId = 8453): PortfolioAsset => ({ ticker: `T${n}`, chainId, address: addr(), chainName: "Base", balance: "1", balanceUSD: usd });
const usdcBase = (usd: number): PortfolioAsset => ({ ticker: "USDC", chainId: 8453, address: BASE_USDC, chainName: "Base", balance: String(usd), balanceUSD: usd });
const usdcArb = (usd: number): PortfolioAsset => ({ ticker: "USDC", chainId: 42161, address: ARB_USDC, chainName: "Arbitrum", balance: String(usd), balanceUSD: usd });
const ethNative = (usd: number): PortfolioAsset => ({ ticker: "ETH", chainId: 8453, isNative: true, chainName: "Base", balance: "0.001", balanceUSD: usd });
const tenMore = (usd: number) => Array.from({ length: 10 }, () => dust(usd));
const baseUsdc = { chainId: 8453, address: BASE_USDC };

describe("gatherCandidates", () => {
  it("has the plan's bounds", () => {
    expect([GATHER_MIN_USD, GATHER_MAX_USD]).toEqual([1, 50]);
  });
  it("picks small non-native balances, skips the target, caps at 10, largest first", () => {
    const r = findGatherCandidates([dust(0.5), dust(3), dust(49), dust(80), usdcBase(20), ethNative(5), ...tenMore(2)], baseUsdc);
    expect(r.assets.every((a) => !a.isNative && a.balanceUSD >= 1 && a.balanceUSD <= 50)).toBe(true);
    expect(r.assets.find((a) => a.address === baseUsdc.address)).toBeUndefined();
    expect(r.assets).toHaveLength(10);
    expect(r.assets[0]!.balanceUSD).toBe(49);
    expect(r.totalUsd).toBe(49 + 3 + 8 * 2);
  });
  it("skips the target whatever the address case", () => {
    const r = findGatherCandidates([{ ...usdcBase(20), address: BASE_USDC.toUpperCase().replace("0X", "0x") }, dust(5)], baseUsdc);
    expect(r.assets).toHaveLength(1);
  });
  it("targets the chain with the most USDC, else Base", () => {
    expect(defaultGatherTarget([usdcArb(200), usdcBase(20)]).chainId).toBe(42161);
    expect(defaultGatherTarget([usdcArb(200), usdcBase(20)])).toMatchObject({ address: ARB_USDC, label: "USDC on Arbitrum" });
    expect(defaultGatherTarget([])).toEqual({ chainId: 8453, address: BASE_USDC, label: "USDC on Base" });
  });
  it("links to the sweep with target and selection as CAIP-19 ids", () => {
    const a = dust(5);
    expect(gatherHref(baseUsdc, [a])).toBe(
      `/multi-v2?engine=v2&mode=wallet-liquidator&target=${encodeURIComponent(`eip155:8453/erc20:${BASE_USDC}`)}&select=${encodeURIComponent(`eip155:8453/erc20:${a.address}`)}`,
    );
  });
  it("reads its own link back, and ignores other pages' links", () => {
    const a = dust(5);
    const b = dust(7, 42161);
    expect(parseGatherLink(gatherHref(baseUsdc, [a, b]).split("?")[1]!)).toEqual({
      target: { chainId: 8453, address: BASE_USDC },
      select: [`eip155:8453/erc20:${a.address}`, `eip155:42161/erc20:${b.address}`],
    });
    expect(parseGatherLink("?engine=v2")).toBeNull();
    expect(parseGatherLink("?mode=wallet-liquidator&target=bogus&select=x")).toEqual({ select: [] });
  });
});
