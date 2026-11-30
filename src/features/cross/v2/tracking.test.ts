import { createElement } from "react";
import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { CrossV2Client } from "./client";
import CrossV2ExecutionPanel from "./CrossV2ExecutionPanel";
import { decodeFunctionData, parseAbi } from "viem";
import { describe, expect, it, vi } from "vitest";
import { CrossV2ApiError } from "./client";
import { railLink, stagesOf, txLabel, txLinks } from "./CrossV2ExecutionPanel";
import { EMPX_DEPLOYMENTS } from "./deployments";
import { describeV2Error } from "./errors";
import { AmbiguousSubmission } from "./execute";
import { forgetIntent, noteIntentStatus, openIntents, rememberIntent } from "./journeyStore";
import type { CompositionStatus, IntentStatus } from "./types";
import { claimTx, useV2Intent } from "./useV2Intent";
import { RECIPIENT, SENDER } from "./v2Fixtures";

const SETTLER = EMPX_DEPLOYMENTS[8453]!.rails.cctp.settler;
const KEY = `0x${"ab".repeat(32)}`;
const parked = (over: Partial<NonNullable<IntentStatus["claim"]>> = {}, status = "parked"): IntentStatus =>
  ({
    status, anomalies: [], nextSteps: [],
    claim: { chain: "eip155:8453", settler: SETTLER, key: KEY, recipient: RECIPIENT, token: "0x0", amount: "1", ...over },
  }) as unknown as IntentStatus;

describe("describeV2Error", () => {
  it("says a wallet rejection plainly, also inside an ambiguous submission with nothing sent", () => {
    expect(describeV2Error({ name: "UserRejectedRequestError" }).text).toMatch(/rejected/);
    expect(describeV2Error(new AmbiguousSubmission("s1", undefined, { cause: { code: 4001 } })).text).toMatch(/Nothing was sent/);
    expect(describeV2Error(new AmbiguousSubmission("s1", `0x${"1".repeat(64)}`, { code: 4001 })).text).toMatch(/Do not resend/);
  });
  it("maps API codes, keeps the request id, and reads Retry-After", () => {
    const e = new CrossV2ApiError(429, "RATE_LIMITED", "slow down", true, { requestId: "req-1", retryAfterSec: 2.2 });
    expect(describeV2Error(e)).toEqual({ text: "Too many requests. Try again in 3 s.", requestId: "req-1", retryAfterSec: 2.2 });
    expect(describeV2Error(new CrossV2ApiError(409, "REQUOTE_REQUIRED", "x", true)).text).toMatch(/Refresh the quote/);
    const pd = new CrossV2ApiError(403, "POLICY_DENIED", "x", false, { details: { code: "terms_do_not_match_receipt" } });
    expect(describeV2Error(pd).text).toMatch(/new terms/);
    expect(describeV2Error(new CrossV2ApiError(502, "SOMETHING_NEW", "raw", true)).text).toMatch(/had a problem/);
  });
  it("names network failures", () => {
    expect(describeV2Error(new TypeError("Failed to fetch")).text).toMatch(/Network error/);
  });
});

describe("claimTx", () => {
  it("encodes claim(key, recipient) to a published settler for a parked delivery", () => {
    const tx = claimTx(parked(), SENDER)!;
    expect(tx).toMatchObject({ chainId: 8453, to: SETTLER });
    const d = decodeFunctionData({ abi: parseAbi(["function claim(bytes32 key, address to)"]), data: tx.data as `0x${string}` });
    expect(d.args).toEqual([KEY, RECIPIENT]);
  });
  it("offers nothing for an unknown settler, a bad key, another status, or no wallet", () => {
    expect(claimTx(parked({ settler: `0x${"9".repeat(40)}` }), SENDER)).toBeNull();
    expect(claimTx(parked({ key: "0x12" }), SENDER)).toBeNull();
    expect(claimTx(parked({}, "delivered"), SENDER)).toBeNull();
    expect(claimTx(parked(), undefined)).toBeNull();
  });
});

