import { VersionedTransaction } from "@solana/web3.js";
import { NON_EVM_CHAIN_IDS } from "@/lib/wallet/chainKind";
import { decodeSolanaTransactionBytes } from "../execution/solanaTransaction";
import { CrossV2ApiError, type CrossV2Client } from "./client";
import type { ExecuteOptions, ExecuteResult } from "./execute";
import type { WirePlan, WireStep } from "./types";
import { solanaSubmissionMatches } from "./solanaSwap";

type SolanaNativeStep = Extract<WireStep, { type: "native_tx" }>;

function orderSolanaSteps(plan: WirePlan, steps: SolanaNativeStep[]): SolanaNativeStep[] {
  const byId = new Map(plan.steps.map((s) => [s.id, s]));
  const remaining = [...steps];
  const done = new Set<string>();
  const ordered: SolanaNativeStep[] = [];
  const satisfied = (id: string) => done.has(id) || byId.get(id)?.readiness === "informational";
  while (remaining.length > 0) {
    const idx = remaining.findIndex((s) => (s.dependsOn ?? []).every(satisfied));
    if (idx < 0) throw new Error("Solana wallet steps have an unsatisfiable dependency order.");
    const [next] = remaining.splice(idx, 1);
    ordered.push(next!);
    done.add(next!.id);
  }
  return ordered;
}

export async function performSolanaSteps(
  client: CrossV2Client,
  intentId: string,
  plan: WirePlan,
  sourceChainId: number,
  o: ExecuteOptions,
): Promise<ExecuteResult> {
  const rawSteps = plan.steps.filter((s) => s.walletMode !== "server" && s.readiness === "executable");
  if (
    sourceChainId !== NON_EVM_CHAIN_IDS.SOL ||
    rawSteps.length < 1 ||
    rawSteps.length > 2 ||
    !rawSteps.every(
      (s): s is SolanaNativeStep =>
        s.type === "native_tx" &&
        s.walletMode === "solana-signer" &&
        s.format === "solana-versioned-tx" &&
        solanaSubmissionMatches(plan.compiled.rail, s.submitVia, s.id),
    )
  )
    throw new Error("Unsupported Solana wallet steps.");

  const wallet = o.solanaWallet;
  if (!wallet || wallet.canSign?.() === false) throw new Error("Choose a Solana wallet that can sign without broadcasting.");

  const ordered = orderSolanaSteps(plan, rawSteps);
  const done: string[] = [];
  const txs: ExecuteResult["txs"] = [];

  for (const s of ordered) {
    if (Math.min(plan.expiresAt, s.expiresAt) <= Math.floor(Date.now() / 1000))
      throw new CrossV2ApiError(409, "REQUOTE_REQUIRED", "The Solana transaction expired.", false);
    o.signal?.throwIfAborted();
    const tx = VersionedTransaction.deserialize(decodeSolanaTransactionBytes(s.payload));
    const payer = tx.message.staticAccountKeys[0]?.toBase58();
    if (!payer || wallet.publicKey() !== payer || plan.journey.sender !== payer || o.sender !== payer)
      throw new Error("Connected Solana wallet does not match the transaction fee payer.");
    o.onStep?.(s.id, "wallet");
    const signedTransaction = await wallet.signTransaction(s.payload);
    o.onStep?.(s.id, "confirming");
    let result: { signature: string; replayed: boolean };
    try {
      result =
        ordered.length > 1
          ? await client.submitSolana(intentId, signedTransaction, o.signal, s.id)
          : await client.submitSolana(intentId, signedTransaction, o.signal);
    } catch (e) {
      if (e instanceof CrossV2ApiError) throw e;
      throw new Error(
        "The Solana submission result is unknown. Check this transfer's status before creating another; do not sign a replacement.",
      );
    }
    const sent = { stepId: s.id, chainId: sourceChainId, hash: result.signature };
    txs.push(sent);
    done.push(s.id);
    o.onSent?.(sent);
    o.onStep?.(s.id, "done");
  }

  return { intentId, done, waiting: [], tracking: "attached", txs };
}
