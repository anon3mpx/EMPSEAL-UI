import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readAcknowledgedTokens, readRecentTokens, rememberAcknowledgedToken, rememberRecentToken } from "./recentTokens";

describe("recentTokens", () => {
  let mem: Map<string, string>;
  beforeEach(() => {
    mem = new Map();
    vi.stubGlobal("localStorage", { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the last 4 distinct picks per chain, newest first", () => {
    ["a", "b", "c", "d", "b", "e"].forEach((k) => rememberRecentToken(1, k));
    expect(readRecentTokens(1)).toEqual(["e", "b", "d", "c"]);
    expect(readRecentTokens(2)).toEqual([]);
  });

  it("returns [] when storage throws", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } });
    expect(readRecentTokens(1)).toEqual([]);
    expect(() => rememberRecentToken(1, "a")).not.toThrow();
  });

  it("ignores corrupt stored data", () => {
    mem.set("empx.recentTokens.1", "{not json");
    expect(readRecentTokens(1)).toEqual([]);
  });

  it("remembers acknowledged tokens across reads", () => {
    rememberAcknowledgedToken("42161:0xabc");
    expect(readAcknowledgedTokens().has("42161:0xabc")).toBe(true);
  });
});
