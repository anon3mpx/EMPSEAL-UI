import { describe, expect, it } from "vitest";
import type { PortfolioAsset } from "../EmpxPortfolioPanel";
import { chainsNeedingGas, gasTopUpDefault, gasTopUpHref, parseGasTarget } from "./gasNudges";

const usdcBase = (usd: number): PortfolioAsset => ({ ticker: "USDC", chainId: 8453, address: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", chainName: "Base", balance: String(usd), balanceUSD: usd });
const ethBase = (usd: number): PortfolioAsset => ({ ticker: "ETH", chainId: 8453, isNative: true, chainName: "Base", balance: "0.00001", balanceUSD: usd });
const usdcArb = (usd: number): PortfolioAsset => ({ ticker: "USDC", chainId: 42161, address: "0xaf88d065e77c8cc2239327c5edb3a432268e5831", chainName: "Arbitrum", balance: String(usd), balanceUSD: usd });

describe("gasNudges", () => {
  it("turns the gas top-up on only when the destination is short", () => {
    expect(gasTopUpDefault({ destNativeWei: 0n, minWei: 10n })).toBe(true);
    expect(gasTopUpDefault({ destNativeWei: 100n, minWei: 10n })).toBe(false);
    expect(gasTopUpDefault({ destNativeWei: undefined, minWei: 10n })).toBe(true);
  });
  it("finds chains with value but no native gas", () => {
    expect(chainsNeedingGas([usdcBase(40)])).toEqual([{ chainId: 8453, chainName: "Base", heldUsd: 40 }]);
    expect(chainsNeedingGas([usdcBase(40), ethBase(0.01)])).toEqual([]);
    expect(chainsNeedingGas([usdcBase(2)])).toEqual([]);
  });
  it("adds up holdings per chain, largest first, with a custom floor", () => {
    expect(chainsNeedingGas([usdcBase(3), { ...usdcBase(3), address: "0x1", ticker: "DAI" }, usdcArb(90)])).toEqual([
      { chainId: 42161, chainName: "Arbitrum", heldUsd: 90 },
      { chainId: 8453, chainName: "Base", heldUsd: 6 },
    ]);
    expect(chainsNeedingGas([usdcBase(3)], 1)).toHaveLength(1);
  });
  it("treats a native row with a zero balance as no gas", () => {
    expect(chainsNeedingGas([usdcBase(40), { ...ethBase(0), balance: "0" }])).toHaveLength(1);
  });
  it("links to the Gas page for a chain and reads it back", () => {
    expect(gasTopUpHref(8453)).toBe("/gas-v2?to=8453");
    expect(parseGasTarget("?to=8453")).toBe(8453);
    expect(parseGasTarget("?to=base")).toBeUndefined();
    expect(parseGasTarget("")).toBeUndefined();
  });
});
