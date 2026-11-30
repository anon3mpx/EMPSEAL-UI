import * as bitcoin from "bitcoinjs-lib";
import { xversePaymentAccount, xverseProvider, xverseRedeemScript, xverseRequest } from "@/lib/wallet/adapters/impl/xverse";
import type { XverseBtcProvider } from "@/lib/wallet/adapters/impl/xverse";
import type { BitcoinDepositProviderName } from "@/lib/wallet/adapters/types";

const BTC_DUST_SATS = 546n;
const MAX_MEMO_BYTES = 80;
const DEFAULT_FEE_RATE_SATS_PER_VBYTE = 8;
type BtcUtxo = {
  txid: string;
  vout: number;
  value: bigint;
};

export type UniSatBtcProvider = {
  getNetwork?: () => Promise<string>;
  getAccounts?: () => Promise<string[]>;
  getBitcoinUtxos?: () => Promise<unknown[]>;
  getUnspentOutputs?: () => Promise<unknown[]>;
  signPsbt: (
    psbtHex: string,
    options?: {
      autoFinalized?: boolean;
      toSignInputs?: Array<{
        index: number;
        address?: string;
        useTweakedSigner?: boolean;
      }>;
    },
  ) => Promise<string>;
  pushPsbt: (psbtHex: string) => Promise<string>;
};

type PhantomBtcAccount = {
  address: string;
  purpose?: "payment" | "ordinals" | string;
};

export type PhantomBtcProvider = {
  requestAccounts?: () => Promise<PhantomBtcAccount[]>;
  signPSBT: (
    psbt: Uint8Array,
    options: {
      inputsToSign: Array<{
        address: string;
        signingIndexes: number[];
        sigHash?: number;
      }>;
    },
  ) => Promise<Uint8Array>;
};

type BtcExecutionProvider = UniSatBtcProvider | PhantomBtcProvider | XverseBtcProvider;
declare global {
  interface Window {
    unisat?: UniSatBtcProvider;
    phantom?: {
      bitcoin?: PhantomBtcProvider;
    };
  }
}

export interface BitcoinDepositInput {
  depositAddress: string;
  amountSats: bigint;
  memo?: string;
  feeRateSatsPerVb: number;
  sourceAddress: string;
  providerName: BitcoinDepositProviderName;
  provider?: BtcExecutionProvider;
  loadUtxos?: (address: string) => Promise<unknown[]>;
  finalizeSignedPsbt?: (signedPsbt: Uint8Array) => string;
  broadcastRawTransaction?: (rawTxHex: string) => Promise<string>;
  /** Preserve a V1 provider's quoted dust threshold. */
  dustThresholdSats?: bigint;
  /** Called just before the signed transaction is broadcast. After this, a thrown error does not mean nothing was sent. */
  onBroadcasting?: () => void;
}

