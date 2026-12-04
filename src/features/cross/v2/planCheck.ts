// The UI's gate between "the API answered" and "the wallet is asked". It mirrors the cheap, local part of the V2 verifier (ruflo empx-core packages/core-types plan.ts + packages/verify typedData.ts): a malformed, tampered, expired
// or mismatched offer is refused with reasons, so a bad 200 or a null integration never reaches a wallet prompt.
// EMPX order steps are also checked against the published deployment (registryCheck.ts). The full verifier (@empx/verify, unpublished) still re-runs on the server at commit.
import { sha256, toHex } from "viem";
import { isNativeWrap, orderInputToken, registryProblems } from "./registryCheck";
import { sourceSwapOf } from "./sourceSwapCheck";
import type { JourneyQuote, WireAmount, WireOffer, WirePlan, WireStep } from "./types";
import { addressValidFor, chainIdOfCaip2, nativeDecimals } from "./nonEvm";
import { isNonEvmChain } from "@/lib/wallet/chainKind";
import { solanaSubmissionMatches } from "./solanaSwap";

export const PLAN_SCHEMA_VERSION = 1;
/** EMPX's all-in ceiling for its own order plans: the router's hard cap (EmpxRouterV2 ROUTER_HARD_CAPS). The live caps are set on chain
 *  behind the timelock and enforced by the router itself, so this is only a sanity bound. Provider-direct plans carry the provider's fee as quoted. */
export const MAX_PLAN_FEE_BPS = 10_000;

/** A plan's intent kind: an EMPX order (a typed `empx-order` signature) is a contract intent, anything else is provider-direct. */
export const intentKindOf = (plan: WirePlan): "contract" | "provider-direct" =>
  (plan.steps as WireStep[]).some((s) => s.type === "typed_sign" && s.purpose === "empx-order") ? "contract" : "provider-direct";

export interface PlanCheckContext {
  /** What the user asked for; the offer must match it exactly. */
  fromAsset: string;
  amount: string;
  toAsset: string;
  sender: string;
  recipient: string;
  /** Unix seconds. */
  now: number;
  /** A held-back route the user may accept: a `warning` or `unpriced` assessment passes (never `blocked`). */
  allowHeldBack?: boolean;
  /** True only for a sequential hop-2 preview plan (e.g. unfunded Solana Jupiter swap preview before hop 1 delivers). */
  allowPreview?: boolean;
}
/** `problems` is empty exactly when `ok`; `plan` and `sourceChainId` are set exactly when `ok`. */
export interface PlanCheck {
  ok: boolean;
  problems: string[];
  plan?: WirePlan;
  sourceChainId?: number;
  /** Native gas-token units (source chain) the transactions send beyond the amount being sent: a provider's own fee, shown before signing. */
  extraNative?: bigint;
}

const INT = /^(0|[1-9][0-9]*)$/;
/** ERC-20 `transfer(address,uint256)`: a provider plan's EMPX fee leg. */
const TRANSFER = /^0xa9059cbb0{24}([0-9a-fA-F]{40})([0-9a-fA-F]{64})$/;
const HEX = /^0x([0-9a-fA-F]{2})*$/;
const eqAddr = (a: unknown, b: unknown): boolean =>
  typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const inList = (list: unknown, v: unknown): boolean => Array.isArray(list) && list.some((x) => eqAddr(x, v));
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const sameRecipient = (asset: string, a: unknown, b: string): boolean => asset.startsWith("eip155:") ? eqAddr(a, b) : a === b;
/** A deposit whose address the provider makes when the plan is committed (Bridge transfers, Heleket invoices). */
const isLate = (s: WireStep): boolean => s.type === "deposit" && s.addressAt === "commit";

/** Deterministic JSON with sorted keys, as the server hashes it (bigints are already decimal strings on the wire). */
export function canonicalJson(value: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (isObj(v)) {
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .filter((k) => v[k] !== undefined)
          .map((k) => [k, norm(v[k])]),
      );
    }
    return v;
  };
  return JSON.stringify(norm(value));
}
export function planHashOf(plan: WirePlan): string {
  const { hash: _h, ...rest } = plan;
  return sha256(toHex(new TextEncoder().encode(canonicalJson(rest))), "hex").slice(2);
}
const chainOfAsset = (asset: string): string => asset.split("/")[0] ?? "";
const evmChainId = (caip2: string): number | null => {
  const m = /^eip155:([1-9][0-9]*)$/.exec(caip2);
  return m ? Number(m[1]) : null;
};

