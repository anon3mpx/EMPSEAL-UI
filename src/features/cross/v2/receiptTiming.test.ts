import { describe, expect, it } from "vitest";
import { remainingSec, TERMINAL_STATUSES } from "./receiptTiming";

const now = Date.UTC(2026, 11, 3, 12, 0, 0);

describe("remainingSec", () => {
  it("counts down from the server's createdAt and etaSec", () => {
    const r = remainingSec({ status: { status: "submitted", createdAt: new Date(now - 8_000).toISOString(), etaSec: 20 } as never, stored: { createdAt: now - 60_000, etaSec: 99 }, nowMs: now });
    expect(r).toEqual({ sec: 12, overdue: false });
  });
  it("falls back to the stored commit time and eta", () => {
    expect(remainingSec({ status: { status: "submitted" } as never, stored: { createdAt: now - 5_000, etaSec: 20 }, nowMs: now })).toEqual({ sec: 15, overdue: false });
  });
  it("says overdue instead of going negative", () => {
    expect(remainingSec({ status: { status: "submitted" } as never, stored: { createdAt: now - 50_000, etaSec: 20 }, nowMs: now })).toEqual({ sec: 0, overdue: true });
  });
  it("returns null when no eta is known or the intent is finished", () => {
    expect(remainingSec({ status: { status: "submitted" } as never, stored: { createdAt: now }, nowMs: now })).toBeNull();
    expect(remainingSec({ status: { status: "delivered", etaSec: 20 } as never, stored: { createdAt: now, etaSec: 20 }, nowMs: now })).toBeNull();
  });
  it("ignores an unparseable server createdAt", () => {
    expect(remainingSec({ status: { status: "submitted", createdAt: "garbage" } as never, stored: { createdAt: now - 5_000, etaSec: 20 }, nowMs: now })).toEqual({ sec: 15, overdue: false });
  });
  it("lists the terminal statuses", () => {
    expect([...TERMINAL_STATUSES].sort()).toEqual(["canceled", "claimed", "delivered", "expired", "failed", "refunded"]);
  });
});
