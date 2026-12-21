import { describe, expect, it } from "vitest";

import {
  EMPTY_SWAP_TOKEN_ADDRESS,
  buildDirectSwapTradeInfo,
  buildSwapRouteHops,
  buildSwapSplitBranches,
  buildSwapTradeInfo,
  formatPreparedSwapOutput,
  formatSwapQuoteOutput,
  getSwapQuoteFreshness,
  getSwapRouteLabel,
  normalizeSdkPreparedRoute,
  pickToken,
  swapPairType,
  toSwapHookToken,
  type SwapHookToken,
} from "./swapV2Adapters";
import { getV2Chain } from "./v2ChainView";
import { getTokensForChain } from "./v2TokenView";

const chain = {
  id: 42161,
  name: "Arbitrum",
  color: "#28A0F0",
  ticker: "ETH",
  kind: "EVM" as const,
  tier: 1 as const,
  supportsAggregator: true,
  supportsPaymaster: false,
};

const ethToken = {
  chainId: 42161,
  ticker: "ETH",
  name: "Ether",
  decimals: 18,
  isNative: true,
};

const usdcToken = {
  chainId: 42161,
  ticker: "USDC",
  name: "USD Coin",
  address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
  decimals: 6,
  badge: "VERIFIED" as const,
};

describe("swapV2Adapters", () => {
  it("preserves token identity metadata through the swap adapter", () => {
    const chain = getV2Chain(42161)!;
    const token = getTokensForChain(42161).find((item) => item.ticker === "USDC")!;
    const result = toSwapHookToken(token, chain);

    expect(result).toMatchObject({
      chainId: 42161,
      ticker: "USDC",
      address: token.address,
      logoUrl: token.logoUrl,
      isNative: false,
    });
  });

  it("converts V2 tokens into the legacy swap hook token shape", () => {
    const native = toSwapHookToken(ethToken, chain);
    const stable = toSwapHookToken(usdcToken, chain);

    expect(native).toMatchObject({
      ticker: "ETH",
      address: EMPTY_SWAP_TOKEN_ADDRESS,
      decimal: 18,
      chainName: "Arbitrum",
      chainColor: "#28A0F0",
    });
    expect(stable).toMatchObject({
      ticker: "USDC",
      address: usdcToken.address,
      decimal: 6,
      badge: "VERIFIED",
    });
  });

  it("formats SDK quote output with six display decimals", () => {
    const quote = {
      amounts: [1_000_000_000_000_000_000n, 2_500_000n],
      path: [EMPTY_SWAP_TOKEN_ADDRESS, usdcToken.address],
      adapters: ["Uniswap V3"],
    };

    expect(formatSwapQuoteOutput(quote, 6)).toBe("2.500000");
  });

  it("caps 18-decimal quote output to six display decimals", () => {
    const quote = {
      amounts: [1_000_000_000_000_000_000n, 1_234_567_890_123_456_789n],
      path: [EMPTY_SWAP_TOKEN_ADDRESS, EMPTY_SWAP_TOKEN_ADDRESS],
      adapters: ["Uniswap V3"],
    };

    expect(formatSwapQuoteOutput(quote, 18)).toBe("1.234568");
  });

  it("uses the aggregate gross output for split output display", () => {
    const dominantLegQuote = {
      amounts: [600n, 1_200n],
      path: [usdcToken.address, EMPTY_SWAP_TOKEN_ADDRESS],
      adapters: ["Uniswap V3"],
    };
    const route = {
      source: "sdk",
      routing: "split",
      tradeInfo: { amountOut: 1_800n },
      splits: [
        { expectedOut: 1_200n },
        { expectedOut: 700n },
      ],
    };

    expect(formatPreparedSwapOutput(route as never, dominantLegQuote, 3)).toBe(
      "1.900000",
    );
  });

  it("derives quote countdown timing from tradeInfo metadata", () => {
    expect(
      getSwapQuoteFreshness({ timestamp: 1_000, validUntil: 61_000 } as never),
    ).toEqual({ issuedAt: 1_000, validMs: 60_000 });
    expect(getSwapQuoteFreshness(null)).toBeNull();
  });

  it("builds tradeInfo with slippage-adjusted minimum output", () => {
    const sell = toSwapHookToken(ethToken, chain);
    const buy = toSwapHookToken(usdcToken, chain);
    const quote = {
      amounts: [1_000_000_000_000_000_000n, 2_500_000n],
      path: [sell.address, buy.address],
      adapters: ["Uniswap V3"],
    };

    const tradeInfo = buildSwapTradeInfo({
      quote,
      selectedTokenA: sell,
      selectedTokenB: buy,
      tokenOptions: [sell, buy],
      slippageBps: 50,
      protocolFeeBps: 28,
    });

    expect(tradeInfo).toMatchObject({
      amountIn: 1_000_000_000_000_000_000n,
      amountOut: 2_487_500n,
      fee: "28",
      affiliateFee: "0",
      totalFeeBps: "28",
      path: [sell.address, buy.address],
      adapters: ["Uniswap V3"],
    });
    expect(tradeInfo?.pathTokens.map((token) => token.ticker)).toEqual(["ETH", "USDC"]);
    expect(typeof tradeInfo?.quoteId).toBe("string");
    expect(typeof tradeInfo?.timestamp).toBe("number");
    expect(typeof tradeInfo?.validUntil).toBe("number");
    expect(tradeInfo?.sdkVersion).toBe("2.4.0");
  });

  it("builds route hops with configured adapter names, never raw addresses", () => {
    const sell = toSwapHookToken(ethToken, chain);
    const buy = toSwapHookToken(usdcToken, chain);
    const tradeInfo = {
      amountIn: 1n,
      amountOut: 1n,
      fee: "28",
      affiliateFee: "0",
      totalFeeBps: "28",
      amounts: [1n, 1n],
      path: [sell.address, buy.address],
      pathTokens: [sell, buy],
      adapters: ["0xa91d8284C199FE4c178d76558A1427790AF7e80F", "0x1111111111111111111111111111111111111111"],
      gasEstimate: "0",
      quoteId: "test-quote",
      timestamp: Date.now(),
      validUntil: Date.now() + 30_000,
      sdkVersion: "2.0.1",
    };

    expect(buildSwapRouteHops(tradeInfo, chain)).toEqual([
      { ticker: "ETH", chainName: "Arbitrum", chainColor: "#28A0F0", via: "UniswapV3" },
      { ticker: "USDC", chainName: "Arbitrum", chainColor: "#28A0F0", via: undefined },
    ]);
  });

  it("builds direct tradeInfo for native wrap or unwrap routes", () => {
    const sell = toSwapHookToken(ethToken, chain);
    const buy = { ...toSwapHookToken(ethToken, chain), ticker: "WETH", address: "0x82af49447d8a07e3bd95bd0d56f35241523fbab1" };

    expect(buildDirectSwapTradeInfo({
      amountIn: "1.25",
      selectedTokenA: sell,
      selectedTokenB: buy,
    })).toMatchObject({
      amountIn: 1_250_000_000_000_000_000n,
      amountOut: 1_250_000_000_000_000_000n,
      fee: "0",
      affiliateFee: "0",
      totalFeeBps: "0",
      path: [sell.address, buy.address],
      adapters: [],
      pathTokens: [sell, buy],
    });
  });

  it("normalizes an SDK split result and builds safe split branches", () => {
    const sell = toSwapHookToken(usdcToken, chain);
    const buy = toSwapHookToken(ethToken, chain);
    const route = normalizeSdkPreparedRoute({
      prepared: {
        routing: "split",
        tradeInfo: {
          amountIn: "1000",
          amountOut: "1900",
          fee: "15",
          affiliateFee: "0",
          totalFeeBps: "15",
          amounts: ["1000", "2000"],
          path: [sell.address, buy.address],
          adapters: [],
          gasEstimate: "10",
          quoteId: "q",
          timestamp: 1,
          validUntil: 31_000,
          sdkVersion: "2.2.0",
        },
        calldata: {
          to: "0x4444444444444444444444444444444444444444",
          data: "0x1234",
          value: "0",
        },
        swapType: "ERC20ToERC20",
        splits: [
          {
            shareBps: 6000,
            amountIn: "600",
            expectedOut: "1200",
            minAmountOut: "1190",
            path: [sell.address, buy.address],
            adapters: ["0xa91d8284C199FE4c178d76558A1427790AF7e80F"],
          },
          {
            shareBps: 4000,
            amountIn: "400",
            expectedOut: "800",
            minAmountOut: "790",
            path: [sell.address, buy.address],
            adapters: ["0x1111111111111111111111111111111111111111"],
          },
        ],
        splitSavingsBps: 14,
        approvalTarget: "0x4444444444444444444444444444444444444444",
      },
      selectedTokenA: sell,
      selectedTokenB: buy,
      tokenOptions: [sell, buy],
    });

    expect(route).toMatchObject({
      source: "sdk",
      routing: "split",
      splitSavingsBps: 14,
    });
    expect(buildSwapSplitBranches(route, chain.id)).toEqual([
      expect.objectContaining({ pct: 60, via: "UniswapV3" }),
      expect.objectContaining({ pct: 40, via: "Unknown venue" }),
    ]);
    expect(getSwapRouteLabel(route)).toBe("Split route");
  });

  it("labels SDK and local single routes distinctly", () => {
    expect(getSwapRouteLabel({ source: "sdk", routing: "single" } as never)).toBe(
      "Best route",
    );
    expect(getSwapRouteLabel({ source: "local", routing: "single" } as never)).toBe(
      "Backup route",
    );
  });
});

