import { describe, expect, it } from "vitest";
import { autoSlippageBps } from "./autoSlippage";

describe("autoSlippageBps", () => {
  it("scales with how volatile the pair is", () => {
    expect(autoSlippageBps("S/S")).toBe(10);
    expect(autoSlippageBps("V/S")).toBe(50);
    expect(autoSlippageBps("V/V")).toBe(100);
    expect(autoSlippageBps(undefined)).toBe(50);
  });
});
