import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { encodeFunctionData, parseAbi } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createCrossV2Client, type CrossV2Client } from "./client";
import CrossV2JourneyPanel from "./CrossV2JourneyPanel";
import V2OffersFooter from "./V2OffersFooter";
import { EMPX_DEPLOYMENTS } from "./deployments";
import { checkTwoHop } from "./journeyCheck";
import { planHashOf } from "./planCheck";
import type { JourneyDetail, TwoHopQuote, WireStep } from "./types";
import { useV2TwoHopFlow } from "./useV2TwoHopFlow";
import { FROM_ASSET, makeOffer, RECIPIENT, SENDER } from "./v2Fixtures";

const btc = "bip122:000000000019d6689c085ae165831e93/slip44:0";
const source = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
const chain = "eip155:8453";
const final = `${chain}/slip44:60`;
const deploy = EMPX_DEPLOYMENTS[8453]!;
const quoteInput = { fromAsset: btc, toAsset: final, sender: source, recipient: RECIPIENT, amount: "100000", decimals: 8, maxTier: 3 as const };
const ticker = (asset: string) => asset === FROM_ASSET ? "USDC" : asset === final ? "ETH" : "BTC";
const errorText = (e: unknown) => String(e);
const base = () => ({ expiresAt: Math.floor(Date.now() / 1000) + 600, readiness: "executable" } as const);

