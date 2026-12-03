import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { WalletOption } from "../../../design-system/components/WalletModal";
import CrossV2Flow from "./CrossV2Flow";
import { useCrossWallets } from "./useCrossWallets";
import { NON_EVM_CHAIN_IDS as IDS } from "@/lib/wallet/chainKind";
import { getV2Chain } from "../../../design-system/data/v2ChainView";

const EVM = "0x1111111111111111111111111111111111111111";
const SOL = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const SOL2 = "AKnL4NNf3DGWZJS6cPknBuEGnVsV4A4m5tgebLHaRSZ9";
const ATOM = "cosmos1skjwj5whet0lpe65qaq4rpq03hjxlwd9nf39lk";
const mocks = vi.hoisted(() => ({ quote: vi.fn(), from: 99, to: 8453 }));
vi.mock("./client", () => ({ createCrossV2Client: () => ({ journeyQuote: mocks.quote, solanaBalance: async () => ({ amount: "0", decimals: null }) }) }));
vi.mock("wagmi", () => ({ useBalance: () => ({}), usePublicClient: () => undefined }));
vi.mock("../../../design-system/hooks/useWalletConnection", () => ({ useWalletConnection: () => ({ walletState: { status: "connected", address: EVM, chain: { id: 8453 } }, walletOptions: [] }) }));
vi.mock("../../../design-system/hooks/useAccountSnapshot", () => ({ useAccountSnapshot: () => ({}) }));
vi.mock("../../../design-system/hooks/useV2Balances", () => ({ useV2Balances: () => ({}) }));
vi.mock("../../../design-system/hooks/useUnifiedPrice", () => ({ useUnifiedPrice: () => null }));
vi.mock("./useV2WalletPort", () => ({ useV2WalletPort: () => null }));
vi.mock("./useV2Intent", () => ({ useV2Intent: () => ({ history: [] }), claimTx: () => null }));
vi.mock("./useV2TwoHopFlow", () => ({ useV2TwoHopFlow: () => ({}) }));
vi.mock("./useV2Corridors", () => ({ useV2Corridors: () => ({ sources: [getV2Chain(mocks.from)], destinationsFor: () => [getV2Chain(mocks.to)] }) }));
vi.mock("../../../design-system/EmpxCrossWidget", () => ({ default: (p: { destinationSlot: ReactNode; onSwap: () => void }) => <>{p.destinationSlot}<button onClick={p.onSwap}>Open review</button></> }));
vi.mock("../../../design-system/components", () => {
  const empty = () => null;
  return {
    DappNavbar: ({ controls }: { controls: ReactNode }) => controls,
    WalletButton: ({ address, connected, onConnect }: { address?: string; connected: boolean; onConnect: () => void }) => <><output aria-label="Header account">{address}</output>{!connected && <button onClick={onConnect}>Open wallets</button>}</>,
    WalletModal: ({ open, wallets, onSelect }: { open: boolean; wallets: WalletOption[]; onSelect: (w: WalletOption) => void }) => open && wallets.map((w) => <button key={w.id} onClick={() => onSelect(w)}>{w.name}</button>),
    ConfirmTradeModal: ({ open }: { open: boolean }) => open && <div role="dialog">Review</div>,
    DappFooter: empty, AccountModal: empty, NetworkSelector: empty, RouteSheet: empty, ChainLogo: empty, TokenLogo: empty,
    ChainPicker: empty, TokenPicker: empty, Toaster: empty, useIsMobile: () => false, toast: { error: vi.fn(), info: vi.fn() },
  };
});

function phantom(initial?: string) {
  let address = initial;
  let changed: (() => void) | undefined;
  const provider = {
    get publicKey() { return address ? { toString: () => address! } : null; },
    connect: vi.fn(async (options?: { onlyIfTrusted?: boolean }) => {
      if (options?.onlyIfTrusted && !address) throw Object.assign(new Error("Not trusted"), { code: 4001 });
      address ??= SOL;
      return { publicKey: provider.publicKey };
    }),
    signTransaction: vi.fn(),
    on: (event: string, cb: () => void) => { if (event === "accountChanged") changed = cb; },
    removeListener: vi.fn(),
  };
  vi.stubGlobal("phantom", { solana: provider });
  return (next: string) => { address = next; changed?.(); };
}
function keplr() {
  const enable = vi.fn(async () => {});
  vi.stubGlobal("keplr", { enable, getKey: async () => ({ bech32Address: ATOM, pubKey: new Uint8Array(33) }) });
  return enable;
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); mocks.quote.mockReset(); mocks.from = IDS.SOL; mocks.to = 8453; });

it("a Phantom connected in the modal becomes the Solana source", async () => {
  phantom();
  render(<CrossV2Flow />);
  fireEvent.click(screen.getByRole("button", { name: "Open wallets" }));
  fireEvent.click(await screen.findByRole("button", { name: "Phantom" }));
  expect(await screen.findByText(`Solana sender: ${SOL}`)).toBeTruthy();
});

it("a Keplr connected in the native picker becomes the ATOM destination on an EVM → ATOM pair", async () => {
  const enable = keplr();
  mocks.from = 8453;
  mocks.to = IDS.COSMOS;
  render(<CrossV2Flow />);
  fireEvent.click(screen.getByRole("button", { name: `Connect ${getV2Chain(IDS.COSMOS).name} wallet` }));
  fireEvent.click(await screen.findByRole("button", { name: "Keplr" }));
  await waitFor(() => expect((document.getElementById("cross-v2-recipient") as HTMLInputElement).value).toBe(ATOM));
  expect(enable).toHaveBeenCalledWith("cosmoshub-4");
  expect(screen.getByLabelText("Header account").textContent).toBe(EVM);
});

it("the header and form show the same Solana signer while the EVM connection remains available", async () => {
  phantom(SOL);
  mocks.quote.mockResolvedValue({ kind: "none", quote: { plans: [] } });
  render(<CrossV2Flow />);
  expect(screen.getByLabelText("Header account").textContent).toBe(SOL);
  expect(screen.getByText(`Solana sender: ${SOL}`)).toBeTruthy();
  await waitFor(() => expect(mocks.quote.mock.calls.at(-1)?.[0]).toMatchObject({ sender: SOL, recipient: EVM }));
});

it("an account change refreshes the quote and invalidates stale review", async () => {
  const change = phantom(SOL);
  mocks.quote.mockResolvedValue({ kind: "none", quote: { plans: [] } });
  render(<CrossV2Flow />);
  await waitFor(() => expect(mocks.quote.mock.calls.at(-1)?.[0].sender).toBe(SOL));
  fireEvent.click(screen.getByRole("button", { name: "Open review" }));
  expect(screen.getByRole("dialog")).toBeTruthy();
  act(() => change(SOL2));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(mocks.quote.mock.calls.at(-1)?.[0].sender).toBe(SOL2));
});

it("a pasted recipient survives a destination wallet connection until the user selects it", async () => {
  phantom();
  const { result } = renderHook(() => useCrossWallets(8453, IDS.SOL));
  act(() => result.current.setManual("destination", SOL2));
  await act(async () => { await result.current.connect("destination", "native:solana:phantom"); });
  expect(result.current.destination?.address).toBe(SOL);
  expect(result.current.recipient).toBe(SOL2);
  act(() => result.current.useConnectedRecipient());
  expect(result.current.recipient).toBe(SOL);
});
