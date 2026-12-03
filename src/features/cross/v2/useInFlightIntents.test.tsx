import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CrossV2Client } from "./client";
import { openIntents, rememberIntent } from "./journeyStore";
import { useInFlightIntents } from "./useInFlightIntents";

const WALLET = "0x1111111111111111111111111111111111111111";
const base = { createdAt: 1, fromChain: "eip155:8453", toChain: "eip155:42161", toAsset: "x", sourceTxs: [] };

describe("useInFlightIntents", () => {
  let mem: Map<string, string>;
  beforeEach(() => {
    mem = new Map();
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("counts unfinished transfers, notes their status, and drops one once it is delivered", async () => {
    rememberIntent(WALLET, { ...base, intentId: "old", lastStatus: "delivered" });
    rememberIntent(WALLET, { ...base, intentId: "a", createdAt: 5, lastStatus: "submitted" });
    const status = vi.fn(async (id: string) => ({ intentId: id, status: "delivered" }));
    const notify = vi.fn();
    vi.stubGlobal("Notification", Object.assign(notify, { permission: "granted" }));
    const client = { status } as unknown as CrossV2Client;
    const { result } = renderHook(() => useInFlightIntents(client, WALLET));
    expect(result.current).toEqual({ count: 1, latestId: "a" });
    await waitFor(() => expect(result.current.count).toBe(0));
    expect(status).toHaveBeenCalledWith("a", expect.anything());
    expect(status).not.toHaveBeenCalledWith("old", expect.anything());
    expect(openIntents(WALLET).find((i) => i.intentId === "a")?.lastStatus).toBe("delivered");
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("reports nothing without a wallet", () => {
    const client = { status: vi.fn() } as unknown as CrossV2Client;
    const { result } = renderHook(() => useInFlightIntents(client, undefined));
    expect(result.current).toEqual({ count: 0, latestId: null });
  });

  it("keeps counting when a status call fails", async () => {
    rememberIntent(WALLET, { ...base, intentId: "a", lastStatus: "submitted" });
    const status = vi.fn(async () => { throw new Error("offline"); });
    const client = { status } as unknown as CrossV2Client;
    const { result } = renderHook(() => useInFlightIntents(client, WALLET));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(result.current.count).toBe(1);
  });
});
