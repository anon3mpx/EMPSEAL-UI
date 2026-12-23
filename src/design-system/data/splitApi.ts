// ─── Split Router API client ──────────────────────────────────────────────
//
// Talks to the hosted Split Router API (POST /v1/split/quote). Each verified
// quote carries ready-to-sign calldata for EmpsealSplitExecutor; the UI
// approves `splitExecutor` (ERC-20 input only) and submits `executorCalldata`
// with `value = BigInt(executorValue)`.
//
// Graceful fallback: callers fall back to EmpsealRouter.swapNoSplit* whenever
// a chain is not configured here, the API errors/times out, or the returned
// quote has `splitExecutor === null` or fails verification.

import { isAddress } from "viem";

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

export const SPLIT_API_URL = (
  import.meta.env?.VITE_SPLIT_API_URL?.trim() || "https://split-dex-agg-api.empx.io"
).replace(/\/+$/, "");

/** UI timeout before falling back to the SDK/local router (per integration guide). */
export const SPLIT_API_TIMEOUT_MS = 8_000;
/** Default max protocol fee in bps (9 S/S, 15 V/S, 28 V/V; matches /v1/split/verify maxFeeBps). */
export const SPLIT_API_MAX_FEE_BPS = 28;
const MAX_OVERRIDE_FEE_BPS = 1_000;

export interface SplitApiChainConfig {
  chainId: number;
  name: string;
  /** Whether the chain supports native input/output (`fromNative`/`toNative`). False on Arc (5042). */
  supportsNative: boolean;
}

/** Chains where the Split Router API is the primary swap quote & execution path. */
export const SPLIT_API_CHAINS: Readonly<Record<number, SplitApiChainConfig>> = {
  10: { chainId: 10, name: "Optimism", supportsNative: true },
  42161: { chainId: 42161, name: "Arbitrum", supportsNative: true },
  8453: { chainId: 8453, name: "Base", supportsNative: true },
  99901: { chainId: 99901, name: "Elysium", supportsNative: true },
  5042: { chainId: 5042, name: "Arc", supportsNative: false },
  4663: { chainId: 4663, name: "Robinhood", supportsNative: true },
};

export const SPLIT_API_CHAIN_IDS: ReadonlySet<number> = new Set(
  Object.keys(SPLIT_API_CHAINS).map(Number),
);

export function getSplitApiChainConfig(chainId: number): SplitApiChainConfig | null {
  return SPLIT_API_CHAINS[chainId] ?? null;
}

export function isSplitApiChain(chainId: number): boolean {
  return getSplitApiChainConfig(chainId) !== null;
}

export function isZeroAddress(address: string | null | undefined): boolean {
  return !!address && address.toLowerCase() === ZERO_ADDRESS;
}

/**
 * Whether a pair on `chainId` is eligible to be quoted through the Split API.
 * Enforces chain allowlist, non-identical tokens, and Arc's no-native rule.
 */
export function canQuoteSplitApi(
  chainId: number,
  tokenIn: string | null | undefined,
  tokenOut: string | null | undefined,
): boolean {
  const chain = getSplitApiChainConfig(chainId);
  if (!chain || !tokenIn || !tokenOut) return false;
  if (tokenIn.toLowerCase() === tokenOut.toLowerCase()) return false;
  if (!chain.supportsNative && (isZeroAddress(tokenIn) || isZeroAddress(tokenOut))) return false;
  return true;
}

/** Optional local-testing override (`VITE_SPLIT_API_IMPACT_TRIGGER_BPS=0`). Unset uses API default (25 bps). */
export function resolveEnvImpactTriggerBps(
  env: Record<string, unknown> | undefined = import.meta.env as Record<string, unknown> | undefined,
): number | undefined {
  const raw = env?.VITE_SPLIT_API_IMPACT_TRIGGER_BPS;
  if (raw == null || String(raw).trim() === "") return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 10_000) return undefined;
  return parsed;
}

