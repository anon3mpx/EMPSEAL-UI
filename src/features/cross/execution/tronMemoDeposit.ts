import { bytesToHex, stringToHex } from "viem";
import { base58CheckDecode } from "@/lib/wallet/codec/base58check";
import { tronMemoProvider } from "@/lib/wallet/adapters/impl/tron";
import type { TronTransfer } from "@/lib/wallet/adapters/impl/tron";
import type { MemoPayment } from "./memoDeposit";

// TIP-474 defines the mainnet genesis hash; Tron addresses themselves do not identify the network.
const MAINNET_GENESIS = "00000000000000001ebf88508a03865c71d452e25f4d51194196a1d22b6653dc";
const addressHex = (address: string) => `41${bytesToHex(base58CheckDecode(address)!.payload).slice(2)}`;

export async function sendTronMemo(payment: MemoPayment): Promise<string> {
  const { from, to, amount, memo, checkExpiry, onBroadcasting } = payment;
  const web = tronMemoProvider();
  if (!web) throw new Error("Reconnect TronLink with memo signing support.");
  async function checkAccount() {
    if (!web || (await web.trx.getBlock(0)).blockID?.toLowerCase() !== MAINNET_GENESIS)
      throw new Error("Switch TronLink to TRON mainnet.");
    if (tronMemoProvider() !== web || web.defaultAddress.base58 !== from)
      throw new Error("The TronLink signer does not match the committed source.");
    checkExpiry();
  }
  await checkAccount();
  const sun = Number(amount);
  const wantMemo = stringToHex(memo).slice(2);
  const owner = addressHex(from), destination = addressHex(to);
  function validate(tx: TronTransfer) {
    const contracts = tx.raw_data?.contract;
    const transfer = contracts?.[0];
    const value = transfer?.parameter?.value;
    if (contracts?.length !== 1 || transfer?.type !== "TransferContract" || value?.amount !== sun ||
        value.owner_address?.toLowerCase() !== owner || value.to_address?.toLowerCase() !== destination ||
        (tx.raw_data.data ?? "").toLowerCase() !== wantMemo || !web?.utils.transaction.txCheck(tx))
      throw new Error("The wallet changed the TRON deposit transaction.");
  }
  const transfer = await web.transactionBuilder.sendTrx(to, sun, from);
  // Explicit hex avoids TronWeb treating a memo starting with 0x as encoded input.
  const tx = memo ? await web.transactionBuilder.addUpdateData(transfer, wantMemo, "hex") : transfer;
  await checkAccount();
  validate(tx);
  const unsigned = tx.raw_data_hex.toLowerCase(), txid = tx.txID.toLowerCase();
  const signed = await web.trx.sign(tx);
  await checkAccount();
  if (signed.raw_data_hex?.toLowerCase() !== unsigned || signed.txID?.toLowerCase() !== txid)
    throw new Error("The wallet changed the TRON deposit transaction.");
  validate(signed);
  if (signed.signature?.length !== 1 || !/^[a-f0-9]{130}$/i.test(signed.signature[0]!))
    throw new Error("TronLink did not return a signed deposit transaction.");
  if (!Number.isFinite(signed.raw_data.expiration) || signed.raw_data.expiration <= Date.now())
    throw new Error("The TRON transaction expired; request a fresh wallet signature.");
  onBroadcasting();
  const result = await web.trx.sendRawTransaction(signed);
  const acknowledged = result.txid ?? result.transaction?.txID;
  if (result.result !== true || (acknowledged && acknowledged.toLowerCase() !== txid))
    throw new Error("The TRON node did not acknowledge the deposit.");
  return txid;
}
