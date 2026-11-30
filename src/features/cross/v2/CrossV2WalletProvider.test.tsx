import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type * as WagmiModule from "wagmi";
import CrossV2WalletProvider from "./CrossV2WalletProvider";
import { useCrossWallets } from "./useCrossWallets";
import { NON_EVM_CHAIN_IDS as IDS } from "@/lib/wallet/chainKind";

type Namespace = "solana" | "eip155";
const SOL = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const EVM = "0x1111111111111111111111111111111111111111";
const kit = vi.hoisted(() => {
  let open = false;
  const accounts = new Map<string, object>();
  const providers = new Map<string, unknown>();
  const listeners = new Set<() => void>();
  const events = new Set<(e: { data: object }) => void>();
  const notify = () => listeners.forEach((fn) => fn());
  const setOpen = (next: boolean) => { open = next; notify(); };
  const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
  return {
    setOpen, accounts, providers, notify,
    event: (data: object) => events.forEach((fn) => fn({ data })),
    open: vi.fn(async () => { setOpen(true); }),
    close: async () => setOpen(false),
    switchNetwork: vi.fn(),
    getState: () => ({ open, initialized: true }),
    getAccount: (ns: string) => accounts.get(ns) ?? { isConnected: false },
    getProvider: (ns: string) => providers.get(ns),
    getWalletInfo: () => ({ name: "Fixture wallet" }),
    subscribeAccount: subscribe, subscribeProviders: subscribe, subscribeState: subscribe,
    subscribeEvents: (fn: (e: { data: object }) => void) => { events.add(fn); return () => { events.delete(fn); }; },
  };
});
vi.mock("@reown/appkit/react", () => ({ createAppKit: () => kit }));
vi.mock("@reown/appkit/networks", () => ({ solana: { id: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", chainNamespace: "solana", caipNetworkId: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" } }));
vi.mock("@reown/appkit-adapter-wagmi", () => ({ WagmiAdapter: class { wagmiConfig = {}; } }));
vi.mock("@reown/appkit-adapter-solana", () => ({ SolanaAdapter: class {} }));
vi.mock("../../../Wagmi/walletConnectProjectId", () => ({ walletConnectProjectId: "1".repeat(32) }));
const wagmiRenders = vi.hoisted(() => ({ count: 0 }));
// wagmi's Hydrate calls reconnect() on every render of a non-SSR WagmiProvider, so it must not re-render on session changes.
vi.mock("wagmi", async (original) => ({ ...(await original<typeof WagmiModule>()), WagmiProvider: ({ children }: { children: ReactNode }) => { wagmiRenders.count += 1; return children; } }));
vi.mock("../../../design-system/hooks/useWalletConnection", () => ({ useWalletConnection: () => ({
  walletState: { status: "disconnected" }, walletOptions: [], supportedChainIds: [8453, 42161],
}) }));

function account(namespace: Namespace, address: string, chain: string) {
  kit.accounts.set(namespace, { isConnected: true, address, caipAddress: `${chain}:${address}`, status: "connected" });
  kit.notify();
}
const wrapper = ({ children }: { children: ReactNode }) => <CrossV2WalletProvider>{children}</CrossV2WalletProvider>;
function flow() { return renderHook(() => useCrossWallets(8453, IDS.SOL), { wrapper }); }
beforeEach(() => { kit.accounts.clear(); kit.providers.clear(); kit.setOpen(false); kit.open.mockClear(); kit.switchNetwork.mockReset(); });
afterEach(cleanup);

it("AppKit session changes never re-render the WagmiProvider (each render would call reconnect)", async () => {
  const { result } = flow();
  const before = wagmiRenders.count;
  await act(async () => { account("eip155", EVM, "eip155:8453"); });
  await act(async () => { kit.notify(); kit.notify(); });
  await act(async () => { kit.accounts.delete("eip155"); kit.notify(); });
  await act(async () => { account("eip155", EVM, "eip155:8453"); });
  expect(result.current.sourceAddress).toBe(EVM);
  expect(wagmiRenders.count).toBe(before);
});

