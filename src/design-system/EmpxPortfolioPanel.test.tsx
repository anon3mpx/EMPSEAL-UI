import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import EmpxPortfolioPanel, { type PortfolioAsset } from "./EmpxPortfolioPanel";

const eth: PortfolioAsset = { ticker: "ETH", chainId: 42161, isNative: true, chainName: "Arbitrum", balance: "1", balanceUSD: 10 };

describe("EmpxPortfolioPanel actions", () => {
  it("offers Swap and Move on each holding", () => {
    const onAssetAction = vi.fn();
    render(<EmpxPortfolioPanel totalUSD={10} assets={[eth]} onAssetAction={onAssetAction} />);
    fireEvent.click(screen.getByRole("button", { name: /swap eth on arbitrum/i }));
    expect(onAssetAction).toHaveBeenCalledWith(eth, "swap");
    fireEvent.click(screen.getByRole("button", { name: /move eth from arbitrum/i }));
    expect(onAssetAction).toHaveBeenCalledWith(eth, "move");
  });
  it("shows no actions without a handler", () => {
    render(<EmpxPortfolioPanel totalUSD={10} assets={[eth]} />);
    expect(screen.queryByRole("button", { name: /swap eth/i })).toBeNull();
  });
});
