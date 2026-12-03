import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import ConfirmTradeModal from "./ConfirmTradeModal";

const baseProps = {
  open: true,
  onClose: vi.fn(),
  onConfirm: vi.fn(),
  fromTicker: "USDC",
  fromAmount: "100",
  fromChainName: "Arbitrum",
  toTicker: "ETH",
  toAmount: "0.04",
  toChainName: "Arbitrum",
  feeRows: [],
};

describe("ConfirmTradeModal", () => {
  it("shows split route provenance and branches", () => {
    render(
      <ConfirmTradeModal
        {...baseProps}
        routeLabel="Split swap · SDK"
        splitBranches={[
          { via: "UniswapV3", pct: 60 },
          { via: "Camelot", pct: 40 },
        ]}
      />,
    );

    expect(screen.getByText("Split swap · SDK")).toBeInTheDocument();
    expect(screen.getByText("UniswapV3")).toBeInTheDocument();
    expect(screen.getByText("40%")).toBeInTheDocument();
  });

  describe("wallet-after preview", () => {
    const rows = [
      { ticker: "ETH", amount: "1", sign: "-" as const },
      { ticker: "USDC", amount: "1,523.82", sign: "+" as const, note: "min. 1,516.20" },
    ];
    it("shows the wallet-after section and keeps confirm enabled when the preview is ok", () => {
      render(<ConfirmTradeModal {...baseProps} preview={{ status: "ok", rows, approvals: "Nothing new", networkFeeUsd: 0.42 }} />);
      expect(screen.getByText("YOUR WALLET AFTER THIS")).toBeInTheDocument();
      expect(screen.getByText("−1 ETH")).toBeInTheDocument();
      expect(screen.getByText("+1,523.82 USDC")).toBeInTheDocument();
      expect(screen.getByText("min. 1,516.20")).toBeInTheDocument();
      expect(screen.getByText("Nothing new")).toBeInTheDocument();
      expect(screen.getByText("≈ $0.42")).toBeInTheDocument();
      expect(screen.getByText("Simulated just now: this transaction succeeds.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Confirm trade" })).not.toBeDisabled();
    });
    it("disables confirm and says why when the preview reverts", () => {
      const onRefreshQuote = vi.fn();
      render(<ConfirmTradeModal {...baseProps} onRefreshQuote={onRefreshQuote} preview={{ status: "reverts", reason: "INSUFFICIENT_OUTPUT_AMOUNT", rows, approvals: "Nothing new" }} />);
      expect(screen.getByRole("button", { name: "Would fail: INSUFFICIENT_OUTPUT_AMOUNT" })).toBeDisabled();
      screen.getByRole("button", { name: /refresh quote/i }).click();
      expect(onRefreshQuote).toHaveBeenCalled();
    });
    it("says when the check waits for an approval or is unavailable", () => {
      const { rerender } = render(<ConfirmTradeModal {...baseProps} preview={{ status: "after-approval", rows, approvals: "USDC for EMPX router" }} />);
      expect(screen.getByText("We'll check the swap after you approve.")).toBeInTheDocument();
      expect(screen.getByText("USDC for EMPX router")).toBeInTheDocument();
      rerender(<ConfirmTradeModal {...baseProps} preview={{ status: "unavailable", rows, approvals: "Nothing new" }} />);
      expect(screen.getByText("Preview unavailable for this route.")).toBeInTheDocument();
    });
    it("renders as today when no preview is given", () => {
      render(<ConfirmTradeModal {...baseProps} />);
      expect(screen.queryByText("YOUR WALLET AFTER THIS")).toBeNull();
      expect(screen.getByRole("button", { name: "Confirm trade" })).not.toBeDisabled();
    });
  });
});
