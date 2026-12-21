import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ZERO_ADDRESS, type SplitQuote } from "../data/splitApi";

const readContract = vi.fn();
const call = vi.fn();
const waitForTransactionReceipt = vi.fn();
const writeContract = vi.fn();
const sendTransaction = vi.fn();

const mockState = {
  publicClient: { readContract, call, waitForTransactionReceipt },
  walletClient: {
    chain: { id: 99901 },
    account: { address: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
    writeContract,
    sendTransaction,
  } as Record<string, unknown> | undefined,
};

vi.mock("wagmi", () => ({
  usePublicClient: () => mockState.publicClient,
  useWalletClient: () => ({ data: mockState.walletClient }),
}));

const fetchSplitQuoteMock = vi.fn();
vi.mock("../data/splitApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../data/splitApi")>();
  return {
    ...actual,
    fetchSplitQuote: (...args: unknown[]) => fetchSplitQuoteMock(...args),
  };
});

import { useSplitApiSwap } from "./useSplitApiSwap";

const ACCOUNT = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const EXECUTOR = "0x1D35E1c52187eca43Af49fc60026264A81b75967";
const USDC = "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65";
const WHYPE = "0xbA876237B0F021A6c6D852d6c26E107997cC5E81";

function makeQuote(over: Partial<SplitQuote> = {}): SplitQuote {
  return {
    chainId: 99901,
    status: "ok",
    mode: "split",
    fromNative: false,
    toNative: false,
    tokenIn: USDC,
    tokenOut: WHYPE,
    amountIn: "1000000",
    amountOut: "2000000000000000000",
    minAmountOut: "1990000000000000000",
    singleAmountOut: "1950000000000000000",
    improvementBps: 256,
    priceImpactBps: 20,
    feeBps: 15,
    deadline: Math.floor(Date.now() / 1000) + 180,
    estimatedSwapGas: "250000",
    splitExecutor: EXECUTOR,
    legs: [
      {
        shareBps: 10000,
        path: [USDC, WHYPE],
        adapters: ["0xAD1026c73A7D7d3A47f7f4927345B329985D7ffd"],
        v4Pool: null,
        amountIn: "1000000",
        afterFee: "998500",
        amountOut: "2000000000000000000",
      },
    ],
    executorCalldata: "0xabcdef01",
    executorValue: "0",
    verification: { ok: true, executorFindings: [] },
    ...over,
  };
}

