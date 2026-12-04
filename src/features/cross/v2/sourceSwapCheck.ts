// A provider plan (or standalone swap) may swap the input in the user's own wallet on EMPX's published aggregator
// (`swapNoSplit`, `swapNoSplitToETH`, `swapNoSplitFromETH`) or on a pinned Uniswap Universal Router V2/V3/V4
// (`direct-dex`, e.g. on Ethereum mainnet / Unichain where no EMPX aggregator is deployed).
// Anything outside the pinned routers or reviewed calldata shapes is refused before the wallet is asked.
import { decodeAbiParameters, decodeFunctionData, parseAbi, parseAbiParameters } from "viem";
import { DIRECT_DEX_ROUTERS, EMPX_AGGREGATORS, EMPX_DEPLOYMENTS, PERMIT2_ADDRESS, WRAPPED_NATIVE } from "./deployments";
import type { WirePlan, WireStep } from "./types";

const SWAP_ABI = parseAbi([
  "function swapNoSplit((uint256 amountIn, uint256 amountOut, address[] path, address[] adapters) _trade, address _to, uint256 _fee)",
  "function swapNoSplitToETH((uint256 amountIn, uint256 amountOut, address[] path, address[] adapters) _trade, address _to, uint256 _fee)",
  "function swapNoSplitFromETH((uint256 amountIn, uint256 amountOut, address[] path, address[] adapters) _trade, address _to, uint256 _fee) payable",
]);

const UNIVERSAL_ROUTER_ABI = parseAbi([
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
]);
const PERMIT2_APPROVE_ABI = parseAbi([
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
]);

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const UR_ADDRESS_THIS = "0x0000000000000000000000000000000000000002";
const DIRECT_DEX_MAX_FEE_BPS = 250n;

const UR_CMD = {
  V3_SWAP_EXACT_IN: 0x00,
  SWEEP: 0x04,
  PAY_PORTION: 0x06,
  V2_SWAP_EXACT_IN: 0x08,
  WRAP_ETH: 0x0b,
  UNWRAP_WETH: 0x0c,
  V4_SWAP: 0x10,
} as const;

const V4_ACTION = {
  SWAP_EXACT_IN_SINGLE: 0x06,
  SWAP_EXACT_IN: 0x07,
  SETTLE_ALL: 0x0c,
  TAKE_ALL: 0x0f,
} as const;

const eq = (a: unknown, b: unknown) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const isNativeAsset = (asset: string) => /\/slip44:/.test(asset);

export interface SourceSwap {
  stepId: string;
  /** CAIP-19 of the token the swap delivers (the rail's token). */
  outputAsset: string;
  /** The swap's signed minimum output: the most a later approval of `outputAsset` may cover. */
  minimum: bigint;
}

