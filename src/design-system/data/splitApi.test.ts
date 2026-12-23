import { afterEach, describe, expect, it, vi } from "vitest";
import {
  assertExecutableQuote,
  buildSplitQuoteBody,
  canQuoteSplitApi,
  fetchSplitQuote,
  isSplitApiChain,
  resolveEnvImpactTriggerBps,
  SplitApiError,
  ZERO_ADDRESS,
  type SplitQuote,
} from "./splitApi";

const USDC_ELYSIUM = "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65";
const WHYPE = "0xbA876237B0F021A6c6D852d6c26E107997cC5E81";
const USDC_ARC = "0x3600000000000000000000000000000000000000";
const WETH_ARC = "0x128cC466B61f542da60c70e3aA11c10e19B84EDB";
const USDG_ROBINHOOD = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168";
const EXECUTOR = "0x1D35E1c52187eca43Af49fc60026264A81b75967";
const RECIPIENT = "0x1111111111111111111111111111111111111111";

const base = {
  chainId: 99901,
  amountIn: 10n ** 18n,
  slippageBps: 50,
  recipient: RECIPIENT,
};

const makeQuote = (over: Partial<SplitQuote> = {}): SplitQuote => ({
  chainId: 99901,
  status: "ok",
  mode: "split",
  fromNative: false,
  toNative: false,
  tokenIn: USDC_ELYSIUM,
  tokenOut: WHYPE,
  amountIn: (10n ** 18n).toString(),
  amountOut: "2000000000000000000",
  minAmountOut: "1990000000000000000",
  singleAmountOut: "1950000000000000000",
  improvementBps: 256,
  priceImpactBps: 42,
  feeBps: 9,
  deadline: Math.floor(Date.now() / 1000) + 180,
  estimatedSwapGas: "250000",
  splitExecutor: EXECUTOR,
  legs: [
    {
      shareBps: 10000,
      path: [USDC_ELYSIUM, WHYPE],
      adapters: ["0xFCc2Dd827E5E398a3288f31f7fF2e4124199001a"],
      v4Pool: null,
      amountIn: (10n ** 18n).toString(),
      afterFee: (10n ** 18n).toString(),
      amountOut: "2000000000000000000",
    },
  ],
  executorCalldata: "0x12345678",
  executorValue: "0",
  verification: { ok: true, executorFindings: [] },
  ...over,
});

