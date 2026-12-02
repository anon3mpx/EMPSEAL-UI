// A provider plan may first swap the input into the rail's token in the user's own wallet (server: runtime/src/providerRails/sourceSwap.ts).
// The page accepts that swap only on EMPX's published aggregator, as one swapNoSplit that spends exactly the input, pays the connected
// wallet, and ends in the token the plan then approves and bridges. Anything else is refused before the wallet is asked.
import { decodeFunctionData, parseAbi } from "viem";
import { EMPX_DEPLOYMENTS } from "./deployments";
import type { WirePlan, WireStep } from "./types";

const SWAP_ABI = parseAbi([
  "function swapNoSplit((uint256 amountIn, uint256 amountOut, address[] path, address[] adapters) _trade, address _to, uint256 _fee)",
  "function swapNoSplitToETH((uint256 amountIn, uint256 amountOut, address[] path, address[] adapters) _trade, address _to, uint256 _fee)",
]);
const eq = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

export interface SourceSwap {
  stepId: string;
  /** CAIP-19 of the token the swap delivers (the rail's token). */
  outputAsset: string;
  /** The swap's signed minimum output: the most a later approval of `outputAsset` may cover. */
  minimum: bigint;
}

/** The plan's source swap, or null when it has none. Problems go to `bad`; a malformed swap also returns null. */
export function sourceSwapOf(
  plan: WirePlan,
  ctx: { srcId: number; srcChain: string; input: bigint | null; fromAsset: string; sender: string },
  bad: (m: string) => void,
): SourceSwap | null {
  const agg = EMPX_DEPLOYMENTS[ctx.srcId]?.aggregator;
  const leg = plan.valueLegs?.find((l) => l.leg === "source_swap");
  const calls = (plan.steps as WireStep[]).filter(
    (s): s is Extract<WireStep, { type: "tx" }> => s.type === "tx" && s.walletMode !== "server" && agg !== undefined && eq(s.to, agg),
  );
  if (!leg && calls.length === 0) return null;
  if (!leg || calls.length !== 1) {
    bad("the plan's source swap is not one swap on EMPX's aggregator");
    return null;
  }
  const s = calls[0]!;
  const out = leg.output?.asset;
  if (leg.input?.asset !== ctx.fromAsset) bad("the source swap does not start from the asset being sent");
  if (typeof out !== "string" || (!out.startsWith(`${ctx.srcChain}/erc20:`) && out !== `${ctx.srcChain}/slip44:60`)) {
    bad("the source swap does not deliver a token on the source chain");
    return null;
  }
  let decoded;
  try {
    decoded = decodeFunctionData({ abi: SWAP_ABI, data: s.data as `0x${string}` });
  } catch {
    bad(`transaction ${s.id} is not an aggregator swap`);
    return null;
  }
  const [trade, to, fee] = decoded.args;
  if (!eq(to, ctx.sender)) bad(`swap ${s.id} pays someone other than the connected wallet`);
  if (ctx.input !== null && trade.amountIn !== ctx.input) bad(`swap ${s.id} does not spend exactly the amount being sent`);
  if (trade.amountOut <= 0n) bad(`swap ${s.id} has no minimum output`);
  const native = decoded.functionName === "swapNoSplitToETH";
  const end = native && out === `${ctx.srcChain}/slip44:60` ? EMPX_DEPLOYMENTS[ctx.srcId]?.wrappedNative
    : !native ? out.split("/erc20:")[1] : undefined;
  if (!eq(trade.path.at(-1), end))
    bad(`swap ${s.id} does not end in the token the plan ${plan.compiled.rail === "empseal" ? "delivers" : "bridges"}`);
  if (plan.compiled.rail === "empseal") {
    const [approve, call] = plan.steps;
    const token = ctx.fromAsset.split("/erc20:")[1];
    const minimum = plan.amounts.minimum?.amount;
    if (!token || out !== plan.journey.toAsset || plan.delivers.asset !== out || plan.amounts.minimum?.asset !== out ||
        minimum !== trade.amountOut.toString() ||
        !eq(trade.path[0], token) || trade.path.length < 2 || trade.adapters.length !== trade.path.length - 1 ||
        fee !== BigInt(Number.isInteger(plan.fees.maxTotalBps) ? plan.fees.maxTotalBps : -1) ||
        !eq(plan.journey.sender, ctx.sender) || !eq(plan.journey.recipient, ctx.sender) ||
        plan.steps.length !== 2 || approve?.type !== "approve" || approve.id !== "source-approve" ||
        approve.readiness !== "executable" || approve.walletMode !== "evm-signer" || !eq(approve.spender, agg) ||
        approve.token !== ctx.fromAsset || approve.amount !== plan.journey.from.amount || approve.dependsOn?.length !== 0 ||
        call !== s || s.id !== "source-swap" || s.readiness !== "executable" || s.walletMode !== "evm-signer" ||
        s.dependsOn?.length !== 1 || s.dependsOn[0] !== approve.id)
      bad("the destination swap is not the committed approval and swap on EMPX's aggregator");
  }
  if (s.value !== "0") bad(`swap ${s.id} sends native value`);
  return { stepId: s.id, outputAsset: out, minimum: trade.amountOut };
}