describe("pickToken", () => {
  const tok = (ticker: string, address: string, isNative = false) =>
    ({ ticker, name: ticker, address, decimal: 18, decimals: 18, chainName: "Arbitrum", chainId: 42161, isNative }) as SwapHookToken;
  const pepeA = tok("PEPE", "0x25d887ce7a35172c62febfd67a1856f20faebb00");
  const pepeB = tok("PEPE", "0x35e050d3c0ec2d29d269a8ecea763a183bdf9a9d");
  const pepeC = tok("PEPE", "0x77e0b2d9aaaaaaaaaaaaaaaaaaaaaaaaaaaab2d9");
  const eth = tok("ETH", EMPTY_SWAP_TOKEN_ADDRESS, true);
  const weth = tok("WETH", "0x82af49447d8a07e3bd95bd0d56f35241523fbab1");
  const usdc = tok("USDC", "0xaf88d065e77c8cc2239327c5edb3a432268e5831");

  it("picks the exact token clicked, not the first with its ticker", () => {
    expect(pickToken([pepeA, pepeB, pepeC], { ticker: "PEPE", address: pepeC.address })).toBe(pepeC);
  });
  it("picks native tokens by isNative", () => {
    expect(pickToken([weth, eth], { ticker: "ETH", isNative: true })).toBe(eth);
  });
  it("matches addresses case-insensitively", () => {
    expect(pickToken([usdc], { ticker: "USDC", address: usdc.address.toUpperCase().replace("0X", "0x") })).toBe(usdc);
  });
  it("falls back to the ticker only when it is unique and the pick has no address", () => {
    expect(pickToken([usdc, pepeA], { ticker: "USDC" })).toBe(usdc);
    expect(pickToken([pepeA, pepeB], { ticker: "PEPE" })).toBeNull();
  });
});

describe("swapPairType", () => {
  const usdc = toSwapHookToken(usdcToken, chain);
  const eth = toSwapHookToken(ethToken, chain);

  it("classes listed tokens by ticker", () => {
    expect(swapPairType(usdc, eth)).toBe("V/S");
  });
  it("never treats an imported token as a stablecoin because of the ticker it gave itself", () => {
    const fake = toSwapHookToken({ ...usdcToken, address: "0x9a1f000000000000000000000000000000003c7a", imported: true }, chain);
    expect(swapPairType(fake, eth)).toBe("V/V");
    expect(swapPairType(fake, usdc)).toBe("V/S");
  });
});