it("an unchanged AppKit snapshot does not re-render the flow", async () => {
  let renders = 0;
  renderHook(() => { renders += 1; return useCrossWallets(8453, IDS.SOL); }, { wrapper });
  await act(async () => { account("eip155", EVM, "eip155:8453"); });
  const settled = renders;
  await act(async () => { kit.notify(); kit.notify(); kit.notify(); });
  expect(renders).toBe(settled);
});

it("source and destination requests open the correct chain namespace", async () => {
  const { result } = flow();
  let pending!: Promise<string>;
  act(() => { pending = result.current.connect("source"); });
  await waitFor(() => expect(kit.open).toHaveBeenCalledWith({ view: "Connect", namespace: "eip155" }));
  await act(async () => { account("eip155", EVM, "eip155:8453"); expect(await pending).toBe("connected"); });
  expect(result.current.sourceAddress).toBe(EVM);
  act(() => { pending = result.current.connect("destination"); });
  await waitFor(() => expect(kit.open).toHaveBeenLastCalledWith({ view: "Connect", namespace: "solana" }));
  await act(async () => { account("solana", SOL, MAINNET); expect(await pending).toBe("connected"); });
  expect(result.current.sourceAddress).toBe(EVM);
  expect(result.current.recipient).toBe(SOL);
});

it("waits for the requested EVM chain before resolving a wallet connected on another chain", async () => {
  const { result } = flow();
  let finishSwitch!: () => void;
  kit.switchNetwork.mockImplementation(() => new Promise<void>((resolve) => { finishSwitch = resolve; }));
  let pending!: Promise<string>, complete = false;
  act(() => { pending = result.current.connect("source").then((outcome) => { complete = true; return outcome; }); });
  await act(async () => { account("eip155", EVM, "eip155:42161"); });
  expect(kit.switchNetwork).toHaveBeenCalledWith(expect.objectContaining({ id: 8453 }), { throwOnFailure: true });
  expect(complete).toBe(false);
  await act(async () => {
    account("eip155", EVM, "eip155:8453");
    finishSwitch();
    expect(await pending).toBe("connected");
  });
});

it("failure is visible and rejection leaves the flow ready to retry", async () => {
  const { result } = flow();
  let pending!: Promise<string>;
  act(() => { pending = result.current.connect("destination"); });
  await act(async () => { kit.event({ event: "CONNECT_ERROR", properties: { message: "Wallet bridge unavailable" } }); expect(await pending).toBe("failed"); });
  expect(result.current.error).toMatch(/Wallet bridge unavailable/);
  act(() => { pending = result.current.connect("destination"); });
  await act(async () => { kit.setOpen(false); expect(await pending).toBe("rejected"); });
  expect(result.current.error).toBeUndefined();
  act(() => { pending = result.current.connect("destination"); });
  await act(async () => { kit.event({ event: "USER_REJECTED", properties: { message: "Request declined" } }); expect(await pending).toBe("rejected"); });
  expect(result.current.error).toBeUndefined();
  act(() => { pending = result.current.connect("destination"); });
  await act(async () => { account("solana", SOL, MAINNET); expect(await pending).toBe("connected"); });
});

it("only a valid account for the requested chain completes the connection", async () => {
  const { result } = flow();
  let complete = false;
  let pending!: Promise<string>;
  act(() => { pending = result.current.connect("destination").then((outcome) => { complete = true; return outcome; }); });
  await act(async () => {
    account("eip155", EVM, "eip155:8453");
    account("solana", SOL, "solana:devnet");
    account("solana", "not-a-public-key", MAINNET);
  });
  expect(complete).toBe(false);
  expect(result.current.destination).toBeUndefined();
  await act(async () => { account("solana", SOL, MAINNET); expect(await pending).toBe("connected"); });
  expect(result.current.destination?.address).toBe(SOL);
});

it("restores a valid session without reopening the picker", () => {
  account("solana", SOL, MAINNET);
  const { result } = flow();
  expect(result.current.recipient).toBe(SOL);
  expect(kit.open).not.toHaveBeenCalled();
});
