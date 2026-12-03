import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const call = vi.fn();
const publicClient = { call, estimateGas: vi.fn(async () => 21_000n), getGasPrice: vi.fn(async () => 1n) };
const usePublicClient = vi.fn((_o?: { chainId?: number }) => publicClient);
vi.mock("wagmi", () => ({ usePublicClient: (o: { chainId?: number }) => usePublicClient(o) }));

import { useCrossReviewPreview } from "./useCrossReviewPreview";

const step = (s: Record<string, unknown>) => ({ dependsOn: [], walletMode: "evm-signer", expiresAt: 0, readiness: "executable", ...s });
const txStep = step({ id: "transfer", type: "tx", chain: "eip155:8453", to: "0xr", data: "0x1", value: "5" });
const approve = step({ id: "approve-usdc", type: "approve", chain: "eip155:8453", token: "0xt", spender: "0xr", amount: "1" });
const base = {
  open: true, account: "0x1111111111111111111111111111111111111111", fromTicker: "USDC", fromAmount: "100",
  toTicker: "USDC", expected: "99.5", minimum: "99.1", toChainName: "Arbitrum",
};

describe("useCrossReviewPreview", () => {
  beforeEach(() => { call.mockReset().mockResolvedValue({ data: "0x" }); usePublicClient.mockClear(); });

  it("simulates the first executable tx on the source chain", async () => {
    const { result } = renderHook(() => useCrossReviewPreview({ ...base, steps: [txStep] as never }));
    await waitFor(() => expect(result.current?.status).toBe("ok"));
    expect(usePublicClient).toHaveBeenCalledWith({ chainId: 8453 });
    expect(call).toHaveBeenCalledWith({ account: base.account, to: "0xr", data: "0x1", value: 5n });
    expect(result.current?.rows[1]).toEqual({ ticker: "USDC", amount: "99.5", sign: "+", note: "min. 99.1 · on Arbitrum" });
  });

  it("skips transactions the server sends, simulating only the wallet's own", async () => {
    const serverTx = step({ id: "relay", type: "tx", walletMode: "server", chain: "eip155:8453", to: "0xs", data: "0x2", value: "0" });
    const { result } = renderHook(() => useCrossReviewPreview({ ...base, steps: [serverTx, txStep] as never }));
    await waitFor(() => expect(result.current?.status).toBe("ok"));
    expect(call).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledWith(expect.objectContaining({ to: "0xr" }));
  });

  it("waits when an approval comes first", async () => {
    const { result } = renderHook(() => useCrossReviewPreview({ ...base, steps: [approve, txStep] as never }));
    await waitFor(() => expect(result.current?.status).toBe("after-approval"));
    expect(result.current?.approvals).toBe("USDC for the transfer");
    expect(call).not.toHaveBeenCalled();
  });

  it("is unavailable without an executable tx step (deposit or Solana routes)", async () => {
    const deposit = step({ id: "deposit", type: "deposit", chain: "bip122:x", address: "bc1", asset: "x", amount: "1" });
    const { result } = renderHook(() => useCrossReviewPreview({ ...base, steps: [deposit] as never }));
    await waitFor(() => expect(result.current?.status).toBe("unavailable"));
  });

  it("does nothing while closed or for a non-EVM sender", () => {
    const closed = renderHook(() => useCrossReviewPreview({ ...base, open: false, steps: [txStep] as never }));
    const sol = renderHook(() => useCrossReviewPreview({ ...base, account: "So11111111111111111111111111111111111111112", steps: [txStep] as never }));
    expect(closed.result.current).toBeNull();
    expect(sol.result.current).toBeNull();
  });
});
