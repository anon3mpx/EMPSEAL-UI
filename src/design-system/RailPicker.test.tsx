import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import RailPicker from "./RailPicker";
import type { RailCardData } from "./widgetKit";

const rail = (name: string, outAmount: string, extra: Partial<RailCardData> = {}): RailCardData =>
  ({ name, mode: "B", outAmount, eta: "~1m", isActive: false, ...extra });
const rails = [
  rail("CCTP Fast", "9.9871", { tag: "BEST", isActive: true }),
  rail("Relay", "9.9712", { tag: "FASTEST", eta: "~8s" }),
  rail("Wormhole", "9.9120", { note: "High cost: ≈ $0.09 for $10.00", tone: "warn" }),
];
const header = () => screen.getByRole("button", { name: /rails compared|choose a route/i });

describe("RailPicker", () => {
  it("starts collapsed on the selected rail and hides the others", () => {
    render(<RailPicker rails={rails} onSelect={vi.fn()} />);
    expect(header()).toHaveAttribute("aria-expanded", "false");
    expect(header().textContent).toContain("CCTP Fast");
    expect(header().textContent).toContain("9.9871");
    expect(header().textContent).toContain("3 rails compared");
    expect(screen.queryByText("Relay")).toBeNull();
  });

  it("opens to list the other rails; picking one selects it and collapses", () => {
    const onSelect = vi.fn();
    render(<RailPicker rails={rails} onSelect={onSelect} />);
    fireEvent.click(header());
    expect(header()).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("High cost: ≈ $0.09 for $10.00")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Relay").closest("button")!);
    expect(onSelect).toHaveBeenCalledWith("Relay");
    expect(header()).toHaveAttribute("aria-expanded", "false");
  });

  it("asks for a choice when no rail is selected, and lists every rail when opened", () => {
    const onSelect = vi.fn();
    render(<RailPicker rails={rails.map((r) => ({ ...r, isActive: false }))} onSelect={onSelect} />);
    expect(header().textContent).toMatch(/choose a route · 3 options · up to 9\.9871/i);
    fireEvent.click(header());
    fireEvent.click(screen.getByText("CCTP Fast").closest("button")!);
    expect(onSelect).toHaveBeenCalledWith("CCTP Fast");
  });

  it("shows the selected rail's own value note in the collapsed row", () => {
    render(<RailPicker rails={[{ ...rails[2]!, isActive: true }, rails[1]!]} onSelect={vi.fn()} />);
    expect(header().textContent).toContain("High cost: ≈ $0.09 for $10.00");
  });

  it("has nothing to open with a single selected rail", () => {
    render(<RailPicker rails={[rails[0]!]} onSelect={vi.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("CCTP Fast")).toBeInTheDocument();
  });

  it("a single unselected rail is picked straight from the row", () => {
    const onSelect = vi.fn();
    render(<RailPicker rails={[rails[1]!]} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button"));
    expect(onSelect).toHaveBeenCalledWith("Relay");
  });

  it("says more rails are still being found", () => {
    render(<RailPicker rails={rails} onSelect={vi.fn()} pending />);
    expect(screen.getByText(/3 available · finding more…/)).toBeInTheDocument();
  });
});
