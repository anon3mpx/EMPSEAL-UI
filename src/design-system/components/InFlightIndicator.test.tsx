import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import InFlightIndicator from "./InFlightIndicator";

describe("InFlightIndicator", () => {
  it("renders nothing at zero", () => {
    const { container } = render(<InFlightIndicator count={0} href="/x" />);
    expect(container).toBeEmptyDOMElement();
  });
  it("links to the latest transfer with the count", () => {
    render(<MemoryRouter><InFlightIndicator count={2} href="/cross-v2?engine=v2&intent=abc" /></MemoryRouter>);
    expect(screen.getByRole("link", { name: /2 in flight/i })).toHaveAttribute("href", "/cross-v2?engine=v2&intent=abc");
  });
});
