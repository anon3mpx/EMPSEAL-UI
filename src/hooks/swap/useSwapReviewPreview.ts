// Review-step preview for same-chain swaps: prepares the SDK calldata the swap
// would send and checks it with `eth_call` while the review is open. Runs again
// when the quote refreshes (a new prepared route).
import { useEffect, useState } from "react";
import { formatEther } from "viem";
import { usePublicClient } from "wagmi";
import { previewTx, type TxPreview } from "../../design-system/data/txPreview";
import { prepareExecutableSdkRoute } from "./swapPreparedExecution";
import { useEmpxRouter } from "./useEmpxRouter";

type Calldata = { to: string; data: string; value?: string | bigint | number };

export function useSwapReviewPreview(i: {
  open: boolean;
  chainId: number;
  account: string | undefined;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  preparedRoute: any;
  /** Ready-to-simulate tx (e.g. Split API executor calldata); bypasses SDK route preparation. */
  directTx?: { to: string; data: string; value: string } | null;
  approvalSpenderLabel?: string;
  needsApproval: boolean;
  fromTicker: string;
  fromAmount: string;
  toTicker: string;
  expected: string;
  minimum?: string;
  nativeUsd?: number | null;
}): TxPreview | null {
  const { router } = useEmpxRouter({ chainId: i.chainId });
  const client = usePublicClient({ chainId: i.chainId });
  const [preview, setPreview] = useState<TxPreview | null>(null);
  const {
    open,
    account,
    preparedRoute,
    directTx,
    approvalSpenderLabel = "EMPX router",
    needsApproval,
    fromTicker,
    fromAmount,
    toTicker,
    expected,
    minimum,
    nativeUsd,
  } = i;
  const directTo = directTx?.to;
  const directData = directTx?.data;
  const directValue = directTx?.value;

  useEffect(() => {
    if (!open || !account || !client) {
      setPreview(null);
      return;
    }
    let live = true;
    (async () => {
      let tx: { to: string; data: string; value: string } | null = null;
      if (!needsApproval) {
        if (directTo && directData) {
          tx = { to: directTo, data: directData, value: directValue ?? "0" };
        } else if (preparedRoute?.source === "sdk") {
          try {
            const prepared = await prepareExecutableSdkRoute({ route: preparedRoute, router, sender: account });
            const c = prepared.calldata as Calldata;
            tx = { to: c.to, data: c.data, value: String(c.value ?? "0") };
          } catch {
            tx = null;
          }
        }
      }
      const p = await previewTx({
        account,
        tx,
        needsApproval,
        approvalLabel: `${fromTicker} for ${approvalSpenderLabel}`,
        debit: { ticker: fromTicker, amount: fromAmount },
        credit: { ticker: toTicker, expected, minimum },
        call: (t) => client.call({ account: t.account as `0x${string}`, to: t.to as `0x${string}`, data: t.data as `0x${string}`, value: t.value }),
        estimateFeeUsd: nativeUsd
          ? async (t) => {
              const req = { account: t.account as `0x${string}`, to: t.to as `0x${string}`, data: t.data as `0x${string}`, value: t.value };
              const [gas, price] = await Promise.all([client.estimateGas(req), client.getGasPrice()]);
              return Number(formatEther(gas * price)) * nativeUsd;
            }
          : undefined,
      });
      if (live) setPreview(p);
    })();
    return () => {
      live = false;
    };
  }, [open, account, client, router, preparedRoute, directTo, directData, directValue, approvalSpenderLabel, needsApproval, fromTicker, fromAmount, toTicker, expected, minimum, nativeUsd]);

  return preview;
}