export async function sendBitcoinDeposit({
  depositAddress,
  amountSats,
  memo: memoText,
  feeRateSatsPerVb,
  sourceAddress,
  providerName,
  provider,
  loadUtxos = fetchBitcoinUtxos,
  finalizeSignedPsbt = finalizeBitcoinPsbt,
  broadcastRawTransaction = broadcastBitcoinRawTransaction,
  dustThresholdSats = BTC_DUST_SATS,
  onBroadcasting,
}: BitcoinDepositInput): Promise<string> {
  if (amountSats <= 0n) throw new Error("BTC deposit amount must be greater than zero.");
  if (!Number.isFinite(feeRateSatsPerVb) || feeRateSatsPerVb <= 0) throw new Error("BTC fee rate must be positive.");
  const memo = Uint8Array.from(new TextEncoder().encode(memoText ?? ""));
  if (memo.length > MAX_MEMO_BYTES) {
    throw new Error("Bitcoin memo is too large for a standard OP_RETURN output.");
  }

  const executionProvider = provider ?? getDefaultBtcProvider(providerName);
  let uniSat: UniSatBtcProvider | undefined;
  let phantom: PhantomBtcProvider | undefined;
  let xverse: XverseBtcProvider | undefined;
  let redeemScript: Uint8Array | undefined;
  const sourceScript = bitcoin.address.toOutputScript(sourceAddress, bitcoin.networks.bitcoin);
  if (providerName === "unisat" && isUniSatProvider(executionProvider)) {
    uniSat = executionProvider;
    await assertMainnet(uniSat);
    if ((await uniSat.getAccounts?.())?.[0] !== sourceAddress)
      throw new Error("Connected UniSat account does not match the BTC source wallet for this quote.");
  } else if (providerName === "phantom" && isPhantomProvider(executionProvider)) {
    phantom = executionProvider;
    const accounts = await phantom.requestAccounts?.();
    if (accounts?.find((account) => account.purpose === "payment")?.address !== sourceAddress)
      throw new Error("Connected Phantom BTC payment account does not match the BTC source wallet for this quote.");
  } else if (providerName === "xverse" && executionProvider && "request" in executionProvider) {
    xverse = executionProvider;
    const payment = await xversePaymentAccount(xverse, false);
    if (payment.address !== sourceAddress)
      throw new Error("Connected Xverse payment account does not match the BTC source wallet for this quote.");
    if (sourceScript[0] === bitcoin.opcodes.OP_HASH160) {
      redeemScript = xverseRedeemScript(sourceAddress, payment.publicKey);
      if (!redeemScript) throw new Error("Xverse's payment key does not match the wrapped SegWit address.");
    }
  } else throw new Error("Choose a Bitcoin wallet that supports PSBT deposits.");
  const inputVBytes = redeemScript ? 91 : estimateWitnessInputVBytes(sourceScript);
  const rawUtxos = uniSat?.getBitcoinUtxos ? await uniSat.getBitcoinUtxos()
    : uniSat?.getUnspentOutputs ? await uniSat.getUnspentOutputs() : await loadUtxos(sourceAddress);

  const utxos = normalizeUtxos(rawUtxos).sort((a, b) => (a.value > b.value ? -1 : a.value < b.value ? 1 : 0));
  const selected = selectUtxos({
    utxos,
    amount: amountSats,
    dust: dustThresholdSats,
    feeRate: feeRateSatsPerVb,
    inputVBytes,
    memoBytes: memoText === undefined ? undefined : memo.length,
  });

  const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
  for (const utxo of selected.utxos) {
    psbt.addInput({
      hash: utxo.txid,
      index: utxo.vout,
      witnessUtxo: {
        script: sourceScript,
        value: utxo.value,
      },
      ...(redeemScript ? { redeemScript } : {}),
    });
  }

  psbt.addOutput({
    address: depositAddress,
    value: amountSats,
  });

  if (memoText !== undefined) {
    const memoOutput = bitcoin.payments.embed({ data: [memo] }).output;
    if (!memoOutput) throw new Error("Unable to build Bitcoin memo output.");
    psbt.addOutput({ script: memoOutput, value: 0n });
  }

  if (selected.change > 0n) {
    psbt.addOutput({
      address: sourceAddress,
      value: selected.change,
    });
  }

  const indexes = selected.utxos.map((_, index) => index);
  if (uniSat) {
    const signed = await uniSat.signPsbt(psbt.toHex(), {
      autoFinalized: true,
      toSignInputs: indexes.map((index) => ({
        index, address: sourceAddress,
        ...(sourceScript[0] === bitcoin.opcodes.OP_1 ? { useTweakedSigner: true } : {}),
      })),
    });
    assertSameUnsignedTx(psbt, bitcoin.Psbt.fromHex(signed));
    onBroadcasting?.();
    return checkedTxid(await uniSat.pushPsbt(signed));
  }
  let signedBytes: Uint8Array;
  if (phantom) {
    signedBytes = await phantom.signPSBT(psbt.toBuffer(), { inputsToSign: [{ address: sourceAddress, signingIndexes: indexes }] });
  } else {
    const result = await xverseRequest(xverse!, "signPsbt", {
      psbt: psbt.toBase64(), signInputs: { [sourceAddress]: indexes }, broadcast: false,
    });
    if (!result || typeof result !== "object" || !("psbt" in result) || typeof result.psbt !== "string")
      throw new Error("Xverse did not return a signed Bitcoin PSBT.");
    signedBytes = bitcoin.Psbt.fromBase64(result.psbt).toBuffer();
  }
  assertSameUnsignedTx(psbt, bitcoin.Psbt.fromBuffer(signedBytes));
  const raw = finalizeSignedPsbt(signedBytes);
  onBroadcasting?.();
  return checkedTxid(await broadcastRawTransaction(raw));
}