export interface DepositInstruction {
  stepId: string;
  chain: string;
  chainId: number | undefined;
  address: string;
  memo?: string;
  asset: string;
  amount: string;
  decimals: number;
  expiresAt: number;
}

export function depositOf(plan: WirePlan): DepositInstruction | null {
  const steps = plan.steps.filter((s) => s.type === "deposit" && s.readiness === "executable" && s.walletMode !== "server");
  const s = steps[0];
  if (steps.length !== 1 || s?.type !== "deposit") return null;
  const chainId = chainIdOfCaip2(s.chain);
  return { stepId: s.id, chain: s.chain, chainId, address: s.address, memo: s.memo, asset: s.asset, amount: s.amount,
    decimals: s.asset.includes("/slip44:") && chainId !== undefined ? nativeDecimals(chainId) ?? plan.journey.from.decimals : plan.journey.from.decimals,
    expiresAt: Math.min(plan.expiresAt, s.expiresAt) };
}

/** Checks one plan on its own against what the user asked for: integrity, expiry, amounts, recipient, fees, every wallet step and the
 *  published deployment. Used for a quote's plan (through checkOffer) and for a journey's second order, which has no quote of its own. */
export function checkPlan(plan: WirePlan | null | undefined, ctx: PlanCheckContext): PlanCheck {
  const problems: string[] = [];
  const bad = (m: string) => void problems.push(m);
  if (!isObj(plan) || !Array.isArray(plan.steps) || !isObj(plan.amounts) || !isObj(plan.journey) || !isObj(plan.verify) || !isObj(plan.delivers) || !isObj(plan.guarantee) || !isObj(plan.fees)) {
    return { ok: false, problems: ["the plan is malformed (a required section is missing)"] };
  }

  if (plan.schemaVersion !== PLAN_SCHEMA_VERSION) bad(`plan schema ${String(plan.schemaVersion)} is not supported`);
  try {
    if (plan.hash !== planHashOf(plan)) bad("the plan hash does not match its content (tampered or stale)");
  } catch {
    bad("the plan cannot be hashed");
  }
  if (!(plan.expiresAt > ctx.now)) bad("the plan has expired; request a new quote");

  const amt = amountReader(bad);
  const input = amt(plan.journey.from, "plan input");
  const quoted = amt(plan.amounts.quoted, "plan expected output");

  // the plan is for exactly what the user asked
  if (plan.journey.from?.asset?.toLowerCase() !== ctx.fromAsset.toLowerCase() || plan.journey.from?.amount !== ctx.amount)
    bad("the plan's input is not what was requested");
  if (plan.journey.toAsset !== ctx.toAsset) bad("the plan's destination asset is not what was requested");
  if (!sameRecipient(ctx.toAsset, plan.journey.recipient, ctx.recipient) || !sameRecipient(ctx.toAsset, plan.verify.expectedRecipient, ctx.recipient))
    bad("the plan's recipient is not the requested recipient");

  if (plan.guarantee.output === "firm_minimum") {
    const min = amt(plan.amounts.minimum, "plan minimum output");
    if (min !== null && (min <= 0n || (quoted !== null && min > quoted))) bad("the plan's minimum is not a positive floor at or below the expected output");
    if (plan.delivers.minAmount !== plan.amounts.minimum?.amount) bad("delivers.minAmount disagrees with the minimum");
  } else if (plan.guarantee.output === "estimate_only") {
    if (plan.amounts.minimum !== null || plan.delivers.minAmount !== null) bad("an estimate-only plan must not state a minimum");
  } else bad("unknown output guarantee");
  if (plan.delivers.isRequested !== (plan.delivers.asset === plan.journey.toAsset)) bad("delivers.isRequested disagrees with the requested asset");

  // fees: a sanity bound only; EMPX's own caps are enforced on chain by the router, and a provider's fee is shown as quoted
  const feeCeiling = MAX_PLAN_FEE_BPS;
  if (!Number.isInteger(plan.fees.maxTotalBps) || plan.fees.maxTotalBps < 0 || plan.fees.maxTotalBps > feeCeiling)
    bad(`total fees are not within 0..${feeCeiling} bps`);

  // steps
  const srcChain = chainOfAsset(plan.journey.from?.asset ?? "");
  const srcId = evmChainId(srcChain);
  const sourceId = chainIdOfCaip2(srcChain);
  if (sourceId === undefined) bad("the source chain is not supported");
  const ids = new Set<string>();
  const seen = new Set<string>();
  for (const s of plan.steps as WireStep[]) {
    if (ids.has(s.id)) bad(`duplicate step id ${s.id}`);
    ids.add(s.id);
  }
  for (const s of plan.steps as WireStep[]) {
    for (const d of s.dependsOn ?? []) if (!ids.has(d) || !seen.has(d)) bad(`step ${s.id} depends on ${d}, which does not come before it`);
    seen.add(s.id);
  }
  const inputToken = srcId === null ? null : orderInputToken(ctx.fromAsset, srcId);
  const hasOrder = (plan.steps as WireStep[]).some((s) => s.type === "typed_sign" && s.purpose === "empx-order");
  const nativeIn = /\/slip44:/.test(ctx.fromAsset);
  // a provider plan may swap the input into the rail's token first; its later approval then covers that token, up to the swap's minimum
  const swap = srcId !== null && !hasOrder ? sourceSwapOf(plan, { srcId, srcChain, input, fromAsset: ctx.fromAsset, sender: ctx.sender }, bad) : null;
  if ((plan.compiled.rail === "empseal" || plan.compiled.rail === "direct-dex") && !swap)
    bad("the destination order must be a verified swap on EMPX's aggregator or DirectDex");
  let nativeOut = 0n;
  // A provider plan's token transfers (its EMPX fee legs, per token) and what leaves the wallet in the input token.
  const feePaid = new Map<string, bigint>();
  let inputOut = 0n;
  const inputAsset = ctx.fromAsset.toLowerCase();
  for (const s of plan.steps as WireStep[])
    if (s.walletMode !== "server" && s.readiness === "blocked" && !isLate(s)) bad(`step ${s.id} is blocked, so this route cannot be completed right now`);
  // A deposit bound at commit is checked here like any deposit except its address, which commit fills in (checkBound).
  const late = (plan.steps as WireStep[]).filter(isLate);
  if (late.length > 1 || (late.length === 1 && plan.compiled.trackingRef !== undefined)) bad("the plan binds its deposit at commit in an unsupported way");
  const wallet = (plan.steps as WireStep[]).filter((s) => s.walletMode !== "server" && (s.readiness === "executable" || isLate(s)));
  const SOLANA_NATIVE_RAILS = ["cctp-from-solana", "jupiter", "thorchain", "maya", "garden", "hyperlane"];
  const solanaNative =
    SOLANA_NATIVE_RAILS.includes(plan.compiled.rail) &&
    srcChain === "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" &&
    wallet.length >= 1 &&
    wallet.length <= 2 &&
    wallet.every((s) => s.type === "native_tx");
  const solanaPreview =
    ctx.allowPreview === true &&
    plan.compiled.rail === "jupiter" &&
    srcChain === "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp" &&
    wallet.length === 0 &&
    (plan.steps as WireStep[]).some((s) => s.type === "wait");
  if (!solanaPreview && !wallet.some((s) => s.type === "typed_sign" || s.type === "tx" || s.type === "deposit" || solanaNative))
    bad("the plan has no wallet step to execute");
  if (isNonEvmChain(sourceId) && !solanaNative && !solanaPreview && (wallet.length !== 1 || wallet[0]?.type !== "deposit"))
    bad("a non-EVM deposit must be the plan's only wallet step");
  for (const s of wallet) {
    if (!(s.expiresAt > ctx.now)) bad(`step ${s.id} has expired`);
    if (s.type === "approve") {
      if (s.chain !== srcChain) bad(`approve ${s.id} is not on the source chain`);
      const carrier = plan.compiled.carrier && s.token === plan.compiled.carrier;
      const swapped = swap !== null && s.token.toLowerCase() === swap.outputAsset.toLowerCase();
      if (!carrier && !swapped && (!inputToken || s.token.toLowerCase() !== `${srcChain}/erc20:${inputToken}`.toLowerCase())) bad(`approve ${s.id} is not for the asset being sent`);
      if (!inList(plan.verify.allowedSpenders, s.spender)) bad(`approve ${s.id} names a spender the plan does not allow`);
      const ceiling = swapped ? swap.minimum : input;
      if (typeof s.amount !== "string" || !INT.test(s.amount) || BigInt(s.amount) <= 0n || (ceiling !== null && BigInt(s.amount) > ceiling))
        bad(`approve ${s.id} is not an exact amount within the amount being sent`);
    } else if (s.type === "tx") {
      if (s.chain !== srcChain) bad(`transaction ${s.id} is not on the source chain`);
      if (!inList(plan.verify.allowedTargets, s.to)) bad(`transaction ${s.id} calls a contract the plan does not allow`);
      if (!HEX.test(s.data ?? "")) bad(`transaction ${s.id} has malformed calldata`);
      if (typeof s.value !== "string" || !INT.test(s.value)) bad(`transaction ${s.id} has a malformed native value`);
      else if (s.value !== "0") {
        // An EMPX order plan sends native value only in its one WETH wrap; a provider plan may send it (the input, or the provider's fee).
        if (hasOrder && !(srcId !== null && isNativeWrap(plan, s, srcId))) bad(`transaction ${s.id} sends native value outside the wrap`);
        else if (!hasOrder) nativeOut += BigInt(s.value);
      }
      if (!hasOrder && /^0xa9059cbb/i.test(s.data ?? "")) {
        const t = TRANSFER.exec(s.data);
        const token = `${srcChain}/erc20:${s.to}`.toLowerCase();
        if (!t || s.value !== "0") bad(`transaction ${s.id} is a malformed token transfer`);
        else if (!eqAddr(`0x${t[1]}`, plan.fees.feeRecipient)) bad(`transaction ${s.id} sends tokens to an address that is not the plan's fee recipient`);
        else {
          const amount = BigInt(`0x${t[2]}`);
          feePaid.set(token, (feePaid.get(token) ?? 0n) + amount);
          if (token === inputAsset) inputOut += amount;
        }
      }
    } else if (s.type === "deposit") {
      if (s.chain !== srcChain || s.asset !== plan.journey.from.asset) bad(`deposit ${s.id} is not for the source asset`);
      if (isLate(s)) {
        if (s.address !== "" || s.memo !== undefined || s.readiness !== "blocked") bad(`deposit ${s.id} is bound at commit but already names an address`);
      } else if (sourceId === undefined || !addressValidFor(sourceId, s.address)) bad(`deposit ${s.id} has an invalid address`);
      if (!INT.test(s.amount) || BigInt(s.amount) <= 0n || (input !== null && BigInt(s.amount) > input)) bad(`deposit ${s.id} has an invalid amount`);
      else if (s.asset.toLowerCase() === inputAsset) inputOut += BigInt(s.amount);
      if (srcId !== null) {
        if (s.memo !== undefined) bad("this route needs a deposit memo the wallet cannot send");
        if (!isLate(s) && !eqAddr(s.address, plan.verify.expectedRecipient) && !inList(plan.verify.allowedTargets, s.address)) bad(`deposit ${s.id} pays an address the plan does not allow`);
      }
    } else if (s.type === "native_tx") {
      if (!solanaNative || s.walletMode !== "solana-signer" || s.chain !== srcChain || s.format !== "solana-versioned-tx" || !solanaSubmissionMatches(plan.compiled.rail, s.submitVia, s.id) || plan.journey.sender !== ctx.sender || (plan.compiled.rail === "jupiter" && ctx.recipient !== ctx.sender)) bad(`native transaction ${s.id} is not a supported Solana source transaction for this wallet`);
      if (typeof s.payload !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(s.payload) || s.payload.length > 1644 || s.payload.length % 4 !== 0) bad(`native transaction ${s.id} has malformed bytes`);
    } else if (s.type === "typed_sign") {
      if (s.purpose !== "empx-order") bad(`signature ${s.id} is a provider signature, which this version does not sign`);
      else {
        // A Permit2 witness is bound to the router it names as spender (the domain is Permit2's); a plain Order to its domain's contract.
        const vc = s.primaryType === "PermitWitnessTransferFrom" ? s.message.spender : (s.domain as { verifyingContract?: unknown }).verifyingContract;
        if (Number((s.domain as { chainId?: unknown }).chainId) !== srcId) bad(`signature ${s.id} is bound to another chain`);
        if (!inList(plan.verify.allowedTargets, vc)) bad(`signature ${s.id} is bound to a contract the plan does not allow`);
        if (s.primaryType !== "Order" && s.primaryType !== "PermitWitnessTransferFrom") bad(`signature ${s.id} is not an EMPX order`);
        const m = (isObj(s.message.witness) ? s.message.witness : s.message) as Record<string, unknown>;
        if (!eqAddr(m.user, ctx.sender)) bad(`signature ${s.id} is not for the connected wallet`);
        if (!plan.verify.hook && !eqAddr(m.recipient, ctx.recipient)) bad(`signature ${s.id} pays someone other than the requested recipient`);
      }
    } else bad(`step ${s.id} (${s.type}) cannot be performed by this version`);
  }

  // each fee transfer is exactly the EMPX fee the plan discloses in that token, and nothing more than the input leaves the wallet
  for (const [token, paid] of feePaid) {
    const disclosed = plan.fees.breakdown
      .filter((f) => f.kind === "protocol" && f.amount?.asset?.toLowerCase() === token && INT.test(f.amount.amount))
      .reduce((sum, f) => sum + BigInt(f.amount.amount), 0n);
    if (paid !== disclosed) bad(`the plan's fee transfers (${paid}) are not the EMPX fee it discloses (${disclosed})`);
  }
  if (input !== null && inputOut > input) bad("the plan's transfers and deposits send more than the amount being sent");

  // contracts an EMPX order binds to are the published ones, not just the ones the plan allows itself
  if (srcId !== null) {
    for (const p of registryProblems(plan, srcId, inputToken)) bad(p);
  }

  const extra = nativeIn && input !== null ? (nativeOut > input ? nativeOut - input : 0n) : nativeOut;
  return problems.length ? { ok: false, problems } : { ok: true, problems: [], plan, sourceChainId: sourceId!, ...(extra > 0n ? { extraNative: extra } : {}) };
}

