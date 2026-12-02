import { describe, expect, it } from "vitest";
import { railDisplayName } from "../features/cross/v2/widgetView";
import { railIconUrls } from "./widgetKit";

// Every rail adapter in empx-core/server/packages/adapters (2026-12-02). A new rail without a logo fails here.
const BACKEND_RAILS = [
  "axelar", "bridge", "ccip", "cctp", "cctp-from-solana", "cctp-solana", "chainflip", "debridge", "garden", "gaszip",
  "heleket", "hyperlane", "jupiter", "layerzero", "layerzero-vt", "maya", "rfq", "teleswap", "thorchain", "wormhole",
];

describe("rail logos", () => {
  it.each(BACKEND_RAILS)("%s has a display name and a logo", (rail) => {
    const name = railDisplayName(rail);
    expect(name).not.toBe(rail);
    expect(railIconUrls(name)).toHaveLength(1);
  });

  it("fast variants and repeated names use their base rail's logo", () => {
    expect(railIconUrls("CCTP Fast")).toEqual(railIconUrls("CCTP"));
    expect(railIconUrls("CCTP Fast 2")).toEqual(railIconUrls("CCTP"));
    expect(railIconUrls("LayerZero 3")).toEqual(railIconUrls("LayerZero"));
  });

  it("a two-hop route shows each hop's logo once", () => {
    expect(railIconUrls("CCTP → CCIP")).toEqual([...railIconUrls("CCTP"), ...railIconUrls("CCIP")]);
    expect(railIconUrls("CCTP → CCTP from Solana")).toEqual(railIconUrls("CCTP"));
  });

  it("an unknown rail has no logo rather than a guessed one", () => {
    expect(railIconUrls("Some New Rail")).toEqual([]);
  });
});
