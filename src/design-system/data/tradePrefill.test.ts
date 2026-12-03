import { describe, expect, it } from "vitest";
import type { SwapHookToken } from "./swapV2Adapters";
import { crossHref, parseCrossPrefill, parseSwapPrefill, swapHref } from "./tradePrefill";

const tok = (ticker: string, address: string, isNative = false): SwapHookToken => ({
  ticker, name: ticker, address, decimal: 18, decimals: 18, chainName: "Arbitrum", chainId: 42161, isNative,
});
const arbitrumTokens = [
  tok("ETH", "0x0000000000000000000000000000000000000000", true),
  tok("USDC", "0xaf88d065e77c8cC2239327C5EDb3A432268e5831"),
];

describe("tradePrefill", () => {
  it("builds swap and move links, native by keyword", () => {
    expect(swapHref({ chainId: 8453, isNative: true })).toBe("/swap-v2?chain=8453&from=native");
    expect(crossHref({ chainId: 8453, address: "0xAbC" })).toBe("/cross-v2?engine=v2&fromChain=8453&from=0xabc");
  });
  it("parses a swap prefill against the chain's token list", () => {
    const p = parseSwapPrefill("?chain=42161&from=native&to=0xaf88d065e77c8cc2239327c5edb3a432268e5831&amount=1.5", arbitrumTokens);
    expect(p.chainId).toBe(42161);
    expect(p.from?.ticker).toBe("ETH");
    expect(p.to?.ticker).toBe("USDC");
    expect(p.amount).toBe("1.5");
  });
  it("ignores unknown tokens and invalid amounts", () => {
    expect(parseSwapPrefill("?from=0xdead&amount=abc", arbitrumTokens)).toEqual({});
  });
  it("ignores an unsupported chain", () => {
    expect(parseSwapPrefill("?chain=999999", arbitrumTokens)).toEqual({});
  });
  it("parses a cross prefill", () => {
    expect(parseCrossPrefill("?engine=v2&fromChain=8453&from=0xAbC&toChain=42161&to=native&amount=2")).toEqual({
      fromChainId: 8453, fromKey: "0xabc", toChainId: 42161, toKey: "native", amount: "2",
    });
    expect(parseCrossPrefill("?engine=v2&fromChain=abc&from=x y&amount=-1")).toEqual({});
  });
  it("keeps the case of a Solana mint", () => {
    const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    expect(crossHref({ chainId: 1151111081099710, address: mint })).toBe(`/cross-v2?engine=v2&fromChain=1151111081099710&from=${mint}`);
    expect(parseCrossPrefill(`?fromChain=1151111081099710&from=${mint}`).fromKey).toBe(mint);
  });
});