export type SplitApiErrorCode =
  | "UNSUPPORTED_CHAIN"
  | "NATIVE_NOT_SUPPORTED"
  | "INVALID_REQUEST"
  | "TIMEOUT"
  | "HTTP_ERROR"
  | "NETWORK_ERROR"
  | "INVALID_QUOTE";

export class SplitApiError extends Error {
  readonly code: SplitApiErrorCode;
  readonly status?: number;
  readonly retryAfterSec?: number;

  constructor(
    code: SplitApiErrorCode,
    message: string,
    opts?: { status?: number; retryAfterSec?: number; cause?: unknown },
  ) {
    super(message);
    this.name = "SplitApiError";
    this.code = code;
    this.status = opts?.status;
    this.retryAfterSec = opts?.retryAfterSec;
    if (opts?.cause !== undefined) {
      (this as { cause?: unknown }).cause = opts.cause;
    }
  }
}

export interface SplitQuoteV4Pool {
  currency0: string;
  currency1: string;
  fee: number;
  tickSpacing: number;
  hooks: string;
}

export interface SplitQuoteLeg {
  shareBps: number;
  path: string[];
  adapters: string[];
  v4Pool: SplitQuoteV4Pool | null;
  amountIn: string;
  afterFee: string;
  amountOut: string;
}

export interface SplitQuoteVerification {
  ok: boolean;
  pluginFindings?: Array<{ code: string; message: string }>;
  executorFindings: Array<{ code: string; message: string }>;
}

export interface SplitQuote {
  chainId: number;
  slug?: string;
  blockTag?: string;
  status: "ok" | "partial" | "no-route" | "failed";
  mode: "split" | "single";
  cacheHit?: boolean;
  fromNative: boolean;
  toNative: boolean;
  tokenIn: string;
  tokenOut: string;
  amountIn: string;
  amountOut: string;
  minAmountOut: string;
  singleAmountOut: string;
  improvementBps: number;
  netGainOut?: string;
  priceImpactBps: number | null;
  cliffSafe?: boolean | null;
  feeBps: number;
  deadline: number;
  estimatedSwapGas: string;
  aggregator?: string;
  splitExecutor: string | null;
  splitPlugin?: string | null;
  legs: SplitQuoteLeg[];
  executorCalldata: string;
  executorValue: string;
  pluginSwapData?: string;
  verification: SplitQuoteVerification;
}

export interface SplitQuoteRequest {
  chainId: number;
  /** Token addresses as the page holds them; the zero address means native. */
  tokenIn: string;
  tokenOut: string;
  amountIn: bigint;
  slippageBps: number;
  recipient: string;
  deadline?: number;
  /** Optional protocol fee override in bps (omitted → API defaults by pair: 9 S/S, 15 V/S, 28 V/V). */
  feeBps?: number;
  integratorId?: string;
  maxLegs?: number;
  impactTriggerBps?: number;
}

export interface SplitQuoteRequestBody {
  chainId: number;
  tokenIn: string | null;
  tokenOut: string | null;
  fromNative: boolean;
  toNative: boolean;
  amountIn: string;
  slippageBps: number;
  recipient: string;
  deadline?: number;
  feeBps?: number;
  integratorId?: string;
  maxLegs?: number;
  impactTriggerBps?: number;
}

export interface FetchSplitQuoteOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  baseUrl?: string;
}

const HEX_DATA = /^0x[0-9a-fA-F]+$/;

function parseNonNegativeBigInt(value: string | undefined, label: string): bigint {
  if (typeof value !== "string" || !/^\d+$/.test(value)) {
    throw new SplitApiError("INVALID_QUOTE", `Split quote has invalid ${label}`);
  }
  return BigInt(value);
}

