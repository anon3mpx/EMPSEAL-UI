import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { RailCardData } from "../widgetKit";
import RouteSheet from "./RouteSheet";

const routes: RailCardData[] = [
  { name: "CCTP Fast", mode: "A", outAmount: "999.10 USDC", eta: "~20 s", tag: "FASTEST", isActive: true },
  { name: "CCTP", mode: "A", outAmount: "999.92 USDC", eta: "~15 min", tag: "BEST RETURN", isActive: false },
];

describe("RouteSheet", () => {
  it("lists each route with output and ETA only", () => {
    render(<RouteSheet open onClose={vi.fn()} title="Routes" routes={routes} />);
    expect(screen.getByText("999.10 USDC")).toBeInTheDocument();
    expect(screen.getByText("~15 min")).toBeInTheDocument();
    expect(screen.queryByText(/\$|fee/i)).toBeNull();
  });

  it("marks the active route and reports a pick", () => {
    const onPick = vi.fn();
    render(<RouteSheet open onClose={vi.fn()} title="Routes" routes={routes} onPick={onPick} />);
    expect(screen.getByRole("radio", { name: "CCTP Fast" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "CCTP" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "CCTP" }));
    expect(onPick).toHaveBeenCalledWith("CCTP");
  });

  it("shows the detail slot when there is a single route", () => {
    render(<RouteSheet open onClose={vi.fn()} title="Route" routes={[routes[0]!]} detail={<p>diagram</p>} />);
    expect(screen.getByText("diagram")).toBeInTheDocument();
  });

  it("shows a route's own logos instead of the rail lookup, and no blank tile when it has none", () => {
    const { rerender } = render(
      <RouteSheet open onClose={vi.fn()} title="Route" routes={[{ ...routes[0]!, name: "Best route", logos: ["https://example.test/uni.png"] }]} />,
    );
    expect(document.querySelectorAll('[role="radio"] img')).toHaveLength(1);
    expect(document.querySelector('[role="radio"] img')).toHaveAttribute("src", "https://example.test/uni.png");

    rerender(<RouteSheet open onClose={vi.fn()} title="Route" routes={[{ ...routes[0]!, name: "Best route", logos: [] }]} />);
    expect(document.querySelector('[role="radio"] [aria-hidden]')).toBeNull();
  });

  it("renders nothing when closed", () => {
    render(<RouteSheet open={false} onClose={vi.fn()} title="Routes" routes={routes} />);
    expect(screen.queryByText("999.10 USDC")).toBeNull();
  });
});