function checkDirectDexUniversalRouterSwap(
  plan: WirePlan,
  s: Extract<WireStep, { type: "tx" }>,
  out: string,
  router: string,
  ctx: { srcId: number; srcChain: string; input: bigint | null; fromAsset: string; sender: string },
  bad: (m: string) => void,
): SourceSwap | null {
  const fromNative = isNativeAsset(ctx.fromAsset);
  const toNative = isNativeAsset(out);
  const fromAddr = fromNative ? undefined : ctx.fromAsset.split("/erc20:")[1];
  const outAddr = toNative ? undefined : out.split("/erc20:")[1];
  const wnative = WRAPPED_NATIVE[ctx.srcId] ?? EMPX_DEPLOYMENTS[ctx.srcId]?.wrappedNative;

  if (fromNative) {
    if (ctx.input !== null && s.value !== ctx.input.toString())
      bad(`swap ${s.id} native value does not match the amount being sent`);
  } else {
    if (s.value !== "0") bad(`swap ${s.id} sends native value`);
    const approveStep = plan.steps.find((st) => st.id === "source-approve");
    const permit2Step = plan.steps.find((st) => st.id === "source-approve-permit2");
    if (
      !approveStep ||
      approveStep.type !== "approve" ||
      !eq(approveStep.spender, PERMIT2_ADDRESS) ||
      approveStep.token.toLowerCase() !== ctx.fromAsset.toLowerCase() ||
      (ctx.input !== null && approveStep.amount !== ctx.input.toString())
    ) {
      bad("DirectDex swap requires an exact ERC-20 approval to Permit2");
    }
    if (!permit2Step || permit2Step.type !== "tx" || !eq(permit2Step.to, PERMIT2_ADDRESS) || permit2Step.value !== "0") {
      bad("DirectDex swap requires a Permit2 approval step");
    } else {
      try {
        const p2 = decodeFunctionData({ abi: PERMIT2_APPROVE_ABI, data: permit2Step.data as `0x${string}` });
        const [tok, sp, amt] = p2.args;
        if (!fromAddr || !eq(tok, fromAddr) || !eq(sp, router) || (ctx.input !== null && amt !== ctx.input))
          bad("Permit2 approval does not match the input token, router, or exact amount");
      } catch {
        bad("Permit2 approval step has invalid calldata");
      }
    }
  }

  let decoded;
  try {
    decoded = decodeFunctionData({ abi: UNIVERSAL_ROUTER_ABI, data: s.data as `0x${string}` });
  } catch {
    bad(`transaction ${s.id} is not a Universal Router execute() call`);
    return null;
  }
  const [commandsHex, inputs] = decoded.args;
  const clean = commandsHex.replace(/^0x/, "");
  if (clean.length === 0 || clean.length % 2 !== 0) {
    bad(`swap ${s.id} has empty or malformed Universal Router commands`);
    return null;
  }
  const ops: number[] = [];
  for (let i = 0; i < clean.length; i += 2) ops.push(parseInt(clean.slice(i, i + 2), 16));
  if (ops.length !== inputs.length) {
    bad(`swap ${s.id} commands/inputs length mismatch`);
    return null;
  }

  let swapCount = 0;
  let swapKind: "v4" | "v3" | "v2" | null = null;
  let directRecipient: string | undefined;
  let directMin = 0n;
  let sawWrap = false;
  let unwrapRecipient: string | undefined;
  let unwrapMin = 0n;
  let sweepRecipient: string | undefined;
  let sweepMin = 0n;
  let sawPayPortion = false;

  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    const raw = inputs[i]!;
    if (op >= 0x80) {
      bad(`swap ${s.id} uses disallowed Universal Router flag`);
      return null;
    }
    try {
      if (op === UR_CMD.V4_SWAP) {
        swapCount++;
        swapKind = "v4";
        const [actionsHex, params] = decodeAbiParameters(parseAbiParameters("bytes, bytes[]"), raw);
        const ac = actionsHex.replace(/^0x/, "");
        if (ac.length === 0 || ac.length % 2 !== 0 || ac.length / 2 !== params.length) {
          bad(`swap ${s.id} has malformed V4 actions`);
          return null;
        }
        for (let j = 0; j < params.length; j++) {
          const act = parseInt(ac.slice(j * 2, j * 2 + 2), 16);
          const p = params[j]!;
          if (act === V4_ACTION.SWAP_EXACT_IN_SINGLE) {
            const [single] = decodeAbiParameters(
              parseAbiParameters(
                "( (address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks) poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData )",
              ),
              p,
            );
            if (!eq(single.poolKey.hooks, ZERO_ADDRESS)) bad(`swap ${s.id} uses an unapproved Uniswap V4 hook`);
            if (ctx.input !== null && single.amountIn !== ctx.input) bad(`swap ${s.id} V4 input amount mismatch`);
            const cIn = single.zeroForOne ? single.poolKey.currency0 : single.poolKey.currency1;
            const cOut = single.zeroForOne ? single.poolKey.currency1 : single.poolKey.currency0;
            const expIn = fromNative ? ZERO_ADDRESS : fromAddr;
            const expOut = toNative ? ZERO_ADDRESS : outAddr;
            if (!eq(cIn, expIn)) bad(`swap ${s.id} V4 input currency mismatch`);
            if (!eq(cOut, expOut)) bad(`swap ${s.id} V4 output currency mismatch`);
          } else if (act === V4_ACTION.SWAP_EXACT_IN) {
            const [multi] = decodeAbiParameters(
              parseAbiParameters(
                "( address currencyIn, (address intermediateCurrency, uint24 fee, int24 tickSpacing, address hooks, bytes hookData)[] path, uint128 amountIn, uint128 amountOutMinimum )",
              ),
              p,
            );
            for (const hop of multi.path) {
              if (!eq(hop.hooks, ZERO_ADDRESS)) bad(`swap ${s.id} uses an unapproved Uniswap V4 hook`);
            }
            if (ctx.input !== null && multi.amountIn !== ctx.input) bad(`swap ${s.id} V4 input amount mismatch`);
          } else if (act !== V4_ACTION.SETTLE_ALL && act !== V4_ACTION.TAKE_ALL) {
            bad(`swap ${s.id} uses an unreviewed V4 action`);
            return null;
          }
        }
      } else if (op === UR_CMD.V3_SWAP_EXACT_IN) {
        swapCount++;
        swapKind = "v3";
        const [recipient, amountIn, amountOutMin, pathHex] = decodeAbiParameters(
          parseAbiParameters("address, uint256, uint256, bytes, bool"),
          raw,
        );
        const ph = pathHex.replace(/^0x/, "");
        if (ph.length < 86 || (ph.length - 40) % 46 !== 0) {
          bad(`swap ${s.id} has malformed V3 path`);
          return null;
        }
        const tIn = `0x${ph.slice(0, 40)}`;
        const tOut = `0x${ph.slice(ph.length - 40)}`;
        if (ctx.input !== null && amountIn !== ctx.input) bad(`swap ${s.id} does not spend exact input`);
        if (!eq(tIn, fromNative ? wnative : fromAddr)) bad(`swap ${s.id} input token mismatch`);
        if (!eq(tOut, toNative ? wnative : outAddr)) bad(`swap ${s.id} output token mismatch`);
        directRecipient = recipient;
        directMin = amountOutMin;
      } else if (op === UR_CMD.V2_SWAP_EXACT_IN) {
        swapCount++;
        swapKind = "v2";
        const [recipient, amountIn, amountOutMin, path] = decodeAbiParameters(
          parseAbiParameters("address, uint256, uint256, address[], bool"),
          raw,
        );
        if (path.length < 2) {
          bad(`swap ${s.id} has invalid V2 path`);
          return null;
        }
        if (ctx.input !== null && amountIn !== ctx.input) bad(`swap ${s.id} does not spend exact input`);
        if (!eq(path[0], fromNative ? wnative : fromAddr)) bad(`swap ${s.id} input token mismatch`);
        if (!eq(path[path.length - 1], toNative ? wnative : outAddr)) bad(`swap ${s.id} output token mismatch`);
        directRecipient = recipient;
        directMin = amountOutMin;
      } else if (op === UR_CMD.WRAP_ETH) {
        sawWrap = true;
        const [recipient, amountMin] = decodeAbiParameters(parseAbiParameters("address, uint256"), raw);
        if (!eq(recipient, UR_ADDRESS_THIS) || (ctx.input !== null && amountMin !== ctx.input))
          bad(`swap ${s.id} WRAP_ETH does not wrap exact input into Universal Router`);
      } else if (op === UR_CMD.UNWRAP_WETH) {
        const [recipient, amountMin] = decodeAbiParameters(parseAbiParameters("address, uint256"), raw);
        unwrapRecipient = recipient;
        unwrapMin = amountMin;
      } else if (op === UR_CMD.PAY_PORTION) {
        sawPayPortion = true;
        const [, recipient, bips] = decodeAbiParameters(parseAbiParameters("address, address, uint256"), raw);
        if (!plan.fees.feeRecipient || !eq(recipient, plan.fees.feeRecipient))
          bad(`swap ${s.id} PAY_PORTION pays someone other than EMPX fee recipient`);
        if (bips > BigInt(plan.fees.maxTotalBps) || bips > DIRECT_DEX_MAX_FEE_BPS)
          bad(`swap ${s.id} PAY_PORTION fee exceeds cap`);
      } else if (op === UR_CMD.SWEEP) {
        const [, recipient, amountMin] = decodeAbiParameters(parseAbiParameters("address, address, uint256"), raw);
        sweepRecipient = recipient;
        sweepMin = amountMin;
      } else {
        bad(`swap ${s.id} contains an unreviewed Universal Router command`);
        return null;
      }
    } catch {
      bad(`swap ${s.id} has unreadable Universal Router parameters`);
      return null;
    }
  }

  if (swapCount !== 1) {
    bad(`swap ${s.id} must execute exactly one DirectDex swap command`);
    return null;
  }
  if (fromNative && swapKind !== "v4" && !sawWrap) {
    bad(`swap ${s.id} native V2/V3 swap must wrap ETH first`);
  }

  let finalRecipient: string | undefined;
  let minimum = 0n;
  if (toNative && swapKind !== "v4") {
    finalRecipient = unwrapRecipient;
    minimum = unwrapMin;
  } else if (sweepRecipient) {
    finalRecipient = sweepRecipient;
    minimum = sweepMin;
  } else if (!sawPayPortion && swapKind !== "v4") {
    finalRecipient = directRecipient;
    minimum = directMin;
  }

  if (!eq(finalRecipient, ctx.sender)) bad(`swap ${s.id} pays someone other than the connected wallet`);
  if (minimum <= 0n) bad(`swap ${s.id} has no minimum output`);
  if (plan.compiled.rail === "direct-dex") {
    if (
      out !== plan.journey.toAsset ||
      plan.delivers.asset !== out ||
      plan.amounts.minimum?.amount !== minimum.toString() ||
      !eq(plan.journey.sender, ctx.sender) ||
      !eq(plan.journey.recipient, ctx.sender)
    ) {
      bad("the standalone DirectDex swap does not match the committed terms");
    }
  }
  return { stepId: s.id, outputAsset: out, minimum };
}