describe("useSplitApiSwap", () => {
  beforeEach(() => {
    fetchSplitQuoteMock.mockReset().mockResolvedValue(makeQuote());
    readContract.mockReset().mockResolvedValue(0n);
    call.mockReset().mockResolvedValue({ data: "0x" });
    waitForTransactionReceipt.mockReset().mockResolvedValue({ status: "success" });
    writeContract.mockReset().mockResolvedValue("0xapprovehash");
    sendTransaction.mockReset().mockResolvedValue("0xswaphash");
    mockState.walletClient = {
      chain: { id: 99901 },
      account: { address: ACCOUNT },
      writeContract,
      sendTransaction,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays inactive for Arc native pairs and identical tokens", () => {
    const arcNative = renderHook(() =>
      useSplitApiSwap({
        enabled: true,
        chainId: 5042,
        tokenIn: ZERO_ADDRESS,
        tokenOut: "0x3600000000000000000000000000000000000000",
        amountIn: 1_000_000n,
        slippageBps: 50,
        account: ACCOUNT,
      }),
    );
    expect(arcNative.result.current.active).toBe(false);

    const sameToken = renderHook(() =>
      useSplitApiSwap({
        enabled: true,
        chainId: 99901,
        tokenIn: USDC,
        tokenOut: USDC.toLowerCase(),
        amountIn: 1_000_000n,
        slippageBps: 50,
        account: ACCOUNT,
      }),
    );
    expect(sameToken.result.current.active).toBe(false);
    expect(fetchSplitQuoteMock).not.toHaveBeenCalled();
  });

  it("quotes ERC-20 swaps, approves splitExecutor, simulates, and submits", async () => {
    const { result } = renderHook(() =>
      useSplitApiSwap({
        enabled: true,
        chainId: 99901,
        tokenIn: USDC,
        tokenOut: WHYPE,
        amountIn: 1_000_000n,
        slippageBps: 50,
        account: ACCOUNT,
      }),
    );

    await waitFor(() => expect(result.current.quote?.amountOut).toBe("2000000000000000000"));
    await waitFor(() => expect(result.current.needsApproval).toBe(true));

    let hash: string | null = null;
    await act(async () => {
      hash = await result.current.execute();
    });

    expect(hash).toBe("0xswaphash");
    expect(result.current.status).toBe("SWAPPED");
    expect(writeContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: USDC,
        functionName: "approve",
        args: [EXECUTOR, 1_000_000n],
      }),
    );
    expect(call).toHaveBeenCalledWith({
      account: ACCOUNT,
      to: EXECUTOR,
      data: "0xabcdef01",
      value: 0n,
    });
    expect(sendTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        account: ACCOUNT,
        to: EXECUTOR,
        data: "0xabcdef01",
        value: 0n,
      }),
    );
  });

  it("skips approval and sends msg.value for native-in swaps", async () => {
    const nativeQuote = makeQuote({
      fromNative: true,
      tokenIn: ZERO_ADDRESS,
      amountIn: "1000000000000000000",
      executorValue: "1000000000000000000",
    });
    fetchSplitQuoteMock.mockResolvedValue(nativeQuote);

    const { result } = renderHook(() =>
      useSplitApiSwap({
        enabled: true,
        chainId: 99901,
        tokenIn: ZERO_ADDRESS,
        tokenOut: USDC,
        amountIn: 10n ** 18n,
        slippageBps: 50,
        account: ACCOUNT,
      }),
    );

    await waitFor(() => expect(result.current.quote?.fromNative).toBe(true));
    expect(result.current.needsApproval).toBe(false);

    await act(async () => {
      await result.current.execute();
    });

    expect(writeContract).not.toHaveBeenCalled();
    expect(sendTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        to: EXECUTOR,
        value: 10n ** 18n,
      }),
    );
  });

  it("exposes quoteError on failure and resets execution status when inputs change", async () => {
    call.mockRejectedValueOnce(new Error("insufficient balance"));
    readContract.mockResolvedValue(10_000_000n);

    const { result, rerender } = renderHook(
      ({ amountIn }: { amountIn: bigint }) =>
        useSplitApiSwap({
          enabled: true,
          chainId: 99901,
          tokenIn: USDC,
          tokenOut: WHYPE,
          amountIn,
          slippageBps: 50,
          account: ACCOUNT,
        }),
      { initialProps: { amountIn: 1_000_000n } },
    );

    await waitFor(() => expect(result.current.quote).toBeTruthy());
    await act(async () => {
      expect(await result.current.execute()).toBeNull();
    });
    expect(result.current.status).toBe("ERROR");
    expect(result.current.executionError).toMatch(/insufficient balance/);

    // Changing trade input resets stale ERROR state back to IDLE
    fetchSplitQuoteMock.mockRejectedValueOnce(new Error("Split API timed out"));
    rerender({ amountIn: 2_000_000n });
    expect(result.current.status).toBe("IDLE");
    expect(result.current.executionError).toBeNull();

    await waitFor(() => expect(result.current.quoteError).toBe("Split API timed out"));
    expect(result.current.quote).toBeNull();
  });

  it("blocks execution on wallet chain mismatch", async () => {
    mockState.walletClient = {
      chain: { id: 4663 },
      account: { address: ACCOUNT },
      writeContract,
      sendTransaction,
    };

    const { result } = renderHook(() =>
      useSplitApiSwap({
        enabled: true,
        chainId: 99901,
        tokenIn: USDC,
        tokenOut: WHYPE,
        amountIn: 1_000_000n,
        slippageBps: 50,
        account: ACCOUNT,
      }),
    );

    await waitFor(() => expect(result.current.quote).toBeTruthy());
    await act(async () => {
      expect(await result.current.execute()).toBeNull();
    });
    expect(result.current.status).toBe("ERROR");
    expect(result.current.executionError).toMatch(/Switch your wallet to chain 99901/);
    expect(sendTransaction).not.toHaveBeenCalled();
  });
});
