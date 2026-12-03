import { describe, expect, it, vi } from "vitest";
import { previewTx } from "./txPreview";

const base = { account: "0xabc", tx: { to: "0xr", data: "0x1", value: "0" }, needsApproval: false, debit: { ticker: "ETH", amount: "1" }, credit: { ticker: "USDC", expected: "1,523.82", minimum: "1,516.20" } };

describe("previewTx", () => {
  it("reports ok with debit and credit rows when the call succeeds", async () => {
    const p = await previewTx({ ...base, call: async () => "0x" });
    expect(p.status).toBe("ok");
    expect(p.rows).toEqual([
      { ticker: "ETH", amount: "1", sign: "-" },
      { ticker: "USDC", amount: "1,523.82", sign: "+", note: "min. 1,516.20" },
    ]);
    expect(p.approvals).toBe("Nothing new");
  });
  it("reports the revert reason", async () => {
    const p = await previewTx({ ...base, call: async () => { throw Object.assign(new Error("x"), { shortMessage: "execution reverted: INSUFFICIENT_OUTPUT_AMOUNT" }); } });
    expect(p).toMatchObject({ status: "reverts", reason: "INSUFFICIENT_OUTPUT_AMOUNT" });
  });
  it("says unknown reason when the revert has none", async () => {
    const p = await previewTx({ ...base, call: async () => { throw new Error("execution reverted"); } });
    expect(p).toMatchObject({ status: "reverts", reason: "Unknown reason" });
  });
  it("reads viem's revert wording", async () => {
    const viem = (shortMessage: string) => async () => { throw Object.assign(new Error("x"), { shortMessage }); };
    expect(await previewTx({ ...base, call: viem("Execution reverted with reason: INSUFFICIENT_OUTPUT_AMOUNT.") })).toMatchObject({ status: "reverts", reason: "INSUFFICIENT_OUTPUT_AMOUNT" });
    expect(await previewTx({ ...base, call: viem("Execution reverted for an unknown reason.") })).toMatchObject({ status: "reverts", reason: "Unknown reason" });
  });
  it("treats an RPC failure as unavailable, never as a revert that blocks confirm", async () => {
    const p = await previewTx({ ...base, call: async () => { throw Object.assign(new Error("HTTP request failed. Status: 503"), { shortMessage: "HTTP request failed." }); } });
    expect(p.status).toBe("unavailable");
    expect(p.reason).toBeUndefined();
  });
  it("does not simulate before an approval exists", async () => {
    const call = vi.fn();
    const p = await previewTx({ ...base, needsApproval: true, approvalLabel: "USDC for EMPX router", call });
    expect(call).not.toHaveBeenCalled();
    expect(p).toMatchObject({ status: "after-approval", approvals: "USDC for EMPX router" });
  });
  it("is unavailable without calldata", async () => {
    expect((await previewTx({ ...base, tx: null, call: vi.fn() })).status).toBe("unavailable");
  });
  it("adds the network fee when it can be estimated, and ignores a failed estimate", async () => {
    expect((await previewTx({ ...base, call: async () => "0x", estimateFeeUsd: async () => 0.42 })).networkFeeUsd).toBe(0.42);
    expect((await previewTx({ ...base, call: async () => "0x", estimateFeeUsd: async () => { throw new Error("rpc"); } })).networkFeeUsd).toBeUndefined();
  });
  it("passes the value as a bigint", async () => {
    const call = vi.fn(async () => "0x");
    await previewTx({ ...base, tx: { to: "0xr", data: "0x1", value: "1000" }, call });
    expect(call).toHaveBeenCalledWith({ account: "0xabc", to: "0xr", data: "0x1", value: 1000n });
  });
});
