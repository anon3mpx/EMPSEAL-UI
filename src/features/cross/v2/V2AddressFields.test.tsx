import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NON_EVM_CHAIN_IDS as IDS } from "@/lib/wallet/chainKind";
import V2AddressFields from "./V2AddressFields";
import type { CrossAddressState } from "./useCrossWallets";

const noWallet = {
  recipientManual: "", setManual: vi.fn(), canConnect: () => false, connect: vi.fn(), useConnectedRecipient: vi.fn(),
} as unknown as CrossAddressState;

describe("V2AddressFields", () => {
  it("folds the recipient behind 'Send to another address' for EVM to EVM before a wallet connects", () => {
    render(<V2AddressFields fromChain={{ id: 8453, name: "Base" }} toChain={{ id: 42161, name: "Arbitrum" }} wallets={noWallet} />);
    expect(screen.getByText("Send to another address")).toBeTruthy();
    expect(screen.queryByText(/required/i)).toBeNull();
  });

  it("offers no second wallet connect when both chains are EVM: one wallet signs and receives", () => {
    const canConnect = { ...noWallet, canConnect: () => true } as unknown as CrossAddressState;
    render(<V2AddressFields fromChain={{ id: 8453, name: "Base" }} toChain={{ id: 42161, name: "Arbitrum" }} wallets={canConnect} />);
    fireEvent.click(screen.getByText("Send to another address"));
    expect(screen.getByText(/Recipient \(defaults to your wallet\)/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Connect Arbitrum wallet/i })).toBeNull();
  });

  it("offers the destination wallet connect when the destination is another family", () => {
    const canConnect = { ...noWallet, canConnect: () => true } as unknown as CrossAddressState;
    render(<V2AddressFields fromChain={{ id: 8453, name: "Base" }} toChain={{ id: IDS.SOL, name: "Solana" }} wallets={canConnect} />);
    expect(screen.getByRole("button", { name: /Connect Solana wallet/i })).toBeTruthy();
  });

  it("keeps the required recipient field for a cross-family route", () => {
    render(<V2AddressFields fromChain={{ id: 8453, name: "Base" }} toChain={{ id: IDS.SOL, name: "Solana" }} wallets={noWallet} />);
    expect(screen.getAllByText(/Recipient on Solana \(required\)/).length).toBeGreaterThan(0);
  });
});
