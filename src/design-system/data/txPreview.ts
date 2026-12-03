// Review-step preview: what leaves and enters the wallet, and whether the
// transaction would succeed right now (an `eth_call` against the latest block).
// The router's swap functions return nothing, so the credit is the quoted
// amount with its minimum, not a read of the real output.

export type TxPreviewStatus = "ok" | "reverts" | "after-approval" | "unavailable";
export interface TxPreviewRow { ticker: string; amount: string; sign: "-" | "+"; note?: string }
export interface TxPreview { status: TxPreviewStatus; reason?: string; rows: TxPreviewRow[]; approvals: string; networkFeeUsd?: number }

type CallTx = { account: string; to: string; data: string; value: bigint };

const errorText = (err: unknown): string => {
  const e = err as { shortMessage?: string; message?: string } | null;
  return e?.shortMessage ?? e?.message ?? "";
};

/** Only a revert says the transaction would fail; an RPC or network error says nothing about it. */
const isRevert = (err: unknown) => /revert/i.test(errorText(err));

/** The reason after "execution reverted:" or viem's "Execution reverted with reason:", else "Unknown reason". */
export function revertReason(err: unknown): string {
  const m = /execution reverted(?: with reason)?:\s*(.*)/i.exec(errorText(err));
  const reason = m?.[1]?.split("\n")[0]?.trim().replace(/\.$/, "");
  return reason || "Unknown reason";
}

export async function previewTx(i: {
  call: (tx: CallTx) => Promise<unknown>;
  estimateFeeUsd?: (tx: CallTx) => Promise<number | undefined>;
  account: string;
  tx: { to: string; data: string; value: string } | null;
  needsApproval: boolean;
  approvalLabel?: string;
  debit: { ticker: string; amount: string };
  credit: { ticker: string; expected: string; minimum?: string };
}): Promise<TxPreview> {
  const rows: TxPreviewRow[] = [
    { ticker: i.debit.ticker, amount: i.debit.amount, sign: "-" },
    { ticker: i.credit.ticker, amount: i.credit.expected, sign: "+", ...(i.credit.minimum ? { note: `min. ${i.credit.minimum}` } : {}) },
  ];
  const approvals = i.needsApproval ? i.approvalLabel ?? "One token approval" : "Nothing new";
  if (i.needsApproval) return { status: "after-approval", rows, approvals };
  if (!i.tx) return { status: "unavailable", rows, approvals };

  const tx: CallTx = { account: i.account, to: i.tx.to, data: i.tx.data, value: BigInt(i.tx.value || "0") };
  try {
    await i.call(tx);
  } catch (err) {
    return isRevert(err) ? { status: "reverts", reason: revertReason(err), rows, approvals } : { status: "unavailable", rows, approvals };
  }
  let networkFeeUsd: number | undefined;
  try {
    networkFeeUsd = await i.estimateFeeUsd?.(tx);
  } catch {
    networkFeeUsd = undefined;
  }
  return { status: "ok", rows, approvals, ...(networkFeeUsd != null && Number.isFinite(networkFeeUsd) ? { networkFeeUsd } : {}) };
}
