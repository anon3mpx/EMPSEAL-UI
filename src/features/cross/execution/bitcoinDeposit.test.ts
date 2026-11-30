import * as bitcoin from "bitcoinjs-lib";
import { describe, expect, it, vi } from "vitest";
import { recommendedBtcFeeRate, sendBitcoinDeposit, type UniSatBtcProvider } from "./bitcoinDeposit";

const sourceAddress = bitcoin.payments.p2wpkh({ hash: new Uint8Array(20).fill(1) }).address!;
const depositAddress = bitcoin.payments.p2wpkh({ hash: new Uint8Array(20).fill(2) }).address!;
function setup() {
  let psbtHex = "";
  const provider: UniSatBtcProvider = {
    getNetwork: vi.fn().mockResolvedValue("livenet"),
    getAccounts: vi.fn().mockResolvedValue([sourceAddress]),
    getBitcoinUtxos: vi.fn().mockResolvedValue([{ txid: "ab".repeat(32), vout: 0, value: "125000" }]),
    signPsbt: vi.fn(async (hex) => {
      psbtHex = hex;
      return hex;
    }),
    pushPsbt: vi.fn().mockResolvedValue("cd".repeat(32)),
  };
  return {
    provider,
    psbt: () => bitcoin.Psbt.fromHex(psbtHex),
    input: { depositAddress, amountSats: 12345n, sourceAddress, providerName: "unisat" as const, feeRateSatsPerVb: 8, provider },
  };
}
describe("Bitcoin deposits", () => {
  it("signals broadcasting after signing and before the push", async () => {
    const s = setup();
    const order: string[] = [];
    vi.mocked(s.provider.signPsbt).mockImplementation(async (hex) => (order.push("sign"), hex));
    vi.mocked(s.provider.pushPsbt).mockImplementation(async () => (order.push("push"), "cd".repeat(32)));
    await sendBitcoinDeposit({ ...s.input, onBroadcasting: () => order.push("broadcasting") });
    expect(order).toEqual(["sign", "broadcasting", "push"]);
  });
  it("a rejected signature never signals broadcasting", async () => {
    const s = setup();
    vi.mocked(s.provider.signPsbt).mockRejectedValue(new Error("User rejected"));
    const onBroadcasting = vi.fn();
    await expect(sendBitcoinDeposit({ ...s.input, onBroadcasting })).rejects.toThrow("User rejected");
    expect(onBroadcasting).not.toHaveBeenCalled();
  });
  it("no memo means no OP_RETURN", async () => {
    const s = setup();
    await sendBitcoinDeposit(s.input);
    expect(s.psbt().txOutputs.map((o) => o.address)).toEqual([depositAddress, sourceAddress]);
    expect(s.psbt().txOutputs.some((o) => o.script[0] === 0x6a)).toBe(false);
  });
  it("memo adds one zero-value OP_RETURN", async () => {
    const s = setup();
    await sendBitcoinDeposit({ ...s.input, memo: "=:BTC.BTC:refund" });
    const outputs = s.psbt().txOutputs;
    expect(outputs.map((o) => o.address)).toEqual([depositAddress, undefined, sourceAddress]);
    expect(outputs[1]!.script[0]).toBe(0x6a);
    expect(outputs[1]!.value).toBe(0n);
  });
  it("deposit output pays the exact amount", async () => {
    const s = setup();
    await sendBitcoinDeposit(s.input);
    expect(s.psbt().txOutputs[0]!.value).toBe(12345n);
  });
  it("refuses a non-witness source", async () => {
    const s = setup();
    const legacy = bitcoin.payments.p2pkh({ hash: new Uint8Array(20).fill(3) }).address!;
    vi.mocked(s.provider.getAccounts!).mockResolvedValue([legacy]);
    await expect(sendBitcoinDeposit({ ...s.input, sourceAddress: legacy })).rejects.toThrow(/SegWit/);
    expect(s.provider.signPsbt).not.toHaveBeenCalled();
  });
  it("refuses memos over 80 bytes", async () => {
    const s = setup();
    await expect(sendBitcoinDeposit({ ...s.input, memo: "a".repeat(81) })).rejects.toThrow(/memo.*large/i);
    expect(s.provider.signPsbt).not.toHaveBeenCalled();
  });
  it("fee rate floor", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ fastestFee: 3 }) });
    expect(await recommendedBtcFeeRate(fetcher)).toEqual({ rate: 8, fallback: false });
    fetcher.mockRejectedValue(new Error("offline"));
    expect(await recommendedBtcFeeRate(fetcher)).toEqual({ rate: 8, fallback: true });
  });
});

