import { describe, expect, it } from "vitest";
import { swapCta } from "./swapCta";

const base = { walletConnected: true, amountEntered: true, quoteLoading: false, hasQuote: true, amount: "1", fromTicker: "ETH", action: "swap" as const };

describe("swapCta", () => {
  it.each([
    [{ walletConnected: false }, "Connect wallet", false],
    [{ amountEntered: false }, "Enter an amount", true],
    [{ quoteLoading: true, hasQuote: false }, "Finding best price…", true],
    [{ hasQuote: false }, "No route for this pair", true],
    [{ balance: "0.5" }, "Insufficient ETH", true],
    [{}, "Review swap", false],
    [{ action: "wrap" as const }, "Review wrap", false],
  ])("%o → %s", (patch, label, disabled) => {
    expect(swapCta({ ...base, ...patch })).toEqual({ label, disabled });
  });

  it("treats an unknown balance as sufficient", () => {
    expect(swapCta({ ...base, balance: undefined }).disabled).toBe(false);
    expect(swapCta({ ...base, balance: "Loading..." }).disabled).toBe(false);
  });

  it("compares grouped and long decimal strings exactly", () => {
    expect(swapCta({ ...base, amount: "1,000.000000000000000001", balance: "1,000" }).label).toBe("Insufficient ETH");
    expect(swapCta({ ...base, amount: "1000", balance: "1,000" }).label).toBe("Review swap");
  });

  it("keeps Review swap while a refresh runs with a quote on screen", () => {
    expect(swapCta({ ...base, quoteLoading: true, hasQuote: true }).label).toBe("Review swap");
  });
});
