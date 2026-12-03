import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import ConnectedNetworkSelector from "./ConnectedNetworkSelector";

describe("ConnectedNetworkSelector", () => {
  it("renders nothing while disconnected", () => {
    const { container } = render(<ConnectedNetworkSelector walletState={{ status: "disconnected" } as never} />);
    expect(container).toBeEmptyDOMElement();
  });
  it("shows the wallet's own chain when connected", () => {
    render(<ConnectedNetworkSelector walletState={{ status: "connected", address: "0x1", chain: { id: 8453, name: "Base", color: "#0052FF" } } as never} />);
    expect(screen.getByText("Base")).toBeInTheDocument();
  });
});
