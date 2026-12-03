import { afterEach, describe, expect, it, vi } from "vitest";
import { canNotify, notifyArrival, requestArrivalNotice } from "./arrivalNotice";

describe("arrivalNotice", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("cannot notify when the API is missing", () => {
    vi.stubGlobal("Notification", undefined);
    expect(canNotify()).toBe(false);
  });
  it("cannot notify when permission is denied", () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    expect(canNotify()).toBe(false);
  });
  it("can ask while permission is undecided", () => {
    vi.stubGlobal("Notification", { permission: "default" });
    expect(canNotify()).toBe(true);
  });
  it("notifyArrival does nothing without permission and never throws", () => {
    vi.stubGlobal("Notification", Object.assign(vi.fn(), { permission: "default" }));
    expect(() => notifyArrival("t", "b")).not.toThrow();
    expect(Notification).not.toHaveBeenCalled();
  });
  it("notifyArrival shows a notification once granted", () => {
    const N = Object.assign(vi.fn(), { permission: "granted" });
    vi.stubGlobal("Notification", N);
    notifyArrival("Arrived", "1,000 USDC on Arbitrum");
    expect(N).toHaveBeenCalledWith("Arrived", { body: "1,000 USDC on Arbitrum" });
  });
  it("requestArrivalNotice resolves false when the API is missing or the request throws", async () => {
    vi.stubGlobal("Notification", undefined);
    await expect(requestArrivalNotice()).resolves.toBe(false);
    vi.stubGlobal("Notification", { permission: "default", requestPermission: () => Promise.reject(new Error("no")) });
    await expect(requestArrivalNotice()).resolves.toBe(false);
  });
});