describe("splitApi", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("enables Optimism (10), Arbitrum (42161), Base (8453), Elysium (99901), Arc (5042), and Robinhood (4663)", () => {
    expect(isSplitApiChain(10)).toBe(true);
    expect(isSplitApiChain(42161)).toBe(true);
    expect(isSplitApiChain(8453)).toBe(true);
    expect(isSplitApiChain(99901)).toBe(true);
    expect(isSplitApiChain(5042)).toBe(true);
    expect(isSplitApiChain(4663)).toBe(true);
    expect(isSplitApiChain(1)).toBe(false);
    expect(isSplitApiChain(137)).toBe(false);
  });

  it("disables native pairs on Arc (5042) while allowing ERC-20 pairs", () => {
    expect(canQuoteSplitApi(5042, USDC_ARC, WETH_ARC)).toBe(true);
    expect(canQuoteSplitApi(5042, ZERO_ADDRESS, USDC_ARC)).toBe(false);
    expect(canQuoteSplitApi(5042, USDC_ARC, ZERO_ADDRESS)).toBe(false);
    expect(() =>
      buildSplitQuoteBody({ ...base, chainId: 5042, tokenIn: ZERO_ADDRESS, tokenOut: USDC_ARC }),
    ).toThrow(SplitApiError);
    expect(() =>
      buildSplitQuoteBody({ ...base, chainId: 5042, tokenIn: USDC_ARC, tokenOut: ZERO_ADDRESS }),
    ).toThrow(/disabled on Arc/);
  });

  it("allows native pairs on Elysium and Robinhood and omits impactTriggerBps by default", () => {
    expect(buildSplitQuoteBody({ ...base, tokenIn: ZERO_ADDRESS, tokenOut: USDC_ELYSIUM })).toEqual({
      chainId: 99901,
      tokenIn: null,
      tokenOut: USDC_ELYSIUM,
      fromNative: true,
      toNative: false,
      amountIn: "1000000000000000000",
      slippageBps: 50,
      recipient: RECIPIENT,
    });
    expect(
      buildSplitQuoteBody({
        ...base,
        chainId: 4663,
        tokenIn: USDG_ROBINHOOD,
        tokenOut: ZERO_ADDRESS,
        feeBps: 15,
        integratorId: "0x" + "ab".repeat(32),
        impactTriggerBps: 0,
      }),
    ).toMatchObject({
      chainId: 4663,
      tokenIn: USDG_ROBINHOOD,
      tokenOut: null,
      fromNative: false,
      toNative: true,
      feeBps: 15,
      integratorId: "0x" + "ab".repeat(32),
      impactTriggerBps: 0,
    });
  });

  it("rejects identical tokens, zero amount, and unsupported chains", () => {
    expect(canQuoteSplitApi(99901, USDC_ELYSIUM, USDC_ELYSIUM.toLowerCase())).toBe(false);
    expect(() =>
      buildSplitQuoteBody({ ...base, tokenIn: USDC_ELYSIUM, tokenOut: USDC_ELYSIUM }),
    ).toThrow(/must be different/);
    expect(() =>
      buildSplitQuoteBody({ ...base, amountIn: 0n, tokenIn: USDC_ELYSIUM, tokenOut: WHYPE }),
    ).toThrow(/greater than zero/);
    expect(() =>
      buildSplitQuoteBody({ ...base, chainId: 1, tokenIn: USDC_ELYSIUM, tokenOut: WHYPE }),
    ).toThrow(/not enabled/);
    expect(() =>
      buildSplitQuoteBody({ ...base, feeBps: -1, tokenIn: USDC_ELYSIUM, tokenOut: WHYPE }),
    ).toThrow(/feeBps/);
  });

  it("parses optional VITE_SPLIT_API_IMPACT_TRIGGER_BPS cleanly", () => {
    expect(resolveEnvImpactTriggerBps({})).toBeUndefined();
    expect(resolveEnvImpactTriggerBps({ VITE_SPLIT_API_IMPACT_TRIGGER_BPS: "" })).toBeUndefined();
    expect(resolveEnvImpactTriggerBps({ VITE_SPLIT_API_IMPACT_TRIGGER_BPS: "0" })).toBe(0);
    expect(resolveEnvImpactTriggerBps({ VITE_SPLIT_API_IMPACT_TRIGGER_BPS: "25" })).toBe(25);
    expect(resolveEnvImpactTriggerBps({ VITE_SPLIT_API_IMPACT_TRIGGER_BPS: "-1" })).toBeUndefined();
    expect(resolveEnvImpactTriggerBps({ VITE_SPLIT_API_IMPACT_TRIGGER_BPS: "abc" })).toBeUndefined();
  });

  it("rejects quotes that fail executability or request-matching checks", () => {
    expect(() => assertExecutableQuote(makeQuote({ splitExecutor: null }))).toThrow(/not deployed/);
    expect(() => assertExecutableQuote(makeQuote({ splitExecutor: ZERO_ADDRESS }))).toThrow(/not deployed/);
    expect(() =>
      assertExecutableQuote(makeQuote({ verification: { ok: false, executorFindings: [] } })),
    ).toThrow(/self-check/);
    expect(() => assertExecutableQuote(makeQuote({ status: "no-route" }))).toThrow(/no-route/);
    expect(() => assertExecutableQuote(makeQuote({ executorCalldata: "0x" }))).toThrow(/calldata/);
    expect(() => assertExecutableQuote(makeQuote({ legs: [] }))).toThrow(/no route legs/);
    expect(() => assertExecutableQuote(makeQuote({ amountOut: "0" }))).toThrow(/zero output/);
    expect(() => assertExecutableQuote(makeQuote({ fromNative: false, executorValue: "1" }))).toThrow(/zero msg.value/);
    expect(() => assertExecutableQuote(makeQuote({ fromNative: true, executorValue: "0" }))).toThrow(/does not match amountIn/);
    expect(() => assertExecutableQuote(makeQuote({ feeBps: 29 }))).toThrow(/exceeds max \(28\)/);
    expect(assertExecutableQuote(makeQuote({ feeBps: 28 }))).toBeTruthy();

    const expected = buildSplitQuoteBody({ ...base, tokenIn: USDC_ELYSIUM, tokenOut: WHYPE });
    expect(() => assertExecutableQuote(makeQuote({ chainId: 4663 }), expected)).toThrow(/chain mismatch/);
    expect(() => assertExecutableQuote(makeQuote({ amountIn: "123" }), expected)).toThrow(/input amount mismatch/);
    expect(() => assertExecutableQuote(makeQuote({ tokenOut: USDC_ARC }), expected)).toThrow(/output token mismatch/);
    const expectedOverride = buildSplitQuoteBody({ ...base, feeBps: 15, tokenIn: USDC_ELYSIUM, tokenOut: WHYPE });
    expect(() => assertExecutableQuote(makeQuote({ feeBps: 9 }), expectedOverride)).toThrow(/feeBps mismatch/);
    expect(assertExecutableQuote(makeQuote({ feeBps: 15 }), expectedOverride)).toBeTruthy();
    expect(assertExecutableQuote(makeQuote(), expected)).toBeTruthy();
  });

  it("surfaces HTTP error message and Retry-After on non-2xx responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: "rate limited" }), {
            status: 429,
            headers: { "retry-after": "12" },
          }),
      ),
    );
    await expect(
      fetchSplitQuote({ ...base, tokenIn: USDC_ELYSIUM, tokenOut: WHYPE }),
    ).rejects.toMatchObject({
      name: "SplitApiError",
      code: "HTTP_ERROR",
      status: 429,
      retryAfterSec: 12,
      message: "rate limited",
    });
  });

  it("throws SplitApiError(TIMEOUT) when timeout fires and preserves AbortError on external cancel", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              const err = new Error("Aborted");
              err.name = "AbortError";
              reject(err);
            });
          }),
      ),
    );

    await expect(
      fetchSplitQuote({ ...base, tokenIn: USDC_ELYSIUM, tokenOut: WHYPE }, { timeoutMs: 10 }),
    ).rejects.toMatchObject({ code: "TIMEOUT", message: "Split API timed out" });

    const external = new AbortController();
    const pending = fetchSplitQuote(
      { ...base, tokenIn: USDC_ELYSIUM, tokenOut: WHYPE },
      { signal: external.signal, timeoutMs: 5_000 },
    );
    external.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