describe("stagesOf / txLinks", () => {
  it("fills V1's three stages from the server status", () => {
    expect(stagesOf("submitted").map((s) => s.state)).toEqual(["active", "todo", "todo"]);
    expect(stagesOf("source_confirmed").map((s) => s.state)).toEqual(["done", "active", "todo"]);
    expect(stagesOf("delivered").map((s) => s.state)).toEqual(["done", "done", "done"]);
    expect(stagesOf("parked")[2]).toMatchObject({ state: "warn" });
    expect(stagesOf("failed", true).map((s) => s.state)).toEqual(["done", "bad", "todo"]);
  });
  it("merges page-sent and server-listed transactions without duplicates", () => {
    const h = `0x${"a".repeat(64)}`;
    const s = { transactions: [{ kind: "source", chain: "eip155:8453", txHash: h.toUpperCase().replace("0X", "0x") }, { kind: "destination", chain: "eip155:10", txHash: `0x${"b".repeat(64)}` }] } as unknown as IntentStatus;
    expect(txLinks([{ chainId: 8453, hash: h }], s).map((t) => [t.kind, t.chainId])).toEqual([["source", 8453], ["destination", 10]]);
  });
});

describe("intent store", () => {
  it("keeps transfers per wallet and forgets one", () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
    const i = (id: string) => ({ intentId: id, createdAt: 1, fromChain: "eip155:8453", toChain: "eip155:10", toAsset: "x", sourceTxs: [] });
    rememberIntent(SENDER, i("a"));
    rememberIntent(SENDER, i("b"));
    expect(openIntents(SENDER.toLowerCase()).map((x) => x.intentId)).toEqual(["b", "a"]);
    forgetIntent(SENDER, "b");
    expect(openIntents(SENDER).map((x) => x.intentId)).toEqual(["a"]);
    vi.unstubAllGlobals();
  });
  it("is the wallet's history: a status is recorded in place without reordering, and up to 30 transfers are kept", () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
    const i = (id: string) => ({ intentId: id, createdAt: 1, fromChain: "eip155:8453", toChain: "eip155:10", toAsset: "x", sourceTxs: [] });
    for (let n = 0; n < 32; n++) rememberIntent(SENDER, i(`t${n}`));
    noteIntentStatus(SENDER, "t20", "delivered");
    const h = openIntents(SENDER);
    expect(h).toHaveLength(30);
    expect(h[0]!.intentId).toBe("t31");
    expect(h.find((x) => x.intentId === "t20")?.lastStatus).toBe("delivered");
    expect(h.findIndex((x) => x.intentId === "t20")).toBe(11);
    vi.unstubAllGlobals();
  });
});

describe("txLabel / railLink", () => {
  const sent = [
    { hash: "0xfee", stepId: "fee-leg" },
    { hash: "0xapp", stepId: "approve" },
    { hash: "0xbridge", stepId: "transfer-remote" },
  ];
  it("says what each source transaction was", () => {
    expect(sent.map((t) => txLabel({ kind: "source", ...t }))).toEqual(["EMPX fee", "Approval", "Bridge transfer"]);
    expect(txLabel({ kind: "source" })).toBe("Source tx");
    expect(txLabel({ kind: "destination" })).toBe("Destination tx");
  });
  it("links the rail's explorer from the transfer transaction, not the fee or approval", () => {
    expect(railLink("hyperlane", sent)?.url).toBe("https://explorer.hyperlane.xyz/?search=0xbridge");
    expect(railLink("layerzero", sent)?.url).toBe("https://layerzeroscan.com/tx/0xbridge");
    expect(railLink("ccip", sent)).toBeNull();
    expect(railLink(undefined, sent)).toBeNull();
  });
});