function assertSameUnsignedTx(expected: bitcoin.Psbt, signed: bitcoin.Psbt) {
  const a = expected.data.globalMap.unsignedTx.toBuffer(), b = signed.data.globalMap.unsignedTx.toBuffer();
  if (a.length !== b.length || a.some((byte, i) => byte !== b[i]))
    throw new Error("The wallet changed the Bitcoin transaction; nothing was broadcast.");
}

function checkedTxid(txid: string): string {
  if (typeof txid !== "string" || !/^[a-f0-9]{64}$/i.test(txid.trim()))
    throw new Error("Bitcoin broadcaster did not return a BTC transaction id.");
  return txid.trim();
}

export async function recommendedBtcFeeRate(fetcher: typeof fetch = fetch): Promise<{ rate: number; fallback: boolean }> {
  try {
    const response = await fetcher("https://mempool.space/api/v1/fees/recommended");
    if (!response.ok) throw new Error("BTC fee rate unavailable");
    const payload: unknown = await response.json();
    const fastest = payload && typeof payload === "object" && "fastestFee" in payload ? payload.fastestFee : undefined;
    if (typeof fastest !== "number" || !Number.isFinite(fastest) || fastest <= 0) throw new Error("Invalid BTC fee rate");
    return { rate: Math.max(fastest, DEFAULT_FEE_RATE_SATS_PER_VBYTE), fallback: false };
  } catch {
    return { rate: DEFAULT_FEE_RATE_SATS_PER_VBYTE, fallback: true };
  }
}
function getDefaultBtcProvider(kind: BitcoinDepositProviderName): BtcExecutionProvider | undefined {
  if (typeof window === "undefined") return undefined;
  if (kind === "xverse") {
    const active = xverseProvider();
    return active?.canSign ? active.provider : undefined;
  }
  return kind === "unisat" ? window.unisat : window.phantom?.bitcoin;
}

function isUniSatProvider(provider: BtcExecutionProvider | undefined): provider is UniSatBtcProvider {
  return Boolean(provider && "signPsbt" in provider && typeof provider.signPsbt === "function" && typeof provider.pushPsbt === "function");
}

function isPhantomProvider(provider: BtcExecutionProvider | undefined): provider is PhantomBtcProvider {
  return Boolean(provider && "signPSBT" in provider && typeof provider.signPSBT === "function");
}

async function assertMainnet(provider: UniSatBtcProvider) {
  const network = await provider.getNetwork?.();
  if (!network || !/^(livenet|mainnet)$/i.test(network)) {
    throw new Error(`Switch UniSat to Bitcoin mainnet before executing. Current network: ${network}.`);
  }
}

function normalizeUtxos(raw: unknown[]): BtcUtxo[] {
  return raw.map((entry, index) => {
    const item = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
    const txid = readString(item.txid ?? item.txId ?? item.tx_hash ?? item.txHash, `UTXO ${index} txid`);
    if (!/^[0-9a-fA-F]{64}$/.test(txid)) {
      throw new Error(`UTXO ${index} txid is not a 32-byte hex transaction id.`);
    }
    const voutRaw = item.vout ?? item.outputIndex ?? item.index;
    const vout = Number(voutRaw);
    if (!Number.isSafeInteger(vout) || vout < 0) {
      throw new Error(`UTXO ${index} vout is invalid.`);
    }
    const value = readRequiredBigInt(item.satoshis ?? item.value ?? item.amount, `UTXO ${index} value`);
    if (value <= 0n) {
      throw new Error(`UTXO ${index} value must be greater than zero.`);
    }
    return { txid, vout, value };
  });
}