/** The quoted plan with its commit-bound deposit filled in and re-sealed, exactly as the server binds it (empx-core core-types depositBinding.ts). */
export function bindDeposit(quoted: WirePlan, b: { address: string; memo?: string; trackingRef: string; expiresAt: number }): WirePlan {
  const steps = (quoted.steps as WireStep[]).map((s): WireStep => {
    const expiresAt = Math.min(s.expiresAt, b.expiresAt);
    if (s.type !== "deposit" || !isLate(s)) return { ...s, expiresAt };
    const { addressAt: _bound, ...rest } = s;
    return { ...rest, expiresAt, address: b.address, ...(b.memo ? { memo: b.memo } : {}), readiness: "executable" };
  });
  const { hash: _old, ...rest } = quoted;
  const plan = {
    ...rest, expiresAt: b.expiresAt, steps,
    compiled: { ...quoted.compiled, trackingRef: b.trackingRef },
    verify: { ...quoted.verify, allowedTargets: [...quoted.verify.allowedTargets, b.address] },
  } as WirePlan;
  return { ...plan, hash: planHashOf(plan) };
}

/** The plan to execute after commit: the quoted one, or, when its deposit was bound at commit, the server's bound plan once it is proven to be
 *  the quoted plan with only that deposit's address (a valid one, for the deposit's chain), the provider's order id and a no-later expiry filled in. */
