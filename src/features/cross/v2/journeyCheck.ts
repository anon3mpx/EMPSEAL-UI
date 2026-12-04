// Local checks for a two-order journey (D04), before the wallet is asked and again before the second signature. The quote is two separate
// orders through an intermediate chain (or a destination swap tail on EVM via Empseal/DirectDex or on Solana via Jupiter):
// the first delivers to the user's own address, the second is built later from what actually arrived.
// Mirrors the parts of the SDK's verifyJourneyQuote (empx-core/server packages/core-types) a wallet prompt depends on; the server re-verifies.
import { assessmentProblems, checkPlan, type PlanCheck, type PlanCheckContext } from "./planCheck";
import { isAddress } from "viem";
import type { JourneyDetail, TwoHopQuote, WirePlan } from "./types";

export const TAIL_SWAP_RAILS: ReadonlySet<string> = new Set(["empseal", "jupiter", "direct-dex"]);
const eqAddr = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const sameAddrFor = (asset: string, a: unknown, b: string) => (asset.startsWith("eip155:") ? eqAddr(a, b) : a === b);

export interface TwoHopCheck {
  ok: boolean;
  problems: string[];
  /** Set exactly when ok. */
  hop1?: PlanCheck;
}

/** The whole two-hop quote: the journey names both plans, leg 1 pays the sender (or recipient on a swap tail) at the intermediate chain, leg 2 pays the requested recipient. */
export function checkTwoHop(
  q: TwoHopQuote | null | undefined,
  ctx: PlanCheckContext & { connectedEvmAddress?: string; connectedSolanaAddress?: string },
): TwoHopCheck {
  const problems: string[] = [];
  const bad = (m: string) => void problems.push(m);
  const j = q?.journey;
  const hop1 = q?.execution?.hop1?.plan;
  const hop2 = q?.execution?.hop2Preview?.plan;
  if (!q || !j || !hop1 || !hop2 || !q.via) return { ok: false, problems: ["the API returned no usable two-step route"] };

  if (j.mode !== "sequential_wallet") bad("the journey is not a two-order journey");
  if (!Array.isArray(j.hops) || j.hops.length !== 2) bad("the journey does not name exactly two orders");
  else {
    if (j.hops[0]!.planId !== hop1.id || j.hops[0]!.planHash !== hop1.hash) bad("the journey's first order is not this plan");
    if (j.hops[1]!.planId !== hop2.id || j.hops[1]!.planHash !== hop2.hash) bad("the journey's second order is not this plan");
  }
  if (!(j.expiresAt > ctx.now)) bad("the quote has expired; request a new quote");
  if (j.input?.amount !== ctx.amount || j.toAsset !== ctx.toAsset || !sameAddrFor(ctx.toAsset, j.recipient, ctx.recipient))
    bad("the journey does not describe the requested transfer");
  if (j.fees?.allIn?.withinCeiling === false || j.fees?.empx?.withinCap === false) bad("the journey's fees exceed the stated ceiling");
  problems.push(...assessmentProblems(j, true)); // a held-back leg is taken with the journey's label accepted at commit; the server re-judges both legs

  const swap = q.tail === "swap";
  const solanaTail = q.via.chain.startsWith("solana:");
  const hop1Rail = hop1.compiled?.rail ?? "";
  const hop2Rail = hop2.compiled?.rail ?? "";
  if (swap) {
    if (solanaTail) {
      if (!ctx.connectedSolanaAddress || ctx.connectedSolanaAddress !== ctx.recipient)
        bad("the destination swap requires the recipient's connected Solana wallet");
    } else if (!ctx.connectedEvmAddress || !isAddress(ctx.connectedEvmAddress) || !eqAddr(ctx.connectedEvmAddress, ctx.recipient)) {
      bad("the destination swap requires the recipient's connected EVM wallet");
    }
  }
  if (
    swap &&
    (q.via.chain !== ctx.toAsset.split("/")[0] ||
      q.via.chain !== q.via.asset.split("/")[0] ||
      !TAIL_SWAP_RAILS.has(hop2Rail) ||
      TAIL_SWAP_RAILS.has(hop1Rail) ||
      ctx.fromAsset.split("/")[0] === q.via.chain)
  )
    bad("the journey is not a transfer followed by a swap on the destination chain");
  if (!swap && TAIL_SWAP_RAILS.has(hop2Rail)) bad("the journey does not identify its destination swap");
  const hop2Sender = swap ? ctx.recipient : ctx.sender;

  // The first leg pays the wallet that will fund the second order.
  if (hop1.journey?.toAsset !== q.via.asset || (swap && hop1.delivers?.asset !== q.via.asset))
    bad("the first order does not deliver the intermediate asset");
  const leg1 = checkPlan(hop1, { ...ctx, toAsset: q.via.asset, recipient: hop2Sender });
  for (const p of leg1.problems) bad(`first order: ${p}`);

  // Leg 2 (preview): spends the intermediate asset and pays the requested recipient. Its amount is fixed only after leg 1 lands.
  if (hop2.journey?.from?.asset !== q.via.asset) bad("the second order does not spend the intermediate asset");
  const leg2 = checkPlan(hop2, {
    ...ctx,
    sender: hop2Sender,
    fromAsset: q.via.asset,
    amount: hop2.journey?.from?.amount ?? "",
    allowHeldBack: false,
    allowPreview: swap && solanaTail,
  });
  for (const p of leg2.problems) bad(`second order: ${p}`);

  return problems.length ? { ok: false, problems } : { ok: true, problems: [], hop1: leg1 };
}

/** The second order the server built after leg 1 landed: it must spend exactly what was received and pay the requested recipient. */
export function checkSecondOrder(
  d: JourneyDetail,
  want: { toAsset: string; recipient: string; sender: string; now: number; tail?: "swap"; viaAsset?: string },
): PlanCheck {
  const plan: WirePlan | undefined = d.next?.execution?.plan;
  const received = d.view.received;
  if (!plan) return { ok: false, problems: ["the journey has no order waiting for a signature"] };
  if (!received) return { ok: false, problems: ["the journey does not say what the first order delivered"] };
  if ((want.tail === "swap") !== TAIL_SWAP_RAILS.has(plan.compiled?.rail ?? ""))
    return { ok: false, problems: ["the second order does not match the committed journey type"] };
  if (want.tail === "swap" && (received.asset !== want.viaAsset || received.chain !== want.toAsset.split("/")[0]))
    return { ok: false, problems: ["the received asset does not match the committed swap"] };
  const r = checkPlan(plan, { fromAsset: received.asset, amount: received.amount, toAsset: want.toAsset, sender: want.sender, recipient: want.recipient, now: want.now });
  return r.ok ? r : { ...r, problems: r.problems.map((p) => `second order: ${p}`) };
}