export function buildSplitQuoteBody(req: SplitQuoteRequest): SplitQuoteRequestBody {
  const chain = getSplitApiChainConfig(req.chainId);
  if (!chain) {
    throw new SplitApiError("UNSUPPORTED_CHAIN", `Split API is not enabled for chain ${req.chainId}`);
  }
  if (req.amountIn <= 0n) {
    throw new SplitApiError("INVALID_REQUEST", "Swap amount must be greater than zero");
  }
  if (req.tokenIn.toLowerCase() === req.tokenOut.toLowerCase()) {
    throw new SplitApiError("INVALID_REQUEST", "Input and output tokens must be different");
  }

  const fromNative = isZeroAddress(req.tokenIn);
  const toNative = isZeroAddress(req.tokenOut);
  if (!chain.supportsNative && (fromNative || toNative)) {
    throw new SplitApiError(
      "NATIVE_NOT_SUPPORTED",
      `Native token split routing is disabled on ${chain.name} (${chain.chainId})`,
    );
  }

  if (req.feeBps != null && (!Number.isInteger(req.feeBps) || req.feeBps < 0 || req.feeBps > MAX_OVERRIDE_FEE_BPS)) {
    throw new SplitApiError(
      "INVALID_REQUEST",
      `feeBps must be an integer between 0 and ${MAX_OVERRIDE_FEE_BPS}`,
    );
  }

  const impactTriggerBps = req.impactTriggerBps ?? resolveEnvImpactTriggerBps();
  const body: SplitQuoteRequestBody = {
    chainId: req.chainId,
    tokenIn: fromNative ? null : req.tokenIn,
    tokenOut: toNative ? null : req.tokenOut,
    fromNative,
    toNative,
    amountIn: req.amountIn.toString(),
    slippageBps: Math.max(0, Math.min(5_000, Math.trunc(req.slippageBps))),
    recipient: req.recipient,
  };
  if (req.deadline != null) body.deadline = req.deadline;
  if (req.feeBps != null) body.feeBps = req.feeBps;
  if (req.integratorId) body.integratorId = req.integratorId;
  if (req.maxLegs != null) body.maxLegs = req.maxLegs;
  if (impactTriggerBps != null) body.impactTriggerBps = impactTriggerBps;
  return body;
}

/**
 * Verifies that a Split API quote is safe and complete to execute, and (when
 * `expected` is provided) matches the requested swap parameters.
 */
