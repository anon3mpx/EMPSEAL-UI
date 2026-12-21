import { describe, expect, it } from "vitest";
import {
  buildSplitQuoteBranches,
  buildSplitQuoteReviewTx,
  buildSplitQuoteRouteHops,
  formatSplitQuoteMinReceived,
  formatSplitQuoteOutput,
  formatV4PoolFee,
  getSplitQuoteBestRoute,
  getSplitQuoteFreshness,
  getSplitQuotePairType,
  getSplitQuotePriceImpactBps,
  getSplitQuoteRouteLabel,
  resolveSplitLegVenue,
  SPLIT_QUOTE_POLL_MS,
} from "./splitApiAdapters";
import type { SplitQuote } from "./splitApi";

const USDC = "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65";
const WHYPE = "0xbA876237B0F021A6c6D852d6c26E107997cC5E81";
const KNTQ = "0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0";
const EXECUTOR = "0x1D35E1c52187eca43Af49fc60026264A81b75967";
const AERO_ADAPTER = "0xAD1026c73A7D7d3A47f7f4927345B329985D7ffd";
const RAMSES_ADAPTER = "0x1C7fCEFe8d37B09dD7E9ABeC912A2106CAD55670";
const V4_ADAPTER = "0xb0bE70B4DA3f011Cf8A49cc459083DAFCa06D3A9";

const chain = { id: 99901, name: "Elysium", color: "#B5E61D" };
const tokens = [
  { address: USDC, ticker: "USDC" },
  { address: WHYPE, ticker: "WHYPE" },
  { address: KNTQ, ticker: "KNTQ" },
];

function makeQuote(over: Partial<SplitQuote> = {}): SplitQuote {
  return {
    chainId: 99901,
    status: "ok",
    mode: "split",
    fromNative: false,
    toNative: false,
    tokenIn: USDC,
    tokenOut: WHYPE,
    amountIn: "1000000000",
    amountOut: "25000000000000000000",
    minAmountOut: "24875000000000000000",
    singleAmountOut: "24000000000000000000",
    improvementBps: 416,
    priceImpactBps: 85,
    feeBps: 15,
    deadline: 2_000,
    estimatedSwapGas: "320000",
    splitExecutor: EXECUTOR,
    legs: [
      {
        shareBps: 6000,
        path: [USDC, WHYPE],
        adapters: [V4_ADAPTER],
        v4Pool: { currency0: USDC, currency1: WHYPE, fee: 3000, tickSpacing: 60, hooks: "0x0" },
        amountIn: "600000000",
        afterFee: "599100000",
        amountOut: "15000000000000000000",
      },
      {
        shareBps: 4000,
        path: [USDC, KNTQ, WHYPE],
        adapters: [AERO_ADAPTER, RAMSES_ADAPTER],
        v4Pool: null,
        amountIn: "400000000",
        afterFee: "399400000",
        amountOut: "10000000000000000000",
      },
    ],
    executorCalldata: "0xdeadbeef",
    executorValue: "0",
    verification: { ok: true, executorFindings: [] },
    ...over,
  };
}