describe("composition tracking", () => {
  it("shows delivered without gas without mislabeling the primary as failed", () => {
    const primary = parked({}, "delivered");
    render(createElement(CrossV2ExecutionPanel, {
      stepNote: null, intentId: "primary", status: primary, delivered: null, error: null, onDone: vi.fn(),
      composition: { compositionId: "c-1", state: "delivered_without_gas", primary, gas: { error: "Gas quote expired" } },
    }));
    expect(screen.getByText("Delivered, gas top-up failed")).toBeTruthy();
    expect(screen.getByText("Gas quote expired")).toBeTruthy();
    expect(screen.queryByText("Transfer failed")).toBeNull();
  });
  it("never opens an old transfer by itself: it is listed in history, and Track opens it and polls the composition", async () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => mem.get(key) ?? null, setItem: (key: string, value: string) => void mem.set(key, value) });
    const primary = parked({}, "delivered");
    const view: CompositionStatus = { compositionId: "resume-gas", state: "in_progress", primary, gas: { ...primary, status: "submitted" } };
    const client = { compositionStatus: vi.fn(async () => view), status: vi.fn() } as unknown as CrossV2Client;
    const stored = { intentId: "resume-primary", compositionId: "resume-gas", createdAt: 1, fromChain: "eip155:8453", toChain: "eip155:10", toAsset: "x", sourceTxs: [] };
    rememberIntent(SENDER, stored);
    const { result, unmount } = renderHook(() => useV2Intent(client, SENDER, null, String));
    expect(result.current.intentId).toBeNull();
    expect(result.current.history.map((h) => h.intentId)).toEqual(["resume-primary"]);
    expect(client.compositionStatus).not.toHaveBeenCalled();
    act(() => result.current.track(stored));
    await waitFor(() => expect(result.current.composition?.state).toBe("in_progress"));
    expect(client.status).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.history[0]?.lastStatus).toBe("in_progress"));
    act(() => result.current.clear());
    expect(result.current.intentId).toBeNull();
    expect(openIntents(SENDER).some((i) => i.intentId === stored.intentId)).toBe(true);
    unmount();
    vi.unstubAllGlobals();
  });
  it("a finished transfer stays in history with its final status", async () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => mem.get(key) ?? null, setItem: (key: string, value: string) => void mem.set(key, value) });
    const client = { status: vi.fn(async () => parked({}, "delivered")) } as unknown as CrossV2Client;
    const stored = { intentId: "done-1", createdAt: 1, fromChain: "eip155:8453", toChain: "eip155:10", toAsset: "x", sourceTxs: [] };
    const { result, unmount } = renderHook(() => useV2Intent(client, SENDER, null, String));
    act(() => result.current.track(stored));
    await waitFor(() => expect(result.current.status?.status).toBe("delivered"));
    await waitFor(() => expect(openIntents(SENDER).find((i) => i.intentId === "done-1")?.lastStatus).toBe("delivered"));
    unmount();
    vi.unstubAllGlobals();
  });
  it("keeps a submitted intent with its original wallet after an account change", async () => {
    const mem = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => mem.get(key) ?? null, setItem: (key: string, value: string) => void mem.set(key, value) });
    const client = { status: vi.fn(async () => parked({}, "delivered")) } as unknown as CrossV2Client;
    const nextWallet = "0x" + "a3".repeat(20);
    const { result, rerender, unmount } = renderHook(({ sender }: { sender: string }) => useV2Intent(client, sender, null, String), {
      initialProps: { sender: SENDER },
    });
    act(() => result.current.track({
      intentId: "original-account", sender: SENDER, createdAt: 1, fromChain: "eip155:8453", toChain: "eip155:10", toAsset: "x", sourceTxs: [],
    }));
    rerender({ sender: nextWallet });
    await waitFor(() => expect(result.current.status?.status).toBe("delivered"));
    expect(result.current.intentId).toBe("original-account");
    expect(result.current.stored?.sender).toBe(SENDER);
    expect(openIntents(SENDER).find((i) => i.intentId === "original-account")?.lastStatus).toBe("delivered");
    expect(openIntents(nextWallet)).toEqual([]);
    unmount();
    vi.unstubAllGlobals();
  });
});

describe("execution panel close", () => {
  it("an unfinished transfer can be hidden (it stays in the history); without onHide, as while signing, it cannot", () => {
    const onHide = vi.fn();
    const status = parked({}, "delivery_observed");
    const base = { stepNote: null, intentId: "i1", status, delivered: null, error: null, onDone: vi.fn() };
    const { rerender } = render(createElement(CrossV2ExecutionPanel, { ...base, onHide }));
    expect(screen.queryByRole("button", { name: "New transfer" })).toBeNull();
    screen.getByRole("button", { name: "Hide" }).click();
    expect(onHide).toHaveBeenCalledTimes(1);
    rerender(createElement(CrossV2ExecutionPanel, base));
    expect(screen.queryByRole("button", { name: "Hide" })).toBeNull();
  });
});