describe("Xverse BTC deposits", () => {
  const pubkey = "0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798";
  const redeem = bitcoin.payments.p2wpkh({ pubkey: Uint8Array.from(pubkey.match(/../g)!, (hex) => parseInt(hex, 16)) });
  const payment = bitcoin.payments.p2sh({ redeem });
  const address = payment.address!;
  const memo = "=:ETH.ETH:0x1111111111111111111111111111111111111111";
  function setupXverse(mutate?: (psbt: bitcoin.Psbt) => void, active = address) {
    const sign = vi.fn(({ psbt, signInputs, broadcast }: { psbt: string; signInputs: Record<string, number[]>; broadcast: boolean }) => {
      expect(signInputs).toEqual({ [address]: [0] });
      expect(broadcast).toBe(false);
      const partial = bitcoin.Psbt.fromBase64(psbt);
      mutate?.(partial);
      // Use an already-finalized wallet response, no live key or broadcast.
      const pubkeyBytes = redeem.pubkey!;
      partial.updateInput(0, { finalScriptSig: bitcoin.script.compile([redeem.output!]), finalScriptWitness: Uint8Array.from([2, 1, 1, pubkeyBytes.length, ...pubkeyBytes]) });
      return { psbt: partial.toBase64() };
    });
    const request = vi.fn(async (method: string, params: unknown) => ({
      jsonrpc: "2.0", id: 1, result: method === "wallet_getAccount"
        ? { network: { bitcoin: { name: "Mainnet" } }, addresses: [
            { address: sourceAddress, purpose: "ordinals" }, { address: active, purpose: "payment", publicKey: pubkey },
          ] }
        : sign(params as Parameters<typeof sign>[0]),
    }));
    const loadUtxos = vi.fn().mockResolvedValue([{ txid: "ab".repeat(32), vout: 0, value: "125000" }]);
    const broadcastRawTransaction = vi.fn().mockResolvedValue("cd".repeat(32));
    const onBroadcasting = vi.fn();
    const input = { depositAddress, sourceAddress: address, amountSats: 12345n, memo, feeRateSatsPerVb: 8,
      providerName: "xverse" as const, provider: { request }, loadUtxos, broadcastRawTransaction, onBroadcasting };
    return { input, request, sign, loadUtxos, broadcastRawTransaction, onBroadcasting };
  }
  it("the PSBT sent through a verified connector preserves the deposit amount and memo output", async () => {
    const s = setupXverse();
    await expect(sendBitcoinDeposit(s.input)).resolves.toBe("cd".repeat(32));
    expect(s.loadUtxos).toHaveBeenCalledWith(address);
    const signed = bitcoin.Transaction.fromHex(s.broadcastRawTransaction.mock.calls[0]![0] as string);
    expect(signed.outs[0]).toEqual({ script: bitcoin.address.toOutputScript(depositAddress), value: 12345n });
    expect(signed.outs[1]).toEqual({ script: Uint8Array.of(0x6a, memo.length, ...Array.from(memo, (c) => c.charCodeAt(0))), value: 0n });
    expect(signed.outs[2]!.script).toEqual(payment.output);
    expect(s.onBroadcasting.mock.invocationCallOrder[0]).toBeLessThan(s.broadcastRawTransaction.mock.invocationCallOrder[0]!);
  });
  it("refuses changed unsigned transaction bytes before broadcasting", async () => {
    const s = setupXverse((psbt) => psbt.setLocktime(1));
    await expect(sendBitcoinDeposit(s.input)).rejects.toThrow(/changed the Bitcoin transaction/i);
    expect(s.onBroadcasting).not.toHaveBeenCalled();
    expect(s.broadcastRawTransaction).not.toHaveBeenCalled();
  });
  it("refuses a different active payment account before signing or loading UTXOs", async () => {
    const s = setupXverse(undefined, sourceAddress);
    await expect(sendBitcoinDeposit(s.input)).rejects.toThrow(/payment account does not match/i);
    expect(s.sign).not.toHaveBeenCalled();
    expect(s.loadUtxos).not.toHaveBeenCalled();
  });
});
