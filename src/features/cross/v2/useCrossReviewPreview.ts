// Review-step preview for a V2 transfer: checks the plan's first executable
// source-chain transaction with `eth_call`. Routes without one (deposit
// addresses, Solana) show "Preview unavailable"; an approval first means the
// check waits until after it.
import { useEffect, useState } from "react";
import { usePublicClient } from "wagmi";
import { previewTx, type TxPreview } from "../../../design-system/data/txPreview";
import type { WireStep } from "./types";

const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function useCrossReviewPreview(i: {
  open: boolean;
  steps: WireStep[] | undefined;
  account: string | undefined;
  fromTicker: string;
  fromAmount: string;
  toTicker: string;
  expected: string;
  minimum?: string;
  toChainName: string;
}): TxPreview | null {
  const { open, steps, account, fromTicker, fromAmount, toTicker, expected, minimum, toChainName } = i;
  const txIndex = steps?.findIndex((s) => s.type === "tx" && s.readiness === "executable" && s.walletMode !== "server") ?? -1;
  const txStep = txIndex >= 0 ? (steps![txIndex] as Extract<WireStep, { type: "tx" }>) : null;
  const needsApproval = txIndex > 0 && steps!.slice(0, txIndex).some((s) => s.type === "approve");
  const chainId = txStep ? Number(/^eip155:(\d+)$/.exec(txStep.chain)?.[1]) || undefined : undefined;
  const client = usePublicClient({ chainId });
  const [preview, setPreview] = useState<TxPreview | null>(null);
  // Keyed on the step's own values, not on object identity, so a re-created plan does not re-run the call.
  const hasSteps = Boolean(steps);
  const txTo = txStep?.to;
  const txData = txStep?.data;
  const txValue = txStep?.value;

  useEffect(() => {
    if (!open || !account || !EVM_ADDRESS.test(account) || !hasSteps) {
      setPreview(null);
      return;
    }
    let live = true;
    void previewTx({
      account,
      tx: txTo && txData && client ? { to: txTo, data: txData, value: txValue ?? "0" } : null,
      needsApproval,
      approvalLabel: `${fromTicker} for the transfer`,
      debit: { ticker: fromTicker, amount: fromAmount },
      credit: { ticker: toTicker, expected, minimum },
      call: (t) => client!.call({ account: t.account as `0x${string}`, to: t.to as `0x${string}`, data: t.data as `0x${string}`, value: t.value }),
    }).then((p) => {
      if (!live) return;
      const credit = p.rows[1];
      if (credit) credit.note = [credit.note, `on ${toChainName}`].filter(Boolean).join(" · ");
      setPreview(p);
    });
    return () => {
      live = false;
    };
  }, [open, account, hasSteps, txTo, txData, txValue, client, needsApproval, fromTicker, fromAmount, toTicker, expected, minimum, toChainName]);

  return preview;
}