export function planToExecute(quoted: WirePlan, committed: WirePlan | undefined): WirePlan {
  const late = (quoted.steps as WireStep[]).find(isLate);
  if (!late) return quoted;
  const dep = committed && Array.isArray(committed.steps) ? (committed.steps as WireStep[]).find((s) => s.id === late.id) : undefined;
  const ref = committed?.compiled?.trackingRef;
  const chainId = dep?.type === "deposit" ? chainIdOfCaip2(dep.chain) : undefined;
  if (!committed || dep?.type !== "deposit" || typeof ref !== "string" || ref === "" || chainId === undefined || !addressValidFor(chainId, dep.address)
    || !Number.isInteger(committed.expiresAt) || committed.expiresAt > quoted.expiresAt
    || committed.hash !== bindDeposit(quoted, { address: dep.address, memo: dep.memo, trackingRef: ref, expiresAt: committed.expiresAt }).hash
    || committed.hash !== planHashOf(committed))
    throw new Error("The deposit address the server returned does not match this quote, so nothing was sent. Get a new quote, or contact support with this transfer's reference.");
  return committed;
}

const amountReader = (bad: (m: string) => void) => (a: WireAmount | null | undefined, what: string): bigint | null => {
  if (!isObj(a) || typeof a.amount !== "string" || !INT.test(a.amount) || !Number.isInteger(a.decimals)) {
    bad(`${what} is not an exact base-unit amount`);
    return null;
  }
  return BigInt(a.amount);
};

