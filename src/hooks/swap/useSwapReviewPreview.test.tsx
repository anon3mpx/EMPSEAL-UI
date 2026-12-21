import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const call = vi.fn();
const estimateGas = vi.fn(async () => 100_000n);
const getGasPrice = vi.fn(async () => 1_000_000_000n);
const publicClient = { call, estimateGas, getGasPrice };
vi.mock("wagmi", () => ({ usePublicClient: () => publicClient }));
const splitSwap = vi.fn();
const routerHook = { router: { splitSwap } };
vi.mock("./useEmpxRouter", () => ({ useEmpxRouter: () => routerHook }));

import { useSwapReviewPreview } from "./useSwapReviewPreview";

const route = { source: "sdk", routing: "single", executionRequest: { amountIn: "1", tokenIn: "a", tokenOut: "b", recipient: "0xabc", options: {} } };
const base = {
  open: true, chainId: 1, account: "0xabc", preparedRoute: route, needsApproval: false,
  fromTicker: "ETH", fromAmount: "1", toTicker: "USDC", expected: "1,523.82", minimum: "1,516.20", nativeUsd: 3000,
};

describe("useSwapReviewPreview", () => {
  beforeEach(() => {
    call.mockReset().mockResolvedValue({ data: "0x" });
    splitSwap.mockReset().mockResolvedValue({ routing: "single", calldata: { to: "0xr", data: "0x1", value: "0" } });
  });

  it("simulates the prepared calldata and prices the network fee", async () => {
    const { result } = renderHook(() => useSwapReviewPreview(base));
    await waitFor(() => expect(result.current?.status).toBe("ok"));
    expect(call).toHaveBeenCalledWith({ account: "0xabc", to: "0xr", data: "0x1", value: 0n });
    expect(result.current?.networkFeeUsd).toBeCloseTo(0.3);
    expect(result.current?.rows[1]).toEqual({ ticker: "USDC", amount: "1,523.82", sign: "+", note: "min. 1,516.20" });
  });

  it("does nothing while review is closed or the wallet is not connected", () => {
    const closed = renderHook(() => useSwapReviewPreview({ ...base, open: false }));
    const noWallet = renderHook(() => useSwapReviewPreview({ ...base, account: undefined }));
    expect(closed.result.current).toBeNull();
    expect(noWallet.result.current).toBeNull();
    expect(splitSwap).not.toHaveBeenCalled();
  });

  it("is unavailable for a local fallback route or when preparing fails", async () => {
    const local = renderHook(() => useSwapReviewPreview({ ...base, preparedRoute: { source: "local" } }));
    await waitFor(() => expect(local.result.current?.status).toBe("unavailable"));
    splitSwap.mockRejectedValue(new Error("rpc down"));
    const failed = renderHook(() => useSwapReviewPreview({ ...base, preparedRoute: { ...route } }));
    await waitFor(() => expect(failed.result.current?.status).toBe("unavailable"));
  });

  it("waits for the approval before simulating", async () => {
    const { result } = renderHook(() => useSwapReviewPreview({ ...base, needsApproval: true }));
    await waitFor(() => expect(result.current?.status).toBe("after-approval"));
    expect(result.current?.approvals).toBe("ETH for EMPX router");
    expect(call).not.toHaveBeenCalled();
  });

  it("simulates directTx directly (Split API path) with custom approval spender label", async () => {
    const directTx = { to: "0xexec", data: "0xdead", value: "100" };
    const { result } = renderHook(() =>
      useSwapReviewPreview({
        ...base,
        preparedRoute: null,
        directTx,
        approvalSpenderLabel: "EMPX split executor",
      }),
    );
    await waitFor(() => expect(result.current?.status).toBe("ok"));
    expect(splitSwap).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledWith({ account: "0xabc", to: "0xexec", data: "0xdead", value: 100n });

    const needingApproval = renderHook(() =>
      useSwapReviewPreview({
        ...base,
        preparedRoute: null,
        directTx,
        needsApproval: true,
        approvalSpenderLabel: "EMPX split executor",
      }),
    );
    await waitFor(() => expect(needingApproval.result.current?.status).toBe("after-approval"));
    expect(needingApproval.result.current?.approvals).toBe("ETH for EMPX split executor");
  });
});
