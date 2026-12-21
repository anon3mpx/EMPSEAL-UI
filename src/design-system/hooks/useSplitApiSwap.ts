// ─── useSplitApiSwap — Split Router API quote + execution ─────────────────
//
// Quotes through the hosted Split Router API and executes verified calldata
// against EmpsealSplitExecutor:
//   1. ERC-20 input: approve `splitExecutor` for exact `amountIn`.
//   2. Pre-flight `eth_call` simulation (catches slippage / balance reverts).
//   3. `sendTransaction({ to: splitExecutor, data: executorCalldata, value: BigInt(executorValue) })`.
//
// Quotes made before a wallet connects use a placeholder recipient for display
// and are never executed directly: execution requires a connected wallet and
// re-quotes for the connected address (or refreshes if within deadline margin).

import { useCallback, useEffect, useRef, useState } from "react";
import { erc20Abi, type Address, type Hex } from "viem";
import { usePublicClient, useWalletClient } from "wagmi";
import {
  canQuoteSplitApi,
  fetchSplitQuote,
  type SplitQuote,
  type SplitQuoteRequest,
} from "../data/splitApi";

const PREVIEW_RECIPIENT = "0x000000000000000000000000000000000000dEaD";
const DEBOUNCE_MS = 350;
/** Re-quote before sending when the quote has less than this left before its on-chain deadline. */
const MIN_DEADLINE_MARGIN_MS = 20_000;

export type SplitSwapStatus = "IDLE" | "APPROVING" | "SWAPPING" | "SWAPPED" | "ERROR";

export interface UseSplitApiSwapInput {
  enabled: boolean;
  chainId: number;
  tokenIn?: string;
  tokenOut?: string;
  amountIn: bigint;
  slippageBps: number;
  account?: string;
  /** Optional protocol fee override in bps; omit to use API pair-tier defaults (9/15/28). */
  feeBps?: number;
  integratorId?: string;
}

interface QuoteState {
  quote: SplitQuote;
  recipient: string;
  key: string;
  issuedAt: number;
}

function errorText(error: unknown): string {
  const e = error as { shortMessage?: string; message?: string; name?: string };
  if (e?.name === "AbortError") return "Split API timed out";
  return e?.shortMessage ?? e?.message ?? String(error);
}

function isQuoteWithinDeadline(quote: Pick<SplitQuote, "deadline">, now = Date.now()): boolean {
  if (!Number.isFinite(quote.deadline) || quote.deadline <= 0) return false;
  return quote.deadline * 1000 - now > MIN_DEADLINE_MARGIN_MS;
}

