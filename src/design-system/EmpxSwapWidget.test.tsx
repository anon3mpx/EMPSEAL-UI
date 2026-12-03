import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import EmpxSwapWidget from "./EmpxSwapWidget";

const baseProps = {
  chain: { id: 42161, name: "Arbitrum", color: "#28A0F0" },
  fromToken: { ticker: "ETH", decimals: 18, address: "0x0000000000000000000000000000000000000000" },
  fromAmount: "1",
  onFromAmountChange: vi.fn(),
  toToken: { ticker: "USDC", decimals: 6, address: "0xaf88d065e77c8cc2239327c5edb3a432268e5831" },
  toAmount: "1621.24",
  onSwap: vi.fn(),
};

describe("EmpxSwapWidget", () => {
  it("fires token selector callbacks from the visible token controls", () => {
    const onSelectFromToken = vi.fn();
    const onSelectToToken = vi.fn();

    render(
      <EmpxSwapWidget
        {...baseProps}
        onSelectFromToken={onSelectFromToken}
        onSelectToToken={onSelectToToken}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /select from token, current eth/i }));
    fireEvent.click(screen.getByRole("button", { name: /select to token, current usdc/i }));

    expect(onSelectFromToken).toHaveBeenCalledTimes(1);
    expect(onSelectToToken).toHaveBeenCalledTimes(1);
  });

  it("shows the SDK split label and split branches", () => {
    render(
      <EmpxSwapWidget
        {...baseProps}
        routeLabel="Split route"
        splitBranches={[
          { via: "UniswapV3", pct: 60 },
          { via: "Camelot", pct: 40 },
        ]}
      />,
    );

    expect(screen.getByText("Split route")).toBeInTheDocument();
    expect(screen.getByText("UniswapV3")).toBeInTheDocument();
    expect(screen.getByText("60%")).toBeInTheDocument();
  });

  it("shows the backup route label", () => {
    render(
      <EmpxSwapWidget
        {...baseProps}
        routeLabel="Backup route"
      />,
    );

    expect(
      screen.getByText("Backup route"),
    ).toBeInTheDocument();
  });

  it("edits slippage from the settings toggle", () => {
    const onSlippageChange = vi.fn();
    render(
      <EmpxSwapWidget
        {...baseProps}
        onSelectFromToken={vi.fn()}
        onSelectToToken={vi.fn()}
        slippageBps={50}
        onSlippageChange={onSlippageChange}
      />,
    );

    expect(screen.queryByText("Max slippage")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /trade settings/i }));
    fireEvent.click(screen.getByRole("button", { name: "1.00%" }));
    expect(onSlippageChange).toHaveBeenCalledWith(100);

    fireEvent.change(screen.getByLabelText(/custom slippage percent/i), { target: { value: "2.5" } });
    fireEvent.keyDown(screen.getByLabelText(/custom slippage percent/i), { key: "Enter" });
    expect(onSlippageChange).toHaveBeenCalledWith(250);
  });

  it("hides settings, quote row and notice when the host doesn't opt in (embed)", () => {
    render(<EmpxSwapWidget {...baseProps} onSelectFromToken={vi.fn()} onSelectToToken={vi.fn()} slippageBps={50} />);
    expect(screen.queryByRole("button", { name: /trade settings/i })).toBeNull();
    expect(screen.queryByText(/quote fresh/i)).toBeNull();
    expect(screen.getByText("Slippage 0.50%")).toBeInTheDocument();
  });

  it("shows quote freshness and the status notice", () => {
    render(
      <EmpxSwapWidget
        {...baseProps}
        onSelectFromToken={vi.fn()}
        onSelectToToken={vi.fn()}
        quote={{ issuedAt: Date.now(), validMs: 60_000, onRefresh: vi.fn() }}
        notice={{ tone: "info", text: "Optimizing for a split route…" }}
      />,
    );
    expect(screen.getByText(/quote fresh · 60s/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /refresh/i })).toBeDisabled();
    expect(screen.getByText("Optimizing for a split route…")).toBeInTheDocument();
  });

  describe("compact layout", () => {
    it("puts each token control on the same row as its amount", () => {
      render(<EmpxSwapWidget {...baseProps} layout="compact" onSelectFromToken={vi.fn()} onSelectToToken={vi.fn()} />);
      const payRow = screen.getByLabelText("Amount to pay").closest("[data-row='pay']")!;
      expect(within(payRow as HTMLElement).getByRole("button", { name: /select from token/i })).toBeInTheDocument();
    });

    it("shows one total cost stat instead of the fee and impact pair", () => {
      render(<EmpxSwapWidget {...baseProps} layout="compact" onSelectFromToken={vi.fn()} onSelectToToken={vi.fn()} totalCostUsd={24.31} protocolFeeBps={15} priceImpactBps={157} />);
      expect(screen.getByText("Total cost")).toBeInTheDocument();
      expect(screen.getByText("$24.31")).toBeInTheDocument();
      expect(screen.getByText("15 bps fee · 1.57% impact")).toBeInTheDocument();
      expect(screen.queryByText("Protocol fee")).toBeNull();
    });

    it("keeps route detail and the impact meter one tap away", () => {
      render(<EmpxSwapWidget {...baseProps} layout="compact" onSelectFromToken={vi.fn()} onSelectToToken={vi.fn()} routeLabel="UniswapV3 · 1 hop" priceImpactBps={157} />);
      expect(screen.queryByText("Moderate")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /route/i }));
      expect(screen.getByText("Moderate")).toBeInTheDocument();
    });

    it("calls onOpenRoute instead of expanding when given", () => {
      const onOpenRoute = vi.fn();
      render(<EmpxSwapWidget {...baseProps} layout="compact" onSelectFromToken={vi.fn()} onSelectToToken={vi.fn()} routeLabel="UniswapV3 · 1 hop" priceImpactBps={157} onOpenRoute={onOpenRoute} />);
      fireEvent.click(screen.getByRole("button", { name: /route/i }));
      expect(onOpenRoute).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("Moderate")).toBeNull();
    });

    it("opens slippage as an overlay that does not move the amount", () => {
      render(<EmpxSwapWidget {...baseProps} layout="compact" onSelectFromToken={vi.fn()} onSelectToToken={vi.fn()} onSlippageChange={vi.fn()} slippageMode="auto" autoSlippageBps={50} />);
      fireEvent.click(screen.getByRole("button", { name: /trade settings/i }));
      expect(screen.getByRole("dialog", { name: /slippage/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Auto" })).toHaveAttribute("aria-pressed", "true");
    });

    it("closes the slippage overlay on Escape", () => {
      render(<EmpxSwapWidget {...baseProps} layout="compact" onSelectFromToken={vi.fn()} onSelectToToken={vi.fn()} onSlippageChange={vi.fn()} slippageMode="auto" autoSlippageBps={50} />);
      fireEvent.click(screen.getByRole("button", { name: /trade settings/i }));
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog", { name: /slippage/i })).toBeNull();
    });

    it("warns in plain text when custom slippage is above 3%", () => {
      render(<EmpxSwapWidget {...baseProps} layout="compact" onSelectFromToken={vi.fn()} onSelectToToken={vi.fn()} onSlippageChange={vi.fn()} slippageMode="custom" slippageBps={500} />);
      fireEvent.click(screen.getByRole("button", { name: /trade settings/i }));
      expect(screen.getByText("High slippage can cost you more than the price impact.")).toBeInTheDocument();
    });
  });

  it("shows the fee in dollars without a pair-type code", () => {
    render(<EmpxSwapWidget {...baseProps} onSelectFromToken={vi.fn()} onSelectToToken={vi.fn()} protocolFeeBps={28} protocolFeeUSD={4.5} pairType="V/S" />);
    expect(screen.getByText("$4.50")).toBeInTheDocument();
    expect(screen.queryByText(/V \/ S/)).toBeNull();
  });

  it("renders the standard layout unchanged when layout is omitted", () => {
    render(<EmpxSwapWidget {...baseProps} onSelectFromToken={vi.fn()} onSelectToToken={vi.fn()} protocolFeeBps={15} />);
    expect(screen.getByText("Protocol fee")).toBeInTheDocument();
  });
});
