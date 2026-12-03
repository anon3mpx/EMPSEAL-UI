import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CrossV2ExecutionPanel from "./CrossV2ExecutionPanel";
import type { IntentStatus } from "./types";

const st = (status: string, extra: Partial<IntentStatus> = {}): IntentStatus => ({
  intentId: "i1", status, kind: "single", rail: "hyperlane", deliveredAmount: null, deliveredAsset: null,
  nextSteps: [], anomalies: [], conflicts: [], guarantee: null, expiresAt: 0, ...extra,
});
const base = { stepNote: null, intentId: "i1", delivered: null, error: null, onDone: () => {} };

describe("CrossV2ExecutionPanel receipt", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("counts down from the stored estimate", () => {
    render(<CrossV2ExecutionPanel {...base} status={st("submitted")} stored={{ createdAt: Date.now() - 5_000, etaSec: 20 }} />);
    expect(screen.getByText(/About 1[56] s left/)).toBeTruthy();
  });

  it("says it is taking longer once the estimate passes or the server flags recovery", () => {
    const { rerender } = render(<CrossV2ExecutionPanel {...base} status={st("submitted")} stored={{ createdAt: Date.now() - 60_000, etaSec: 20 }} />);
    expect(screen.getByText("Taking longer than usual")).toBeTruthy();
    rerender(<CrossV2ExecutionPanel {...base} status={st("submitted", { recovery: { stuckSinceSec: 30 } })} stored={{ createdAt: Date.now() }} />);
    expect(screen.getByText("Taking longer than usual")).toBeTruthy();
  });

  it("shows no countdown without an estimate or once finished", () => {
    const { rerender } = render(<CrossV2ExecutionPanel {...base} status={st("submitted")} stored={{ createdAt: Date.now() }} />);
    expect(screen.queryByText(/left$/)).toBeNull();
    rerender(<CrossV2ExecutionPanel {...base} status={st("delivered")} stored={{ createdAt: Date.now() - 60_000, etaSec: 20 }} />);
    expect(screen.queryByText(/left$|Taking longer/)).toBeNull();
  });

  it("copies the receipt link", () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<CrossV2ExecutionPanel {...base} status={st("submitted")} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/cross-v2?engine=v2&intent=i1`);
  });

  it("offers the arrival notice only when the browser can still be asked", () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    const { unmount } = render(<CrossV2ExecutionPanel {...base} status={st("submitted")} />);
    expect(screen.queryByRole("button", { name: "Notify me on arrival" })).toBeNull();
    unmount();
    vi.stubGlobal("Notification", { permission: "default", requestPermission: async () => "granted" });
    render(<CrossV2ExecutionPanel {...base} status={st("submitted")} />);
    expect(screen.getByRole("button", { name: "Notify me on arrival" })).toBeTruthy();
  });

  it("notifies once when a transfer it watched arrives, not when an old one is reopened", () => {
    const N = Object.assign(vi.fn(), { permission: "granted" });
    vi.stubGlobal("Notification", N);
    const old = render(<CrossV2ExecutionPanel {...base} intentId="old" status={st("delivered", { intentId: "old" })} />);
    expect(N).not.toHaveBeenCalled();
    old.unmount();
    const { rerender } = render(<CrossV2ExecutionPanel {...base} intentId="w1" status={st("submitted", { intentId: "w1" })} />);
    rerender(<CrossV2ExecutionPanel {...base} intentId="w1" status={st("delivered", { intentId: "w1" })} />);
    rerender(<CrossV2ExecutionPanel {...base} intentId="w1" status={st("delivered", { intentId: "w1", deliveredAmount: "1" })} />);
    expect(N).toHaveBeenCalledTimes(1);
  });
});
