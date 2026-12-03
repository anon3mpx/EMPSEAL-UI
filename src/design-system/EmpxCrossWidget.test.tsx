import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import EmpxCrossWidget, { type EmpxCrossWidgetProps } from "./EmpxCrossWidget";

const rails = [
  { name: "CCTP", mode: "B" as const, outAmount: "99.8", eta: "~1m", tag: "BEST", isActive: true },
  { name: "Across", mode: "B" as const, outAmount: "99.5", eta: "~2m", isActive: false },
];

function renderWidget(overrides: Partial<EmpxCrossWidgetProps> = {}) {
  const props: EmpxCrossWidgetProps = {
    fromChain: { id: 42161, name: "Arbitrum" },
    fromToken: { ticker: "USDC" },
    fromAmount: "100",
    onFromAmountChange: vi.fn(),
    onSelectFromToken: vi.fn(),
    onSelectFromChain: vi.fn(),
    toChain: { id: 8453, name: "Base" },
    toToken: { ticker: "USDC" },
    toAmount: "99.8",
    onSelectToToken: vi.fn(),
    onSelectToChain: vi.fn(),
    onSwap: vi.fn(),
    ...overrides,
  };
  return render(<EmpxCrossWidget {...props} />);
}

describe("EmpxCrossWidget", () => {
  it("shows the selected rail collapsed, and selects another from the opened list", () => {
    const onSelectRail = vi.fn();
    renderWidget({ rails, onSelectRail, railsState: "ready" });
    expect(screen.queryByText("Across")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /CCTP.*rails compared/ }));
    fireEvent.click(screen.getByText("Across"));
    expect(onSelectRail).toHaveBeenCalledWith("Across");
  });

  it("lists each step of the route separately: what it does, what it delivers and its value check", () => {
    renderWidget({
      steps: [
        { step: "Bridge", detail: "Base → Arbitrum via CCTP", out: "9.97 USDC", valueText: "-0.3%" },
        { step: "Destination swap", detail: "on Arbitrum", out: "1.11 LINK", valueText: "not price-checked" },
      ],
    });
    const list = screen.getByRole("list", { name: "Steps" });
    expect(list.textContent).toContain("Step 1 · Bridge");
    expect(list.textContent).toContain("Base → Arbitrum via CCTP");
    expect(list.textContent).toContain("Step 2 · Destination swap");
    expect(list.textContent).toContain("not price-checked");
  });

  it("shows a rail card's value note", () => {
    renderWidget({ rails: [{ ...rails[0]!, note: "High cost: ≈ $0.50 for $10.00 (-5.0%)", tone: "warn" }], onSelectRail: vi.fn(), railsState: "ready" });
    expect(screen.getByText("High cost: ≈ $0.50 for $10.00 (-5.0%)")).toBeInTheDocument();
  });

  it("says more routes are still being found while the quote streams, and stops saying it when it is complete", () => {
    const { rerender } = renderWidget({ rails, onSelectRail: vi.fn(), railsState: "ready", railsPending: true });
    expect(screen.getByText(/available · finding more…/)).toBeTruthy();
    rerender(<EmpxCrossWidget {...({ fromChain: { id: 42161, name: "Arbitrum" }, fromToken: { ticker: "USDC" }, fromAmount: "100", onFromAmountChange: vi.fn(), onSelectFromToken: vi.fn(), onSelectFromChain: vi.fn(), toChain: { id: 8453, name: "Base" }, toToken: { ticker: "USDC" }, toAmount: "99.8", onSelectToToken: vi.fn(), onSelectToChain: vi.fn(), onSwap: vi.fn() } as EmpxCrossWidgetProps)} rails={rails} onSelectRail={vi.fn()} railsState="ready" />);
    expect(screen.queryByText(/finding more/)).toBeNull();
  });
  it("on narrow screens shows one Route stat that opens the route sheet", () => {
    const onOpenRoute = vi.fn();
    renderWidget({ rails, onSelectRail: vi.fn(), railsState: "ready", routesCompact: true, onOpenRoute });
    expect(screen.queryByRole("button", { name: /rails compared/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Route ›/ }));
    expect(onOpenRoute).toHaveBeenCalledTimes(1);
  });

  it("keeps the previous rails visible while re-quoting", () => {
    renderWidget({ rails, onSelectRail: vi.fn(), railsState: "refreshing" });
    expect(screen.getByText("CCTP")).toBeInTheDocument();
  });

  it("shows the rail message instead of cards for error / empty / idle states", () => {
    const { rerender } = renderWidget({
      rails: [],
      onSelectRail: vi.fn(),
      railsState: "error",
      railsMessage: "Quote engine unreachable",
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Quote engine unreachable");

    rerender(
      <EmpxCrossWidget
        fromChain={{ id: 42161, name: "Arbitrum" }}
        fromToken={{ ticker: "USDC" }}
        fromAmount="100"
        onFromAmountChange={vi.fn()}
        onSelectFromToken={vi.fn()}
        onSelectFromChain={vi.fn()}
        toChain={{ id: 8453, name: "Base" }}
        toToken={{ ticker: "USDC" }}
        toAmount="0"
        onSelectToToken={vi.fn()}
        onSelectToChain={vi.fn()}
        onSwap={vi.fn()}
        railsState="empty"
        railsMessage="No live offers were returned for this pair."
      />,
    );
    expect(screen.getByText("No live offers were returned for this pair.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("renders the offers footer and the destination slot", () => {
    renderWidget({
      rails,
      onSelectRail: vi.fn(),
      railsFooter: <div>All offers · 2</div>,
      destinationSlot: <label>Native destination address</label>,
    });
    expect(screen.getByText("All offers · 2")).toBeInTheDocument();
    expect(screen.getByText("Native destination address")).toBeInTheDocument();
  });

  it("toggles gas drop, and disables it when unavailable", () => {
    const onToggle = vi.fn();
    const { unmount } = renderWidget({
      gasDrop: { enabled: false, available: true, hint: "Routed via Gas.zip side-leg.", onToggle },
    });
    fireEvent.click(screen.getByText("Gas drop on Base"));
    expect(onToggle).toHaveBeenCalledTimes(1);
    unmount();

    const onToggleUnavailable = vi.fn();
    renderWidget({
      gasDrop: { enabled: false, available: false, hint: "Gas.zip doesn't support Base.", onToggle: onToggleUnavailable },
    });
    fireEvent.click(screen.getByText("Gas drop on Base"));
    expect(onToggleUnavailable).not.toHaveBeenCalled();
  });

  it("labels fees taken from the output as included, not free, and shows the network fee", () => {
    const { rerender } = renderWidget({ protocolFeeUSD: 0, bridgeFeeUSD: 0, feeIncludedInQuote: true, networkFee: "0.00042 BNB" });
    expect(screen.getByText("Included in quote")).toBeInTheDocument();
    expect(screen.queryByText("FREE")).not.toBeInTheDocument();
    expect(screen.getByText("Network fee")).toBeInTheDocument();
    expect(screen.getByText("0.00042 BNB")).toBeInTheDocument();

    rerender(
      <EmpxCrossWidget
        fromChain={{ id: 42161, name: "Arbitrum" }}
        fromToken={{ ticker: "USDC" }}
        fromAmount="100"
        onFromAmountChange={vi.fn()}
        onSelectFromToken={vi.fn()}
        onSelectFromChain={vi.fn()}
        toChain={{ id: 8453, name: "Base" }}
        toToken={{ ticker: "USDC" }}
        toAmount="99.8"
        onSelectToToken={vi.fn()}
        onSelectToChain={vi.fn()}
        onSwap={vi.fn()}
        protocolFeeUSD={0}
        bridgeFeeUSD={0}
      />,
    );
    expect(screen.getByText("FREE")).toBeInTheDocument();
  });

  it("shows the quote row with refresh locked while the quote is new", () => {
    renderWidget({ quote: { issuedAt: Date.now(), validMs: 30_000, onRefresh: vi.fn() } });
    expect(screen.getByText(/quote fresh · 30s/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /refresh/i })).toBeDisabled();
  });

  // The flow re-quotes before expiry, so a refresh that unlocked only at expiry would never unlock.
  it("unlocks refresh halfway through the quote, before it expires", () => {
    const onRefresh = vi.fn();
    renderWidget({ quote: { issuedAt: Date.now() - 31_000, validMs: 60_000, onRefresh } });
    fireEvent.click(screen.getByRole("button", { name: /refresh/i }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("shows 'Finding more routes…' in the quote status row while SSE results are still streaming", () => {
    renderWidget({ quote: { issuedAt: null, validMs: null, streaming: true, onRefresh: vi.fn() } });
    expect(screen.getByText("Finding more routes…")).toBeInTheDocument();
    expect(screen.queryByText(/Refreshing quote/i)).toBeNull();
    expect(screen.queryByText(/Quote fresh/i)).toBeNull();
    expect(screen.getByRole("button", { name: /refresh/i })).toBeDisabled();
  });
});