/** The plan's source swap, or null when it has none. Problems go to `bad`; a malformed swap also returns null. */
export function sourceSwapOf(
  plan: WirePlan,
  ctx: { srcId: number; srcChain: string; input: bigint | null; fromAsset: string; sender: string },
  bad: (m: string) => void,
): SourceSwap | null {
  const agg = EMPX_AGGREGATORS[ctx.srcId];
  const directDex = DIRECT_DEX_ROUTERS[ctx.srcId];
  const leg = plan.valueLegs?.find((l) => l.leg === "source_swap");
  const aggCalls = (plan.steps as WireStep[]).filter(
    (s): s is Extract<WireStep, { type: "tx" }> =>
      s.type === "tx" && s.walletMode !== "server" && agg !== undefined && eq(s.to, agg),
  );
  const directDexCalls = (plan.steps as WireStep[]).filter(
    (s): s is Extract<WireStep, { type: "tx" }> =>
      s.type === "tx" && s.walletMode !== "server" && directDex !== undefined && eq(s.to, directDex),
  );
  if (!leg && aggCalls.length === 0 && directDexCalls.length === 0) return null;

  const out = leg?.output?.asset;
  if (leg && leg.input?.asset !== ctx.fromAsset) bad("the source swap does not start from the asset being sent");
  if (!leg || typeof out !== "string" || (!out.startsWith(`${ctx.srcChain}/erc20:`) && !isNativeAsset(out))) {
    bad("the source swap does not deliver a token on the source chain");
    return null;
  }

  // DirectDex Universal Router path (chains without EMPX aggregator, or explicit `direct-dex` rail).
  if (directDexCalls.length === 1 && aggCalls.length === 0 && directDex) {
    return checkDirectDexUniversalRouterSwap(plan, directDexCalls[0]!, out, directDex, ctx, bad);
  }

  if (aggCalls.length !== 1 || !agg) {
    bad("the plan's source swap is not one swap on EMPX's aggregator");
    return null;
  }
  const s = aggCalls[0]!;
  let decoded;
  try {
    decoded = decodeFunctionData({ abi: SWAP_ABI, data: s.data as `0x${string}` });
  } catch {
    bad(`transaction ${s.id} is not an aggregator swap`);
    return null;
  }
  const [trade, to, fee] = decoded.args;
  const fromNative = decoded.functionName === "swapNoSplitFromETH";
  const toNative = decoded.functionName === "swapNoSplitToETH";
  const wnative = WRAPPED_NATIVE[ctx.srcId] ?? EMPX_DEPLOYMENTS[ctx.srcId]?.wrappedNative;

  if (!eq(to, ctx.sender)) bad(`swap ${s.id} pays someone other than the connected wallet`);
  if (ctx.input !== null && trade.amountIn !== ctx.input) bad(`swap ${s.id} does not spend exactly the amount being sent`);
  if (trade.amountOut <= 0n) bad(`swap ${s.id} has no minimum output`);
  if (fromNative !== isNativeAsset(ctx.fromAsset))
    bad(`swap ${s.id} native/ERC-20 method does not match the input asset`);
  if (fromNative) {
    if (ctx.input !== null && s.value !== ctx.input.toString())
      bad(`swap ${s.id} native value does not match the amount being sent`);
    if (wnative && !eq(trade.path[0], wnative))
      bad(`swap ${s.id} native input path does not start from wrapped native`);
  } else if (s.value !== "0") {
    bad(`swap ${s.id} sends native value`);
  }

  const end =
    toNative && isNativeAsset(out)
      ? wnative
      : !toNative
        ? out.split("/erc20:")[1]
        : undefined;
  if (!eq(trade.path.at(-1), end))
    bad(`swap ${s.id} does not end in the token the plan ${plan.compiled.rail === "empseal" ? "delivers" : "bridges"}`);

  if (plan.compiled.rail === "empseal") {
    const minimum = plan.amounts.minimum?.amount;
    const token = fromNative ? wnative : ctx.fromAsset.split("/erc20:")[1];
    const commonOk =
      Boolean(token) &&
      out === plan.journey.toAsset &&
      plan.delivers.asset === out &&
      plan.amounts.minimum?.asset === out &&
      minimum === trade.amountOut.toString() &&
      eq(trade.path[0], token) &&
      trade.path.length >= 2 &&
      trade.adapters.length === trade.path.length - 1 &&
      fee === BigInt(Number.isInteger(plan.fees.maxTotalBps) ? plan.fees.maxTotalBps : -1) &&
      eq(plan.journey.sender, ctx.sender) &&
      eq(plan.journey.recipient, ctx.sender);

    if (fromNative) {
      if (
        !commonOk ||
        plan.steps.length !== 1 ||
        plan.steps[0] !== s ||
        s.id !== "source-swap" ||
        s.readiness !== "executable" ||
        s.walletMode !== "evm-signer" ||
        s.dependsOn?.length !== 0
      )
        bad("the destination swap is not the committed native swap on EMPX's aggregator");
    } else {
      const [approve, call] = plan.steps;
      if (
        !commonOk ||
        plan.steps.length !== 2 ||
        approve?.type !== "approve" ||
        approve.id !== "source-approve" ||
        approve.readiness !== "executable" ||
        approve.walletMode !== "evm-signer" ||
        !eq(approve.spender, agg) ||
        approve.token !== ctx.fromAsset ||
        approve.amount !== plan.journey.from.amount ||
        approve.dependsOn?.length !== 0 ||
        call !== s ||
        s.id !== "source-swap" ||
        s.readiness !== "executable" ||
        s.walletMode !== "evm-signer" ||
        s.dependsOn?.length !== 1 ||
        s.dependsOn[0] !== approve.id
      )
        bad("the destination swap is not the committed approval and swap on EMPX's aggregator");
    }
  }
  return { stepId: s.id, outputAsset: out, minimum: trade.amountOut };
}
