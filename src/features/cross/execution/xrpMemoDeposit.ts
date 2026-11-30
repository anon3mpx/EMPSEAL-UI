import { decode } from "ripple-binary-codec";
import { bytesToHex, hexToBytes, stringToHex } from "viem";
import { xrpMemoProvider } from "@/lib/wallet/adapters/impl/xrp";
import { walletError } from "@/lib/wallet/adapters/errors";
import type { MemoPayment } from "./memoDeposit";

// xrpl.org lists this as a CORS-enabled XRPL mainnet endpoint; use it for tag checks and blob-only submit.
const RPC = "https://xrplcluster.com/";
async function request(method: string, params: object) {
  const res = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ method, params: [params] }), redirect: "error", signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`XRP Ledger ${method} request failed.`);
  const { result } = await res.json() as { result?: {
    status?: string; validated?: boolean; account_data?: { Account?: string; Flags?: number };
    engine_result?: string; tx_json?: { hash?: string };
  } };
  if (result?.status !== "success") throw new Error(`XRP Ledger ${method} did not succeed.`);
  return result;
}

export async function sendXrpMemo(payment: MemoPayment): Promise<string> {
  const { from, to, amount, memo, checkExpiry, onBroadcasting } = payment;
  const provider = xrpMemoProvider();
  if (!provider) throw new Error("Reconnect Crossmark with XRP Ledger signing support.");
  function checkAccount() {
    const session = provider?.sdk.session;
    if (xrpMemoProvider()?.sdk !== provider?.sdk || session?.address !== from ||
        session.network?.type !== "main" || session.network.protocol !== "xrpl")
      throw new Error("The Crossmark signer must match the committed source on XRP Ledger mainnet.");
    checkExpiry();
  }
  checkAccount();
  const { account_data: dest, validated } = await request("account_info", { account: to, ledger_index: "validated" });
  if (validated !== true || dest?.Account !== to || !Number.isInteger(dest.Flags))
    throw new Error("Could not verify the XRP deposit account on mainnet. Use the external instructions.");
  // The verified deposit wire format carries a memo, not a DestinationTag. Never infer a tag from memo text.
  if (dest.Flags! & 0x00020000)
    throw new Error("This XRP deposit requires a verified destination tag. Do not send without it.");
  const memoField = memo ? [{ Memo: { MemoData: stringToHex(memo).slice(2).toUpperCase() } }] : undefined;
  checkAccount();
  const result = (await provider.sign({ TransactionType: "Payment", Account: from, Destination: to, Amount: amount,
    ...(memoField ? { Memos: memoField } : {}) }, { isModifiable: false }))?.response?.data;
  if (result?.meta?.isRejected) throw walletError("USER_REJECTED", "Signing cancelled.");
  if (!result?.meta?.isSuccess || !result.txBlob || !/^(?:[a-f0-9]{2})+$/i.test(result.txBlob))
    throw new Error("Crossmark did not return a signed XRP payment.");
  const tx = decode(result.txBlob);
  if (tx.TransactionType !== "Payment" || tx.Account !== from || tx.Destination !== to || tx.Amount !== amount ||
      tx.DestinationTag !== undefined || tx.NetworkID !== undefined || tx.SendMax !== undefined || tx.DeliverMin !== undefined ||
      tx.Paths !== undefined || (typeof tx.Flags === "number" && (tx.Flags & 0x00020000) !== 0) ||
      typeof tx.TxnSignature !== "string" || !tx.TxnSignature ||
      JSON.stringify(tx.Memos) !== JSON.stringify(memoField)) throw new Error("The wallet changed the XRP deposit transaction.");
  // XRPL Transaction ID: SHA-512Half over the signed blob prefixed with TXN and a NUL byte.
  const bytes = hexToBytes(`0x54584e00${result.txBlob}`);
  const digest = await crypto.subtle.digest("SHA-512", bytes.buffer as ArrayBuffer);
  const txid = bytesToHex(new Uint8Array(digest, 0, 32)).slice(2).toUpperCase();
  checkAccount();
  onBroadcasting();
  const submitted = await request("submit", { tx_blob: result.txBlob, fail_hard: true });
  if (submitted.tx_json?.hash?.toUpperCase() !== txid || (submitted.engine_result !== "tesSUCCESS" && submitted.engine_result !== "terQUEUED"))
    throw new Error("The XRP Ledger node did not acknowledge the deposit.");
  return txid;
}
