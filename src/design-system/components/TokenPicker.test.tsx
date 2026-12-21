import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetLogoRegistryCache } from "../data/logoRegistry";
import TokenPicker, { type PickerToken } from "./TokenPicker";

const tokens: PickerToken[] = [
  {
    chainId: 42161,
    address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    ticker: "USDC",
    name: "USD Coin",
    logoUrl: "/icons/usdc.svg",
  },
  { chainId: 369, ticker: "PRVX", name: "ProveX" },
];

describe("TokenPicker identity", () => {
  beforeEach(() => {
    resetLogoRegistryCache();
  });

  afterEach(() => {
    resetLogoRegistryCache();
  });

  it("uses configured artwork and readable fallback in recent and list rows", () => {
    const onSelect = vi.fn();
    render(
      <TokenPicker
        open
        onClose={() => undefined}
        tokens={tokens}
        recent={tokens}
        onSelect={onSelect}
      />,
    );

    const usdcImages = screen.getAllByRole("img", { name: "USDC logo" });
    expect(usdcImages.length).toBeGreaterThanOrEqual(2);
    for (const image of usdcImages) {
      expect(image).toHaveAttribute("src", "/icons/usdc.svg");
    }

    expect(screen.getAllByText("PRVX").length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole("img", { name: "PRVX logo" })).toBeNull();

    fireEvent.click(screen.getByText("USD Coin"));
    expect(onSelect).toHaveBeenCalledWith(tokens[0]);
  });
});

describe("TokenPicker trust", () => {
  const verified: PickerToken = { chainId: 42161, chainName: "Arbitrum", ticker: "PEPE", name: "Pepe", address: "0x25d887Ce7a35172C62FeBFD67a1856F20FaEbB00", balance: "12.4M", balanceUSD: 120, trust: "verified" };
  const lookalike: PickerToken = { chainId: 42161, chainName: "Arbitrum", ticker: "PEPE", name: "Pepe", address: "0x9a1f000000000000000000000000000000003c7a", trust: "lookalike" };
  const usdc: PickerToken = { chainId: 42161, chainName: "Arbitrum", ticker: "USDC", name: "USD Coin", address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", trust: "verified" };

  it("shows the short address and balance on each row", () => {
    render(<TokenPicker open onClose={() => undefined} tokens={[verified]} onSelect={vi.fn()} showBalances />);
    expect(screen.getByText(/0x25d8…bB00/)).toBeInTheDocument();
    expect(screen.getByText("12.4M")).toBeInTheDocument();
    expect(screen.getByText("VERIFIED")).toBeInTheDocument();
  });

  it("labels a look-alike in muted text and asks once before selecting it, then selects it", () => {
    const onSelect = vi.fn();
    const onAcknowledge = vi.fn();
    render(<TokenPicker open onClose={() => undefined} tokens={[verified, lookalike]} onSelect={onSelect} onAcknowledge={onAcknowledge} acknowledged={new Set()} showBalances />);
    expect(screen.getByText("Look-alike")).toBeInTheDocument();
    fireEvent.click(screen.getByText(/0x9a1f…3c7a/));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText("Not on any list we track. Check the address before you trade.")).toBeInTheDocument();
    expect(screen.getByText(lookalike.address!)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use this token" }));
    expect(onAcknowledge).toHaveBeenCalledWith("42161:0x9a1f000000000000000000000000000000003c7a");
    expect(onSelect).toHaveBeenCalledWith(lookalike);
  });

  it("goes back to the list from the check step", () => {
    const onSelect = vi.fn();
    render(<TokenPicker open onClose={() => undefined} tokens={[lookalike]} onSelect={onSelect} acknowledged={new Set()} />);
    fireEvent.click(screen.getByText(/0x9a1f…3c7a/));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByText(/0x9a1f…3c7a/)).toBeInTheDocument();
  });

  it("selects an acknowledged unverified token directly", () => {
    const onSelect = vi.fn();
    render(<TokenPicker open onClose={() => undefined} tokens={[lookalike]} onSelect={onSelect} acknowledged={new Set(["42161:0x9a1f000000000000000000000000000000003c7a"])} />);
    fireEvent.click(screen.getByText(/0x9a1f…3c7a/));
    expect(onSelect).toHaveBeenCalledWith(lookalike);
  });

  it("marks the current side's token as selected", () => {
    render(<TokenPicker open onClose={() => undefined} tokens={[verified, usdc]} onSelect={vi.fn()} selected={verified.address!.toLowerCase()} />);
    const options = screen.getAllByRole("option");
    expect(options.find((o) => o.textContent?.includes("0x25d8"))).toHaveAttribute("aria-selected", "true");
    expect(options.find((o) => o.textContent?.includes("0xaf88"))).toHaveAttribute("aria-selected", "false");
  });

  it("shows Native instead of an address for the native token", () => {
    render(<TokenPicker open onClose={() => undefined} tokens={[{ chainId: 42161, chainName: "Arbitrum", ticker: "ETH", name: "Ether", isNative: true, trust: "verified" }]} onSelect={vi.fn()} selected="native" />);
    expect(screen.getByText(/Native/)).toBeInTheDocument();
    expect(screen.getByRole("option")).toHaveAttribute("aria-selected", "true");
  });
});