/** A single-order offer: its plan (checkPlan) plus the quote the user is shown, which must be exactly what that plan determines. */
export function checkOffer(offer: WireOffer | null | undefined, ctx: PlanCheckContext): PlanCheck {
  if (!isObj(offer) || !isObj(offer.journey) || !isObj(offer.execution) || !isObj(offer.execution.plan)) {
    return { ok: false, problems: ["the API returned no usable offer (missing journey or plan)"] };
  }
  const j = offer.journey;
  const plan = offer.execution.plan;
  const base = checkPlan(plan, ctx);
  if (base.problems[0] === "the plan is malformed (a required section is missing)") return base;
  const problems = [...base.problems];
  const bad = (m: string) => void problems.push(m);
  const amt = amountReader(bad);

  if (!(j.expiresAt > ctx.now)) bad("the quote has expired; request a new quote");
  if (!sameRecipient(ctx.toAsset, j.recipient, ctx.recipient) || j.toAsset !== ctx.toAsset || j.input?.amount !== ctx.amount)
    bad("the quote does not describe the requested transfer");
  if (j.mode !== "direct") bad("a two-order (sequential wallet) journey is checked as a journey, not as one offer");
  if (!Array.isArray(j.hops) || j.hops.length !== 1 || j.hops[0]?.planId !== plan.id || j.hops[0]?.planHash !== plan.hash)
    bad("the quote does not name this plan");
  if (j.outputGuarantee !== plan.guarantee.output) bad("quote and plan disagree on the output guarantee");
  const input = INT.test(plan.journey.from?.amount ?? "") ? BigInt(plan.journey.from.amount) : null;
  const quoted = INT.test(plan.amounts.quoted?.amount ?? "") ? BigInt(plan.amounts.quoted.amount) : null;
  const jInput = amt(j.input, "quote input");
  const jExpected = amt(j.expectedOutput, "quote expected output");
  if (jInput !== null && input !== null && jInput !== input) bad("quote and plan disagree on the input amount");
  if (jExpected !== null && quoted !== null && jExpected !== quoted) bad("quote and plan disagree on the expected output");
  if (plan.guarantee.output === "firm_minimum") {
    const jMin = amt(j.minimumOutput, "quote minimum output");
    if (jMin !== null && plan.amounts.minimum?.amount !== jMin.toString()) bad("quote and plan disagree on the minimum output");
  } else if (plan.guarantee.output === "estimate_only" && j.minimumOutput !== null) bad("an estimate-only plan must not state a minimum");
  if (j.fees?.allIn?.withinCeiling === false || j.fees?.empx?.withinCap === false) bad("the quote's fees exceed the stated ceiling");
  problems.push(...assessmentProblems(j, ctx.allowHeldBack === true));
  return problems.length ? { ok: false, problems } : base;
}

/** The server's own assessment gates execution; a warning, unpriced or blocked route passes only as a held-back route the user accepts. */
export function assessmentProblems(j: Pick<JourneyQuote, "assessment">, allowHeldBack: boolean): string[] {
  const held = allowHeldBack && (j.assessment?.status === "warning" || j.assessment?.status === "unpriced" || j.assessment?.status === "blocked");
  if (!j.assessment) return ["the quote has no value assessment"];
  if (j.assessment.status !== "acceptable" && !held) return [`the quote is not executable here: ${j.assessment.label || j.assessment.status}`];
  return [];
}
