import { describe, expect, it } from "vitest";
import { NON_EVM_CHAIN_IDS as IDS } from "@/lib/wallet/chainKind";
import { addressValidFor } from "./nonEvm";
import { placeholderAddressFor } from "./quotePlaceholder";

describe("placeholderAddressFor", () => {
  it("gives a format-valid stand-in for EVM and Solana only", () => {
    expect(placeholderAddressFor(42161)).toBe("0x2885aeA8677d8B28C8C75bC8b9A36Ff5e313719b");
    expect(addressValidFor(42161, placeholderAddressFor(42161)!)).toBe(true);
    expect(placeholderAddressFor(IDS.SOL)).toBe("11111111111111111111111111111111");
    expect(addressValidFor(IDS.SOL, placeholderAddressFor(IDS.SOL)!)).toBe(true);
    expect(placeholderAddressFor(IDS.BTC)).toBeUndefined();
  });
});