export function useSplitApiSwap({
  enabled,
  chainId,
  tokenIn,
  tokenOut,
  amountIn,
  slippageBps,
  account,
  feeBps,
  integratorId,
}: UseSplitApiSwapInput) {
  const publicClient = usePublicClient({ chainId });
  const { data: walletClient } = useWalletClient();

  const [state, setState] = useState<QuoteState | null>(null);
  const [loading, setLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [needsApproval, setNeedsApproval] = useState(false);
  const [status, setStatus] = useState<SplitSwapStatus>("IDLE");
  const [txHash, setTxHash] = useState<string | null>(null);
  const [executionError, setExecutionError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const stateRef = useRef<QuoteState | null>(null);
  stateRef.current = state;
  const executingRef = useRef(false);
  const lastQuotedKeyRef = useRef("");

  const active = enabled && canQuoteSplitApi(chainId, tokenIn, tokenOut) && amountIn > 0n;
  const recipient = account ?? PREVIEW_RECIPIENT;
  const key = active
    ? [chainId, tokenIn, tokenOut, amountIn.toString(), slippageBps, feeBps ?? "", integratorId ?? ""].join(":").toLowerCase()
    : "";

  const buildRequest = useCallback(
    (to: string): SplitQuoteRequest => ({
      chainId,
      tokenIn: tokenIn!,
      tokenOut: tokenOut!,
      amountIn,
      slippageBps,
      recipient: to,
      ...(feeBps != null ? { feeBps } : {}),
      ...(integratorId ? { integratorId } : {}),
    }),
    [amountIn, chainId, feeBps, integratorId, slippageBps, tokenIn, tokenOut],
  );

  // ─── Reset execution state when the trade parameters or wallet change ───
  useEffect(() => {
    if (executingRef.current) return;
    setStatus("IDLE");
    setTxHash(null);
    setExecutionError(null);
  }, [account, key]);

  // ─── Quote: debounced on input changes, immediate on manual refresh ─────
  useEffect(() => {
    if (!active) {
      lastQuotedKeyRef.current = "";
      setState(null);
      setLoading(false);
      setQuoteError(null);
      return;
    }

    const controller = new AbortController();
    const isSameTrade = lastQuotedKeyRef.current === key;
    lastQuotedKeyRef.current = key;
    const delayMs = isSameTrade ? 0 : DEBOUNCE_MS;

    setLoading(true);
    setQuoteError(null);
    setState((prev) => (prev?.key === key ? prev : null));

    const run = () => {
      fetchSplitQuote(buildRequest(recipient), controller.signal)
        .then((quote) => {
          if (controller.signal.aborted) return;
          setState({ quote, recipient, key, issuedAt: Date.now() });
          setLoading(false);
        })
        .catch((error) => {
          if (controller.signal.aborted) return;
          if (import.meta.env?.DEV) {
            console.warn("[splitApi] quote failed", error);
          }
          setState(null);
          setQuoteError(errorText(error));
          setLoading(false);
        });
    };

    if (delayMs === 0) {
      run();
      return () => {
        controller.abort();
      };
    }

    const timer = setTimeout(run, delayMs);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, buildRequest, key, recipient, tick]);

  const refresh = useCallback(() => setTick((t) => t + 1), []);
  const resetExecution = useCallback(() => {
    if (executingRef.current) return;
    setStatus("IDLE");
    setTxHash(null);
    setExecutionError(null);
  }, []);

  // ─── Allowance check against `splitExecutor` (ERC-20 input only) ────────
  const quote = state?.quote ?? null;
  useEffect(() => {
    if (!quote || !account || !publicClient || quote.fromNative || !quote.splitExecutor) {
      setNeedsApproval(false);
      return;
    }
    let cancelled = false;
    publicClient
      .readContract({
        address: quote.tokenIn as Address,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account as Address, quote.splitExecutor as Address],
      } as never)
      .then((allowance) => {
        if (!cancelled) setNeedsApproval((allowance as bigint) < BigInt(quote.amountIn));
      })
      .catch(() => {
        if (!cancelled) setNeedsApproval(true);
      });
    return () => {
      cancelled = true;
    };
  }, [account, publicClient, quote]);

  // ─── Execute ────────────────────────────────────────────────────────────
  const assertWalletContext = useCallback(() => {
    if (!account || !walletClient || !publicClient) {
      throw new Error("Connect a wallet first");
    }
    if (walletClient.chain?.id !== chainId) {
      throw new Error(`Switch your wallet to chain ${chainId}`);
    }
    const walletAccount = walletClient.account?.address;
    if (walletAccount && walletAccount.toLowerCase() !== account.toLowerCase()) {
      throw new Error("Connected wallet account changed. Review the swap and try again.");
    }
    return { from: account as Address, walletClient, publicClient };
  }, [account, chainId, publicClient, walletClient]);

  const freshQuote = useCallback(
    async (current: QuoteState | null, forAccount: string): Promise<SplitQuote> => {
      const usable =
        current &&
        current.key === key &&
        current.recipient.toLowerCase() === forAccount.toLowerCase() &&
        isQuoteWithinDeadline(current.quote);
      if (usable) return current.quote;
      const nextQuote = await fetchSplitQuote(buildRequest(forAccount));
      setState({ quote: nextQuote, recipient: forAccount, key, issuedAt: Date.now() });
      return nextQuote;
    },
    [buildRequest, key],
  );

  const execute = useCallback(async (): Promise<string | null> => {
    if (executingRef.current) return null;
    executingRef.current = true;
    setExecutionError(null);
    setTxHash(null);

    try {
      const { from, walletClient: wc, publicClient: pc } = assertWalletContext();
      let q = await freshQuote(stateRef.current, from);

      if (!q.fromNative) {
        const executor = q.splitExecutor as Address;
        const readAllowance = (spender: Address) =>
          pc.readContract({
            address: q.tokenIn as Address,
            abi: erc20Abi,
            functionName: "allowance",
            args: [from, spender],
          } as never) as Promise<bigint>;

        const allowance = await readAllowance(executor);
        if (allowance < BigInt(q.amountIn)) {
          setStatus("APPROVING");
          const approveHash = await wc.writeContract({
            account: from,
            chain: wc.chain,
            address: q.tokenIn as Address,
            abi: erc20Abi,
            functionName: "approve",
            args: [executor, BigInt(q.amountIn)],
          });
          const approveReceipt = await pc.waitForTransactionReceipt({ hash: approveHash });
          if (approveReceipt.status !== "success") {
            throw new Error("Token approval reverted");
          }
          setNeedsApproval(false);

          // Approval can take wallet time: re-check wallet context and quote deadline.
          assertWalletContext();
          q = await freshQuote({ quote: q, recipient: from, key, issuedAt: Date.now() }, from);

          const postApprovalExecutor = q.splitExecutor as Address;
          if (postApprovalExecutor.toLowerCase() !== executor.toLowerCase()) {
            const refreshedAllowance = await readAllowance(postApprovalExecutor);
            if (refreshedAllowance < BigInt(q.amountIn)) {
              setNeedsApproval(true);
              throw new Error("Split executor changed after refresh. Please approve again.");
            }
          }
        }
      }

      assertWalletContext();
      setStatus("SWAPPING");
      const tx = {
        account: from,
        to: q.splitExecutor as Address,
        data: q.executorCalldata as Hex,
        value: BigInt(q.executorValue),
      };

      // Pre-flight simulation catches slippage / balance issues before wallet prompt.
      await pc.call(tx);

      const hash = await wc.sendTransaction({ ...tx, chain: wc.chain } as never);
      setTxHash(hash);
      const receipt = await pc.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") {
        throw new Error(`Split swap reverted (${hash})`);
      }
      setStatus("SWAPPED");
      return hash;
    } catch (error) {
      if (import.meta.env?.DEV) {
        console.error("[splitApi] execution failed", error);
      }
      setStatus("ERROR");
      setExecutionError(errorText(error));
      return null;
    } finally {
      executingRef.current = false;
    }
  }, [assertWalletContext, freshQuote, key]);

  return {
    active,
    quote,
    quoteRecipient: state?.recipient ?? null,
    issuedAt: state?.issuedAt ?? null,
    loading,
    quoteError,
    needsApproval,
    status,
    txHash,
    executionError,
    refresh,
    execute,
    resetExecution,
  };
}
