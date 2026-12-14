import { describe, expect, it } from "vitest";
import { createRouter, getChainConfig } from "empx-swap-sdk";
import { SUPPORTED_CHAINS } from "../../config/chains";

describe("empx-swap-sdk split surface", () => {
  it("exposes the split lifecycle the swap hooks call (single routing since 2.7)", () => {
    const router = createRouter(42161);
    const config = getChainConfig(42161);

    expect(typeof router.splitSwap).toBe("function");
    expect(typeof router.quoteSplitSwap).toBe("function");
    expect(typeof router.validateSplitSwap).toBe("function");
    expect(typeof router.checkSplitAllowance).toBe("function");
    expect(typeof router.getSplitApprovalCalldataForAmount).toBe("function");
    expect(config.SPLIT_BRIDGE_TOKENS).toEqual(expect.arrayContaining([
      config.WRAPPED_NATIVE,
      config.USD_STABLE,
    ]));
  });

  // Robinhood, Elysium and Arc joined the SDK registry in 2.8, Cronos in 2.9.
  // The app's local fallback must hit the same router the SDK quotes against.
  it.each([4663, 99901, 5042, 25])(
    "creates an SDK router for chain %i that matches the app config",
    (chainId) => {
      expect(() => createRouter(chainId)).not.toThrow();
      const sdk = getChainConfig(chainId);
      const app = SUPPORTED_CHAINS[chainId];

      expect(sdk.ROUTER_ADDRESS.toLowerCase()).toBe(app.routerAddress.toLowerCase());
      expect(sdk.WRAPPED_NATIVE.toLowerCase()).toBe(app.wethAddress.toLowerCase());
    },
  );
});