function estimateWitnessInputVBytes(script: Uint8Array): number {
  if (script.length === 22 && script[0] === 0x00 && script[1] === 0x14) {
    return 68;
  }
  if (script.length === 34 && script[0] === 0x51 && script[1] === 0x20) {
    return 58;
  }
  throw new Error("BTC execution supports native SegWit or verified wrapped SegWit payment accounts only.");
}

function selectUtxos(input: { utxos: BtcUtxo[]; amount: bigint; dust: bigint; feeRate: number; inputVBytes: number; memoBytes?: number }) {
  let total = 0n;
  const selected: BtcUtxo[] = [];

  for (const utxo of input.utxos) {
    selected.push(utxo);
    total += utxo.value;
    const withChangeFee = estimateFee({
      inputs: selected.length,
      outputs: input.memoBytes === undefined ? 2 : 3,
      feeRate: input.feeRate,
      inputVBytes: input.inputVBytes,
      memoBytes: input.memoBytes,
    });
    const change = total - input.amount - withChangeFee;
    if (change >= input.dust) {
      return { utxos: selected, fee: withChangeFee, change };
    }

    const noChangeFee = estimateFee({
      inputs: selected.length,
      outputs: input.memoBytes === undefined ? 1 : 2,
      feeRate: input.feeRate,
      inputVBytes: input.inputVBytes,
      memoBytes: input.memoBytes,
    });
    if (total >= input.amount + noChangeFee) {
      return { utxos: selected, fee: noChangeFee, change: 0n };
    }
  }

  throw new Error("Insufficient BTC balance after deposit amount and network fee.");
}

function estimateFee(input: { inputs: number; outputs: number; feeRate: number; inputVBytes: number; memoBytes?: number }): bigint {
  const baseVBytes = 10;
  const paymentOutputVBytes = 43;
  const memoOutputVBytes = input.memoBytes === undefined ? 0 : 11 + input.memoBytes;
  const outputVBytes = (input.outputs - (input.memoBytes === undefined ? 0 : 1)) * paymentOutputVBytes + memoOutputVBytes;
  const vbytes = baseVBytes + input.inputs * input.inputVBytes + outputVBytes;
  return BigInt(Math.ceil(vbytes * input.feeRate));
}

async function fetchBitcoinUtxos(address: string): Promise<unknown[]> {
  const response = await fetch(`https://mempool.space/api/address/${encodeURIComponent(address)}/utxo`, {
    headers: {
      Accept: "application/json",
    },
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Unable to fetch BTC UTXOs (${response.status}): ${body || response.statusText}`);
  }
  const payload = await response.json();
  if (!Array.isArray(payload)) {
    throw new Error("BTC UTXO endpoint returned an invalid response.");
  }
  return payload;
}

function finalizeBitcoinPsbt(signedPsbt: Uint8Array): string {
  const psbt = bitcoin.Psbt.fromBuffer(signedPsbt, {
    network: bitcoin.networks.bitcoin,
  });
  psbt.data.inputs.forEach((input, index) => {
    if (!input.finalScriptWitness && !input.finalScriptSig) psbt.finalizeInput(index);
  });
  return psbt.extractTransaction().toHex();
}

async function broadcastBitcoinRawTransaction(rawTxHex: string): Promise<string> {
  const response = await fetch("https://mempool.space/api/tx", {
    method: "POST",
    headers: {
      "Content-Type": "text/plain",
      Accept: "text/plain",
    },
    body: rawTxHex,
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`Unable to broadcast BTC transaction (${response.status}): ${body || response.statusText}`);
  }
  return body.trim();
}

function readString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} is required.`);
  return value.trim();
}
function readRequiredBigInt(value: unknown, label: string): bigint {
  if ((typeof value === "bigint" && value > 0n) || (typeof value === "number" && Number.isSafeInteger(value) && value > 0))
    return BigInt(value);
  if (typeof value === "string" && /^[0-9]+$/.test(value.trim()) && BigInt(value.trim()) > 0n) return BigInt(value.trim());
  throw new Error(`${label} must be a positive integer string.`);
}
