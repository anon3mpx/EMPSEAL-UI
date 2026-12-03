import { describe, expect, it } from "vitest";
import { classifyTokens, VERIFIED_RANK_MAX } from "./tokenTrust";

const usdcArb = { chainId: 42161, ticker: "USDC", stable: true, rank: 2 };
const pepe1 = { chainId: 42161, ticker: "PEPE", rank: 40 };
const pepe2 = { chainId: 42161, ticker: "PEPE", rank: 612 };
const pepe3 = { chainId: 42161, ticker: "pepe", rank: 990 };
const lone = { chainId: 42161, ticker: "RBC", rank: 700 };
const usdcPoly = { chainId: 137, ticker: "USDC", rank: 900 };
const eth = { chainId: 42161, ticker: "ETH", isNative: true };

describe("classifyTokens", () => {
  it("verifies native, stable, whitelisted, featured and the best-ranked holder of a ticker within rank 250", () => {
    expect(VERIFIED_RANK_MAX).toBe(250);
    const t = classifyTokens([usdcArb, pepe1, pepe2, pepe3, lone, eth]);
    expect(t.get(usdcArb)).toBe("verified");
    expect(t.get(eth)).toBe("verified");
    expect(t.get(pepe1)).toBe("verified");
  });

  it("labels same-ticker tokens on the same chain as look-alikes, case-insensitively", () => {
    const t = classifyTokens([pepe1, pepe2, pepe3]);
    expect(t.get(pepe2)).toBe("lookalike");
    expect(t.get(pepe3)).toBe("lookalike");
  });

  it("leaves a unique low-ranked ticker unverified, not a look-alike", () => {
    expect(classifyTokens([lone]).get(lone)).toBe("unverified");
  });

  it("judges look-alikes per chain", () => {
    const t = classifyTokens([usdcArb, usdcPoly]);
    expect(t.get(usdcPoly)).not.toBe("lookalike");
  });

  it("verifies whitelisted and featured tokens even past rank 250", () => {
    const wl = { chainId: 8453, ticker: "AERO", whitelisted: true, rank: 800 };
    const ft = { chainId: 8453, ticker: "BRETT", featured: true };
    const t = classifyTokens([wl, ft]);
    expect([t.get(wl), t.get(ft)]).toEqual(["verified", "verified"]);
  });

  it("does not verify the best of a group when it is past rank 250", () => {
    const a = { chainId: 1, ticker: "XYZ", rank: 400 };
    const b = { chainId: 1, ticker: "XYZ", rank: 500 };
    const t = classifyTokens([a, b]);
    expect([t.get(a), t.get(b)]).toEqual(["unverified", "unverified"]);
  });
});