export function assertExecutableQuote(
  quote: SplitQuote,
  expected?: Pick<SplitQuoteRequestBody, "chainId" | "tokenIn" | "tokenOut" | "fromNative" | "toNative" | "amountIn" | "feeBps">,
): SplitQuote {
  if (quote.status !== "ok" && quote.status !== "partial") {
    throw new SplitApiError("INVALID_QUOTE", `Split API returned status "${quote.status}"`);
  }
  if (
    !quote.splitExecutor ||
    !isAddress(quote.splitExecutor, { strict: false }) ||
    isZeroAddress(quote.splitExecutor)
  ) {
    throw new SplitApiError("INVALID_QUOTE", "Split executor is not deployed on this chain");
  }
  if (!quote.verification?.ok) {
    throw new SplitApiError("INVALID_QUOTE", "Split quote failed verifier self-check");
  }
  if (!quote.executorCalldata || !HEX_DATA.test(quote.executorCalldata)) {
    throw new SplitApiError("INVALID_QUOTE", "Split quote has no executor calldata");
  }
  if (!Array.isArray(quote.legs) || quote.legs.length === 0) {
    throw new SplitApiError("INVALID_QUOTE", "Split quote returned no route legs");
  }

  const amountIn = parseNonNegativeBigInt(quote.amountIn, "amountIn");
  const amountOut = parseNonNegativeBigInt(quote.amountOut, "amountOut");
  parseNonNegativeBigInt(quote.minAmountOut, "minAmountOut");
  const executorValue = parseNonNegativeBigInt(quote.executorValue, "executorValue");

  if (amountOut <= 0n) {
    throw new SplitApiError("INVALID_QUOTE", "Split quote returned zero output");
  }
  if (quote.fromNative && executorValue !== amountIn) {
    throw new SplitApiError("INVALID_QUOTE", "Native split quote msg.value does not match amountIn");
  }
  if (!quote.fromNative && executorValue !== 0n) {
    throw new SplitApiError("INVALID_QUOTE", "ERC-20 split quote must have zero msg.value");
  }

  const maxAllowedFeeBps = Math.max(SPLIT_API_MAX_FEE_BPS, expected?.feeBps ?? SPLIT_API_MAX_FEE_BPS);
  if (!Number.isFinite(quote.feeBps) || quote.feeBps < 0 || quote.feeBps > maxAllowedFeeBps) {
    throw new SplitApiError("INVALID_QUOTE", `Split quote feeBps (${quote.feeBps}) exceeds max (${maxAllowedFeeBps})`);
  }

  if (expected) {
    if (expected.feeBps != null && quote.feeBps !== expected.feeBps) {
      throw new SplitApiError("INVALID_QUOTE", "Split quote feeBps mismatch");
    }
    if (quote.chainId !== expected.chainId) {
      throw new SplitApiError("INVALID_QUOTE", "Split quote chain mismatch");
    }
    if (quote.fromNative !== expected.fromNative || quote.toNative !== expected.toNative) {
      throw new SplitApiError("INVALID_QUOTE", "Split quote native flag mismatch");
    }
    if (quote.amountIn !== expected.amountIn) {
      throw new SplitApiError("INVALID_QUOTE", "Split quote input amount mismatch");
    }
    if (
      !expected.fromNative &&
      expected.tokenIn &&
      quote.tokenIn.toLowerCase() !== expected.tokenIn.toLowerCase()
    ) {
      throw new SplitApiError("INVALID_QUOTE", "Split quote input token mismatch");
    }
    if (
      !expected.toNative &&
      expected.tokenOut &&
      quote.tokenOut.toLowerCase() !== expected.tokenOut.toLowerCase()
    ) {
      throw new SplitApiError("INVALID_QUOTE", "Split quote output token mismatch");
    }
  }

  return quote;
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

export async function fetchSplitQuote(
  req: SplitQuoteRequest,
  signalOrOptions?: AbortSignal | FetchSplitQuoteOptions,
): Promise<SplitQuote> {
  const opts: FetchSplitQuoteOptions =
    signalOrOptions && "aborted" in signalOrOptions
      ? { signal: signalOrOptions }
      : (signalOrOptions ?? {});
  const externalSignal = opts.signal;
  const timeoutMs = opts.timeoutMs ?? SPLIT_API_TIMEOUT_MS;
  const baseUrl = (opts.baseUrl ?? SPLIT_API_URL).replace(/\/+$/, "");

  const body = buildSplitQuoteBody(req);
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal?.aborted) {
    clearTimeout(timer);
    controller.abort();
  } else {
    externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(`${baseUrl}/v1/split/quote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      const retryAfterSec = parseRetryAfter(res.headers?.get?.("retry-after") ?? null);
      throw new SplitApiError(
        "HTTP_ERROR",
        err.error ?? err.message ?? `Split API HTTP ${res.status}`,
        { status: res.status, retryAfterSec },
      );
    }

    const quote = (await res.json()) as SplitQuote;
    return assertExecutableQuote(quote, body);
  } catch (error) {
    if (error instanceof SplitApiError) throw error;
    if (timedOut) {
      throw new SplitApiError("TIMEOUT", "Split API timed out", { cause: error });
    }
    if (externalSignal?.aborted || (error as { name?: string })?.name === "AbortError") {
      throw error;
    }
    throw new SplitApiError(
      "NETWORK_ERROR",
      (error as { message?: string })?.message || "Split API request failed",
      { cause: error },
    );
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}