describe("TokenPicker import by address", () => {
  const usdc: PickerToken = { chainId: 42161, chainName: "Arbitrum", ticker: "USDC", name: "USD Coin", address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", trust: "verified" };
  const found: PickerToken = { chainId: 42161, chainName: "Arbitrum", ticker: "DOGE2", name: "Doge Two", address: "0x9a1f000000000000000000000000000000003c7a", trust: "unverified" };
  const search = (value: string) => fireEvent.change(screen.getByPlaceholderText(/paste address/), { target: { value } });

  it("looks up a pasted address that is not listed and selects it after the check", async () => {
    const onSelect = vi.fn();
    const onLookup = vi.fn().mockResolvedValue(found);
    render(<TokenPicker open onClose={() => undefined} tokens={[usdc]} onSelect={onSelect} onLookup={onLookup} />);
    search(` ${found.address} `);
    expect(screen.getByText("Looking up this address…")).toBeInTheDocument();
    fireEvent.click(await screen.findByText("DOGE2"));
    expect(onLookup).toHaveBeenCalledWith(found.address);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Use this token" }));
    expect(onSelect).toHaveBeenCalledWith(found);
  });

  it("does not look up listed addresses or ordinary searches", () => {
    const onLookup = vi.fn();
    render(<TokenPicker open onClose={() => undefined} tokens={[usdc]} onSelect={vi.fn()} onLookup={onLookup} />);
    search(usdc.address!.toLowerCase());
    search("doge");
    search("0x9a1f");
    expect(onLookup).not.toHaveBeenCalled();
  });

  it("says when the address holds no usable token", async () => {
    render(<TokenPicker open onClose={() => undefined} tokens={[usdc]} onSelect={vi.fn()} onLookup={vi.fn().mockResolvedValue(null)} />);
    search(found.address!);
    expect(await screen.findByText("No supported token at this address on this network.")).toBeInTheDocument();
  });

  it("offers a retry when the lookup fails", async () => {
    const onLookup = vi.fn().mockRejectedValueOnce(new Error("rpc down")).mockResolvedValueOnce(found);
    render(<TokenPicker open onClose={() => undefined} tokens={[usdc]} onSelect={vi.fn()} onLookup={onLookup} />);
    search(found.address!);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("DOGE2")).toBeInTheDocument();
  });

  it("ignores an older lookup that finishes after a newer one", async () => {
    let finishFirst: (t: PickerToken) => void = () => undefined;
    const other = { ...found, ticker: "OLD", address: "0x1111111111111111111111111111111111111111" };
    const onLookup = vi.fn((a: string) => (a === other.address ? new Promise<PickerToken>((r) => { finishFirst = r; }) : Promise.resolve(found)));
    render(<TokenPicker open onClose={() => undefined} tokens={[usdc]} onSelect={vi.fn()} onLookup={onLookup} />);
    search(other.address);
    search(found.address!);
    await screen.findByText("DOGE2");
    await act(async () => finishFirst(other));
    expect(screen.queryByText("OLD")).toBeNull();
    expect(screen.getByText("DOGE2")).toBeInTheDocument();
  });

  it("does not suggest pasting an address where lookup is unavailable", () => {
    render(<TokenPicker open onClose={() => undefined} tokens={[usdc]} onSelect={vi.fn()} />);
    search(found.address!);
    expect(screen.getByText("Try a different search.")).toBeInTheDocument();
  });
});