function fixture() {
  const terms = base();
  const input = { asset: btc, amount: quoteInput.amount, decimals: 8 };
  const via = { asset: FROM_ASSET, amount: "990000", decimals: 6 };
  const output = { asset: final, amount: "1000", decimals: 18 };
  const minimum = { ...output, amount: "980" };
  const hop1 = makeOffer({ plan: {
    ...terms, id: "hop-1", journey: { from: input, toAsset: via.asset, recipient: RECIPIENT }, compiled: { rail: "thorchain", shape: "B" },
    amounts: { quoted: via, minimum: null }, delivers: { asset: via.asset, isRequested: true, minAmount: null },
    guarantee: { tier: 2, assumptions: [], settlementGuarantee: "none", output: "estimate_only" },
    verify: { allowedTargets: [], allowedSpenders: [], expectedRecipient: RECIPIENT },
    steps: [{ ...terms, id: "deposit", type: "deposit", walletMode: "external-wallet", dependsOn: [], chain: btc.split("/")[0]!, address: source, asset: btc, amount: input.amount, memo: "=:BASE.USDC" }],
  } }).execution.plan;
  const steps: WireStep[] = [
    { ...terms, walletMode: "evm-signer", chain, id: "source-approve", type: "approve", token: via.asset, spender: deploy.aggregator, amount: via.amount, dependsOn: [] },
    { ...terms, walletMode: "evm-signer", chain, id: "source-swap", type: "tx", to: deploy.aggregator, value: "0", dependsOn: ["source-approve"], data: encodeFunctionData({
      abi: parseAbi(["function swapNoSplitToETH((uint256 amountIn,uint256 amountOut,address[] path,address[] adapters),address,uint256)"]),
      args: [{ amountIn: BigInt(via.amount), amountOut: BigInt(minimum.amount), path: [via.asset.split(":").at(-1) as `0x${string}`, deploy.wrappedNative as `0x${string}`], adapters: [SENDER] }, RECIPIENT, 0n],
    }) },
  ];
  const hop2 = makeOffer({ plan: {
    ...terms, id: "hop-2", journey: { from: via, toAsset: final, recipient: RECIPIENT, sender: RECIPIENT }, compiled: { rail: "empseal", shape: "C" },
    amounts: { quoted: output, minimum }, delivers: { asset: final, isRequested: true, minAmount: minimum.amount },
    verify: { allowedTargets: [deploy.aggregator], allowedSpenders: [deploy.aggregator], expectedRecipient: RECIPIENT },
    fees: { maxTotalBps: 0, breakdown: [] },
    valueLegs: [{ leg: "source_swap", input: via, output }], steps,
  } }).execution.plan;
  const q: TwoHopQuote & { tail: "swap" } = { kind: "two_hop", tail: "swap", via: { chain, asset: via.asset }, execution: { hop1: { plan: hop1 }, hop2Preview: { plan: hop2 } }, journey: {
    ...makeOffer().journey, ...terms, mode: "sequential_wallet", input, toAsset: final, recipient: RECIPIENT, expectedOutput: output, minimumOutput: minimum,
    hops: [hop1, hop2].map((p, i) => ({ order: i + 1, planId: p.id, planHash: p.hash, rail: p.compiled.rail, expiresAt: p.expiresAt })),
  } };
  const detail: JourneyDetail = { view: { journeyId: "journey-1", state: "hop2_ready_to_sign", funds: "with_user_at_intermediate", nextAction: "sign_hop2", hop1: { intentId: "i1", status: "delivered" }, hop2: { intentId: "i2", status: "created", kind: "swap" }, received: { ...via, chain } }, journey: q.journey, next: { intentId: "i2", execution: { plan: hop2 } } };
  return { q, detail, hop2 };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("destination swap tail", () => {
  it("sends recipientIsOwnWallet only when the recipient equals the connected EVM address", async () => {
    const { q } = fixture();
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify(q)));
    const client = createCrossV2Client({ fetchImpl });
    expect(await client.journeyQuote({ ...quoteInput, connectedEvmAddress: RECIPIENT })).toMatchObject({ tail: "swap" });
    await client.journeyQuote({ ...quoteInput, connectedEvmAddress: SENDER });
    await client.journeyQuote({ ...quoteInput, connectedEvmAddress: undefined });
    const bodies = fetchImpl.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(bodies[0]).toMatchObject({ sender: source, recipientIsOwnWallet: true, connectedEvmAddress: RECIPIENT });
    for (const body of bodies.slice(1)) {
      expect(body).not.toHaveProperty("recipientIsOwnWallet");
      expect(body).not.toHaveProperty("connectedEvmAddress");
    }
    await client.commitJourney(q, source, "key");
    expect(JSON.parse(String(fetchImpl.mock.calls[3]![1]?.body))).toMatchObject({ sender: source, tail: "swap" });
  });

  it("shows the two-step copy for a swap tail", () => {
    const { q } = fixture();
    render(<V2OffersFooter twoHop={{ quote: q, check: { ok: true, problems: [] }, journey: q.journey, viaChain: chain, viaAsset: FROM_ASSET }}
      substitutes={[]} selectedPlanId={null} twoHopSelected={false} onPickTwoHop={() => {}} ticker={ticker} onPick={() => {}} />);
    expect(screen.getByText("Two steps: THORChain delivers USDC to your wallet on Base, then you sign a swap to ETH.")).toBeTruthy();
  });

  it("asks the EVM wallet to sign the second order on the destination chain", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, data: string) => saved.set(key, data) });
    const { q, detail, hop2 } = fixture();
    const commitJourney = vi.fn(async () => ({ journeyId: detail.view.journeyId, hop1IntentId: "i1", replayed: false }));
    const sendTransaction = vi.fn(async () => ({ hash: `0x${"a".repeat(64)}` }));
    const ensureChain = vi.fn(async (_chainId: number) => undefined);
    const reportStep = vi.fn(async (_intent: string, _step: string) => ({ accepted: true, remaining: [] }));
    const client = { commitJourney, journey: async () => detail, reportStep } as unknown as CrossV2Client;
    const wallet = { address: RECIPIENT, sendTransaction, ensureChain, allowance: async () => 0n, signTypedData: vi.fn() };
    const req = { ...quoteInput, connectedEvmAddress: RECIPIENT, now: Math.floor(Date.now() / 1000) };
    const check = checkTwoHop(q, req);
    expect(check.problems).toEqual([]);
    expect(checkTwoHop(q, { ...req, connectedEvmAddress: SENDER }).ok).toBe(false);
    const t = { quote: q, check, journey: q.journey, viaAsset: FROM_ASSET, viaChain: chain };
    const mounted = renderHook(() => useV2TwoHopFlow(client, source, wallet, errorText));
    await act(async () => { expect(await mounted.result.current.start(t, req, () => {})).toBeNull(); });
    expect(commitJourney).toHaveBeenCalledWith(q, source, expect.any(String), undefined, undefined);
    expect(mounted.result.current.stored?.deposit?.instruction.memo).toBe("=:BASE.USDC");
    mounted.unmount();
    // Reload without the pasted BTC address; the connected destination wallet restores the journey.
    const { result, rerender } = renderHook(({ address }) => useV2TwoHopFlow(client, undefined, { ...wallet, address }, errorText), { initialProps: { address: RECIPIENT } });
    expect(sendTransaction).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.j.detail?.view.nextAction).toBe("sign_hop2"));
    rerender({ address: SENDER });
    await act(() => result.current.j.signNext());
    expect(sendTransaction).not.toHaveBeenCalled();
    rerender({ address: RECIPIENT });
    const changed = { ...hop2, steps: hop2.steps.map((s) => s.type === "approve" ? { ...s, spender: SENDER } : s), verify: { ...hop2.verify, allowedSpenders: [SENDER] } };
    changed.hash = planHashOf(changed);
    detail.next!.execution.plan = changed;
    await act(() => result.current.j.signNext());
    expect(sendTransaction).not.toHaveBeenCalled();
    detail.next!.execution.plan = hop2;
    render(<CrossV2JourneyPanel journeyId={detail.view.journeyId} fromChain={btc.split("/")[0]!} viaChain={chain} toChain={chain} ticker={ticker} onDone={() => {}}
      tail="swap" j={result.current.j} />);
    fireEvent.click(screen.getByRole("button", { name: "Sign the swap on Base" }));
    await waitFor(() => expect(reportStep).toHaveBeenCalledTimes(2));
    expect(ensureChain.mock.calls).toEqual([[8453], [8453]]);
    expect(reportStep.mock.calls.map(([, step]) => step)).toEqual(["source-approve", "source-swap"]);
    const swap = hop2.steps[1] as Extract<WireStep, { type: "tx" }>;
    expect(sendTransaction).toHaveBeenLastCalledWith({ chainId: 8453, to: deploy.aggregator, data: swap.data, value: 0n });
  });

  it("shows the blocked copy for a native delivery", () => {
    const { detail } = fixture();
    detail.view = { ...detail.view, received: undefined, hop2: null, state: "needs_review", nextAction: "review", reason: "the first leg delivered, but the amount is not net-verified; the second leg does not advance automatically" };
    detail.next = null;
    render(<CrossV2JourneyPanel journeyId={detail.view.journeyId} fromChain={btc.split("/")[0]!} viaChain={chain} toChain={chain} ticker={ticker} onDone={() => {}}
      tail="swap" j={{ detail, busy: false, stepNote: null, error: null, newTerms: null, signNext: vi.fn(), fetchNewTerms: vi.fn(), acceptNewTerms: vi.fn() }} />);
    expect(screen.getByText("THORChain delivered native ETH; it stays in your wallet. Swap it yourself or keep it.")).toBeTruthy();
    expect(screen.getByText("blocked")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /sign.*swap/i })).toBeNull();
  });
});
