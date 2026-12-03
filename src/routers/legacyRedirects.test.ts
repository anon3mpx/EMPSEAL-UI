import { describe, expect, it } from "vitest";
import { legacyRedirectTarget } from "./legacyRedirects";

describe("legacyRedirectTarget", () => {
  it("maps each removed V1 path to its V2 page", () => {
    expect(legacyRedirectTarget("/swap", "")).toBe("/swap-v2");
    expect(legacyRedirectTarget("/cross", "")).toBe("/cross-v2");
    expect(legacyRedirectTarget("/gas", "")).toBe("/gas-v2");
    expect(legacyRedirectTarget("/portfolio", "")).toBe("/portfolio-v2");
    expect(legacyRedirectTarget("/widget", "")).toBe("/widget-v2");
    expect(legacyRedirectTarget("/multi", "")).toBe("/multi-v2");
    expect(legacyRedirectTarget("/bridge", "")).toBe("/swap-v2");
  });
  it("keeps the query string and ignores a trailing slash", () => {
    expect(legacyRedirectTarget("/swap/", "?from=ETH")).toBe("/swap-v2?from=ETH");
  });
  it("returns null for paths that are not legacy", () => {
    expect(legacyRedirectTarget("/limit", "")).toBeNull();
    expect(legacyRedirectTarget("/swap-v2", "")).toBeNull();
  });
});
