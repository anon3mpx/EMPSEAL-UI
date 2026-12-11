import { describe, expect, it } from "vitest";
import { CHAIN_ADAPTERS } from "../config/adapters";
import { venueIconUrls } from "./widgetKit";

// Venues with no logo on DefiLlama, or whose DefiLlama namesake is a different protocol
// (Atlantis there is on Sonic, ours on Monad). They get no logo rather than a guessed one.
const NO_LOGO = new Set(["AtlantisAlgebra", "BeraSwap", "Dextop", "HydrafinanceV3", "OkuTrade", "OkuTradeV3", "RingexchangeV2"]);

const VENUES = [...new Set(
  Object.values(CHAIN_ADAPTERS).flat().map((a: { name?: string }) => (a.name ?? "").replace(/Adapter$/i, "").trim()).filter(Boolean),
)];

describe("venue logos", () => {
  it.each(VENUES.filter((v) => !NO_LOGO.has(v)))("%s has a logo", (venue) => {
    expect(venueIconUrls(venue)).toHaveLength(1);
  });

  it.each([...NO_LOGO])("%s has none", (venue) => {
    expect(venueIconUrls(venue)).toEqual([]);
  });

  it("versions and pool variants share their protocol's logo", () => {
    const uni = venueIconUrls("Uniswap V3");
    expect(venueIconUrls("UniV2")).toEqual(uni);
    expect(venueIconUrls("UniswapV3")).toEqual(uni);
    expect(venueIconUrls("PancakeStableswapUSDT/USDC")).toEqual(venueIconUrls("PancakeV3"));
    expect(venueIconUrls("Tricrypto(usdt/weth/wbtc)")).toEqual(venueIconUrls("Curve"));
    expect(venueIconUrls("ThenaV3Algebra")).toEqual(venueIconUrls("THENA"));
  });

  it("a multi-venue route shows each venue's logo once", () => {
    expect(venueIconUrls("Uniswap V3 → Aero → UniV2")).toEqual([...venueIconUrls("Uniswap V3"), ...venueIconUrls("Aero")]);
  });

  it("an unknown venue has no logo", () => {
    expect(venueIconUrls("Unknown venue")).toEqual([]);
    expect(venueIconUrls("Upland")).toEqual([]);
  });
});
