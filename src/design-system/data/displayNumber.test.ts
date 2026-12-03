import { describe, expect, it } from "vitest";
import { formatDisplayAmount } from "./displayNumber";

describe("formatDisplayAmount", () => {
  it("keeps 6 significant figures with separators", () => {
    expect(formatDisplayAmount("1523.816903")).toBe("1,523.82");
    expect(formatDisplayAmount("0.000123456789")).toBe("0.000123457");
    expect(formatDisplayAmount("1234567.891")).toBe("1,234,568");
    expect(formatDisplayAmount("1.10000")).toBe("1.1");
    expect(formatDisplayAmount("0")).toBe("0");
    expect(formatDisplayAmount("")).toBe("0");
  });
  it("never uses scientific notation", () => {
    expect(formatDisplayAmount("0.0000000012345")).toBe("0.0000000012345");
  });
  it("carries a round-up into the integer part", () => {
    expect(formatDisplayAmount("999999.9")).toBe("1,000,000");
    expect(formatDisplayAmount("9.9999999")).toBe("10");
  });
  it("returns non-numeric input unchanged", () => {
    expect(formatDisplayAmount("—")).toBe("—");
  });
});