describe("splitApiAdapters", () => {
  it("formats output and min-received amounts", () => {
    const q = makeQuote();
    expect(formatSplitQuoteOutput(q, 18)).toBe("25");
    expect(formatSplitQuoteMinReceived(q, 18)).toBe("24.875");
    expect(formatSplitQuoteOutput(null, 18)).toBe("0");
  });

  it("clamps quote freshness to 15s cadence and deadline - 15s", () => {
    const issuedAt = 1_000_000;
    expect(getSplitQuoteFreshness({ deadline: 1_200 }, issuedAt)).toEqual({
      issuedAt,
      validMs: SPLIT_QUOTE_POLL_MS,
    });
    // Deadline 22s away -> 22s - 15s = 7s safe window
    expect(getSplitQuoteFreshness({ deadline: 1_022 }, issuedAt)).toEqual({
      issuedAt,
      validMs: 7_000,
    });
    // Already past deadline - 15s -> floor at 1s
    expect(getSplitQuoteFreshness({ deadline: 1_005 }, issuedAt)).toEqual({
      issuedAt,
      validMs: 1_000,
    });
    expect(getSplitQuoteFreshness(null, issuedAt)).toBeNull();
  });

  it("builds multi-leg branches with Uniswap V4 fee tier and intermediate tickers", () => {
    const q = makeQuote();
    expect(buildSplitQuoteBranches(q, 99901, tokens)).toEqual([
      { pct: 60, via: "Uniswap V4", intermediateTickers: [], detail: "0.3%" },
      { pct: 40, via: "Aero → Ramses V3", intermediateTickers: ["KNTQ"] },
    ]);
    expect(formatV4PoolFee(500)).toBe("0.05%");
    expect(formatV4PoolFee(10_000)).toBe("1%");
    expect(formatV4PoolFee(0x800000)).toBe("Dynamic");
    expect(formatV4PoolFee(0)).toBeUndefined();
    expect(buildSplitQuoteRouteHops(q, chain, { ticker: "USDC" }, { ticker: "WHYPE" }, tokens)).toBeUndefined();
  });

  it("builds single-leg route hops for both standard and direct V4 quotes", () => {
    const singleV4 = makeQuote({
      mode: "single",
      improvementBps: 0,
      legs: [makeQuote().legs[0]!],
    });
    expect(buildSplitQuoteBranches(singleV4, 99901, tokens)).toBeUndefined();
    expect(buildSplitQuoteRouteHops(singleV4, chain, { ticker: "USDC" }, { ticker: "WHYPE" }, tokens)).toEqual([
      { ticker: "USDC", chainName: "Elysium", chainColor: "#B5E61D", via: "Uniswap V4" },
      { ticker: "WHYPE", chainName: "Elysium", chainColor: "#B5E61D", via: undefined },
    ]);
    expect(getSplitQuoteBestRoute(singleV4)).toBe("Uniswap V4 · Split API");

    const singleMultiHop = makeQuote({
      mode: "single",
      improvementBps: 0,
      legs: [makeQuote().legs[1]!],
    });
    expect(buildSplitQuoteRouteHops(singleMultiHop, chain, { ticker: "USDC" }, { ticker: "WHYPE" }, tokens)).toEqual([
      { ticker: "USDC", chainName: "Elysium", chainColor: "#B5E61D", via: "Aero" },
      { ticker: "KNTQ", chainName: "Elysium", chainColor: "#B5E61D", via: "Ramses V3" },
      { ticker: "WHYPE", chainName: "Elysium", chainColor: "#B5E61D", via: undefined },
    ]);
  });

  it("resolves route labels, price impact fallback, and review tx matching connected wallet", () => {
    const q = makeQuote();
    expect(getSplitQuoteRouteLabel(q)).toBe("+4.16% via 2-way split");
    expect(getSplitQuoteBestRoute(q)).toBe("2-way split · Split API");
    expect(getSplitQuoteRouteLabel(makeQuote({ mode: "split", improvementBps: 0 }))).toBe("2-way split");
    expect(getSplitQuoteRouteLabel(makeQuote({ mode: "single", improvementBps: 0 }))).toBe("Best route");

    expect(getSplitQuotePriceImpactBps(120, q)).toBe(120);
    expect(getSplitQuotePriceImpactBps(undefined, q)).toBe(85);
    expect(getSplitQuotePriceImpactBps(undefined, makeQuote({ priceImpactBps: null }))).toBeUndefined();
    expect(getSplitQuotePairType({ feeBps: 9 }, "V/V")).toBe("S/S");
    expect(getSplitQuotePairType({ feeBps: 15 }, "V/V")).toBe("V/S");
    expect(getSplitQuotePairType({ feeBps: 28 }, "S/S")).toBe("V/V");
    expect(getSplitQuotePairType({ feeBps: 20 }, "V/S")).toBe("V/S");
    expect(getSplitQuotePairType(null, "V/S")).toBe("V/S");

    expect(buildSplitQuoteReviewTx(q, "0xAaBb", "0xaabb")).toEqual({
      to: EXECUTOR,
      data: "0xdeadbeef",
      value: "0",
    });
    expect(buildSplitQuoteReviewTx(q, "0x000000000000000000000000000000000000dEaD", "0xaabb")).toBeNull();
    expect(resolveSplitLegVenue(99901, { ...q.legs[1]!, adapters: [] })).toBe("Unknown venue");
  });
});
