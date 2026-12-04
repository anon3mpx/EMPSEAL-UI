import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CrossV2Client } from "./client";
import { requoteDelayMs, useV2Quote, type V2QuoteInput } from "./useV2Quote";
import { FROM_ASSET, makeOffer, RECIPIENT, SENDER, TO_ASSET } from "./v2Fixtures";
import type { WireQuoteResponse } from "./types";

const input = { fromAsset: FROM_ASSET, fromDecimals: 6, toAsset: TO_ASSET, amount: "1", sender: SENDER, recipient: RECIPIENT };
const a = makeOffer({ plan: { id: "a" } });
const b = makeOffer({ plan: { id: "b" } });

/** A client whose journey quote streams `partial` at once and answers only when `finish` is called. */
function streamingClient(partial: WireQuoteResponse) {
  let finish!: (r: unknown) => void;
  let fail!: (e: unknown) => void;
  const journeyQuote = vi.fn((_i: unknown, _s: AbortSignal | undefined, onPartial?: (q: WireQuoteResponse) => void) => {
    setTimeout(() => onPartial?.(partial), 0);
    return new Promise((ok, no) => ((finish = ok), (fail = no)));
  });
  return { client: { journeyQuote } as unknown as CrossV2Client, finish: (r: unknown) => finish(r), fail: (e: unknown) => fail(e), journeyQuote };
}

describe("useV2Quote streaming", () => {
  it("shows the first routes as soon as they stream in, says more may come, and takes the final result when it lands", async () => {
    const s = streamingClient({ plans: [a] });
    const { result } = renderHook(() => useV2Quote(s.client, input, String));
    await waitFor(() => expect(result.current.offers.map((o) => o.offer.execution.plan.id)).toEqual(["a"]), { timeout: 3_000 });
    expect([result.current.state, result.current.streaming, result.current.forNewInput]).toEqual(["ready", true, false]);
    await act(async () => s.finish({ kind: "direct", quote: { plans: [b, a] } }));
    await waitFor(() => expect(result.current.streaming).toBe(false));
    expect(result.current.offers.map((o) => o.offer.execution.plan.id)).toEqual(["b", "a"]);
  });
  it("a stream that breaks after routes were shown keeps those routes instead of blanking the page", async () => {
    const s = streamingClient({ plans: [a] });
    const { result } = renderHook(() => useV2Quote(s.client, input, String));
    await waitFor(() => expect(result.current.offers).toHaveLength(1), { timeout: 3_000 });
    await act(async () => s.fail(new Error("connection lost")));
    await waitFor(() => expect(result.current.streaming).toBe(false));
    expect([result.current.state, result.current.offers.length, result.current.error]).toEqual(["ready", 1, null]);
  });
});

describe("useV2Quote refresh", () => {
  it("starts the expiry re-quote early enough for the last quote's latency to land before expiry", () => {
    // A 16 s quote must start at least 16 s (plus the lead) before its 60 s window ends, not 3 s before.
    expect(requoteDelayMs({ issuedAt: 0, validMs: 60_000, latencyMs: 16_000, now: 0 })).toBeLessThanOrEqual(60_000 - 16_000 - 3_000);
    expect(requoteDelayMs({ issuedAt: 0, validMs: 60_000, latencyMs: 0, now: 0 })).toBe(57_000);
    expect(requoteDelayMs({ issuedAt: 0, validMs: 10_000, latencyMs: 30_000, now: 0 })).toBe(15_000);
  });

  it("computes validMs from eligible plans first so a short-expiry withheld offer does not shorten refresh cadence", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const eligible = makeOffer({ plan: { id: "eligible", expiresAt: nowSec + 120 }, journey: { expiresAt: nowSec + 120 } });
    const shortWithheld = makeOffer({ plan: { id: "held", expiresAt: nowSec + 10 }, journey: { expiresAt: nowSec + 10 } });
    const client = {
      journeyQuote: vi.fn(async () => ({ kind: "direct", quote: { plans: [eligible], withheld: [shortWithheld] } })),
    } as unknown as CrossV2Client;
    const { result } = renderHook(() => useV2Quote(client, input, String));
    await waitFor(() => expect(result.current.state).toBe("ready"), { timeout: 3_000 });
    expect(result.current.validMs).toBeGreaterThanOrEqual(55_000);

    // When no eligible plans exist, falls back to withheld expiry.
    const fallbackClient = {
      journeyQuote: vi.fn(async () => ({ kind: "direct", quote: { plans: [], withheld: [shortWithheld] } })),
    } as unknown as CrossV2Client;
    const { result: fallback } = renderHook(() => useV2Quote(fallbackClient, input, String));
    await waitFor(() => expect(fallback.current.state).toBe("empty"), { timeout: 3_000 });
    expect(fallback.current.validMs).toBeLessThanOrEqual(11_000);
  });

  it("a refresh while a quote is in flight neither aborts nor restarts it", async () => {
    let calls = 0;
    const signals: AbortSignal[] = [];
    const finishers: ((r: unknown) => void)[] = [];
    const journeyQuote = vi.fn((_i: unknown, signal: AbortSignal) => {
      calls += 1; signals.push(signal);
      return new Promise((ok) => finishers.push(ok));
    });
    const client = { journeyQuote } as unknown as CrossV2Client;
    const { result } = renderHook(() => useV2Quote(client, input, String));
    await waitFor(() => expect(calls).toBe(1), { timeout: 3_000 });
    await act(async () => finishers[0]!({ kind: "direct", quote: { plans: [a] } }));
    await waitFor(() => expect(result.current.state).toBe("ready"));
    act(() => result.current.refresh());
    await waitFor(() => expect(calls).toBe(2), { timeout: 3_000 });
    expect(result.current.refreshing).toBe(true);
    act(() => result.current.refresh());
    await new Promise((r) => setTimeout(r, 700));
    expect(calls).toBe(2);
    expect(signals[1]!.aborted).toBe(false);
    await act(async () => finishers[1]!({ kind: "direct", quote: { plans: [b] } }));
    await waitFor(() => expect(result.current.refreshing).toBe(false));
  });
});

describe("useV2Quote before a wallet connects", () => {
  const STAND_IN = "0x2885aeA8677d8B28C8C75bC8b9A36Ff5e313719b";
  const REAL = "0x3333333333333333333333333333333333333333";
  const noWallet = { fromAsset: FROM_ASSET, fromDecimals: 6, toAsset: TO_ASSET, amount: "1", allowPlaceholder: true };
  const answering = () => ({ journeyQuote: vi.fn(async (_input: { sender: string; recipient: string }) => ({ kind: "direct", quote: { plans: [a] } })) });

  it("quotes with stand-in addresses when allowed and no wallet, and marks the result indicative", async () => {
    const c = answering();
    const { result } = renderHook(() => useV2Quote(c as unknown as CrossV2Client, noWallet, String));
    await waitFor(() => expect(result.current.state).toBe("ready"), { timeout: 3_000 });
    expect(c.journeyQuote.mock.calls[0]![0]).toMatchObject({ sender: STAND_IN, recipient: STAND_IN });
    expect(result.current.indicative).toBe(true);
    expect(result.current.offers.length).toBeGreaterThan(0);
  });

  it("requotes with the real sender once a wallet connects", async () => {
    const c = answering();
    const { result, rerender } = renderHook((props: V2QuoteInput) => useV2Quote(c as unknown as CrossV2Client, props, String), { initialProps: noWallet as V2QuoteInput });
    await waitFor(() => expect(result.current.indicative).toBe(true), { timeout: 3_000 });
    rerender({ ...noWallet, sender: REAL, allowPlaceholder: false });
    await waitFor(() => expect(c.journeyQuote).toHaveBeenCalledTimes(2), { timeout: 3_000 });
    expect(c.journeyQuote.mock.calls[1]![0]).toMatchObject({ sender: REAL, recipient: REAL });
    await waitFor(() => expect(result.current.indicative).toBe(false));
  });

  it("does not quote a source family without a stand-in", async () => {
    const c = answering();
    renderHook(() => useV2Quote(c as unknown as CrossV2Client, { ...noWallet, fromAsset: "bip122:000000000019d6689c085ae165831e93/slip44:0", fromDecimals: 8 }, String));
    await new Promise((r) => setTimeout(r, 500));
    expect(c.journeyQuote).not.toHaveBeenCalled();
  });

  it("never quotes with stand-ins unless allowed", async () => {
    const c = answering();
    renderHook(() => useV2Quote(c as unknown as CrossV2Client, { ...noWallet, allowPlaceholder: false }, String));
    await new Promise((r) => setTimeout(r, 500));
    expect(c.journeyQuote).not.toHaveBeenCalled();
  });
});
