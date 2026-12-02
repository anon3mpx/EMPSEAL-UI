import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256, stringToHex } from "viem";
import { createHash, webcrypto } from "node:crypto";
import { TxBody } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { encode } from "ripple-binary-codec";
import { sendMemoDeposit } from "./memoDeposit";
import type { CrossWalletAccount } from "../v2/useCrossWallets";
import type { DepositInstruction } from "../v2/planCheck";
import { NON_EVM_CHAIN_IDS as IDS } from "@/lib/wallet/chainKind";
import { bech32Encode } from "@/lib/wallet/codec/bech32";
import { base58CheckEncode } from "@/lib/wallet/codec/base58check";

const mocks = vi.hoisted(() => ({ stargate: vi.fn() }));
vi.mock("@cosmjs/stargate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@cosmjs/stargate")>()),
  SigningStargateClient: { connectWithSigner: mocks.stargate },
}));
const memo = "=:ETH.ETH:0x123 : memo 0x💫 ";
const hash = "ab".repeat(32);
const atom = "cosmos1skjwj5whet0lpe65qaq4rpq03hjxlwd9nf39lk";
const vaultAtom = bech32Encode("cosmos", Array(32).fill(0));
const trx = base58CheckEncode(0x41, new Uint8Array(20).fill(0x11));
const vaultTrx = base58CheckEncode(0x41, new Uint8Array(20).fill(0xaa));
const xrp = "rUmoi1vt8apeKsqFYKMRSiMvWixFDMC8Jz";
const vaultXrp = "rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh";
const memoHex = stringToHex(memo).slice(2);
const source = (kind: CrossWalletAccount["kind"], chain: string, brand: string, address: string): CrossWalletAccount => ({
  kind, chain, brand, address, providerId: `native:${kind}:${brand.toLowerCase()}`, actions: ["address", "memo-deposit"],
});
const instruction = (chain: string, chainId: number, slip44: number, address: string): DepositInstruction => ({
  chain, chainId, address, amount: "1234567", memo, decimals: 6, stepId: "deposit",
  asset: `${chain}/slip44:${slip44}`, expiresAt: Math.floor(Date.now() / 1000) + 600,
});
function input(account: CrossWalletAccount, instruction: DepositInstruction) {
  return { account, instruction, expectedSourceAddress: account.address, onBroadcasting: vi.fn() };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe("cosmos", () => {
  const chain = "cosmos:cosmoshub-4";
  it.each(["Keplr", "Leap"])("sends with the memo unchanged (%s)", async (brand) => {
    const sign = vi.fn(async (_signer, messages: readonly { typeUrl: string; value: MsgSend }[], _fee, actualMemo) => ({
      authInfoBytes: Uint8Array.of(1), signatures: [new Uint8Array(64)],
      bodyBytes: TxBody.encode(TxBody.fromPartial({ memo: actualMemo, messages: messages.map((m) => ({ typeUrl: m.typeUrl, value: MsgSend.encode(m.value).finish() })) })).finish(),
    }));
    const broadcastTxSync = vi.fn().mockResolvedValue(hash);
    const getKey = vi.fn().mockResolvedValue({ bech32Address: atom });
    vi.stubGlobal(brand.toLowerCase(), { getKey, getOfflineSigner: () => signer });
    const signer = { getAccounts: async () => [{ address: atom }], signDirect: vi.fn() };
    mocks.stargate.mockResolvedValue({ getChainId: async () => "cosmoshub-4", getSequence: async () => ({ accountNumber: 1n, sequence: 2 }),
      simulate: async () => 100_000, sign, broadcastTxSync, disconnect: vi.fn() });
    const i = input(source("cosmos", chain, brand, atom), instruction(chain, IDS.COSMOS, 118, vaultAtom));
    await expect(sendMemoDeposit(i)).resolves.toEqual({ txid: hash });
    expect(sign).toHaveBeenCalledWith(atom, [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: atom, toAddress: vaultAtom, amount: [{ denom: "uatom", amount: i.instruction.amount }] } }], expect.any(Object), memo, expect.objectContaining({ chainId: "cosmoshub-4" }));
    expect(i.onBroadcasting.mock.invocationCallOrder[0]).toBeLessThan(broadcastTxSync.mock.invocationCallOrder[0]!);
  });
  it("refuses an expired deposit or a signer that differs from the committed source", async () => {
    const i = input(source("cosmos", chain, "Keplr", atom), instruction(chain, IDS.COSMOS, 118, vaultAtom));
    const getOfflineSigner = vi.fn();
    vi.stubGlobal("keplr", { getKey: async () => ({ bech32Address: vaultAtom }), getOfflineSigner });
    await expect(sendMemoDeposit({ ...i, instruction: { ...i.instruction, expiresAt: 1 } })).rejects.toThrow(/expired/i);
    await expect(sendMemoDeposit(i)).rejects.toThrow(/match.*source/i);
    expect(getOfflineSigner).not.toHaveBeenCalled();
  });
});

describe("tron", () => {
  function setup() {
    const chain = "tron:728126428";
    const tx = { txID: sha256("0x1234").slice(2), raw_data_hex: "1234", raw_data: {
      expiration: Date.now() + 60_000,
      contract: [{ type: "TransferContract", parameter: { value: { owner_address: `41${"11".repeat(20)}`, to_address: `41${"aa".repeat(20)}`, amount: 1234567 } } }],
    } };
    const sendTrx = vi.fn().mockResolvedValue(tx);
    const addUpdateData = vi.fn().mockResolvedValue({ ...tx, raw_data: { ...tx.raw_data, data: memoHex } });
    const sign = vi.fn(async (value) => ({ ...value, signature: ["11".repeat(65)] }));
    const sendRawTransaction = vi.fn().mockResolvedValue({ result: true, transaction: tx });
    vi.stubGlobal("tron", { isTronLink: true, tronWeb: { defaultAddress: { base58: trx }, transactionBuilder: { sendTrx, addUpdateData },
      utils: { transaction: { txCheck: () => true } },
      trx: { sign, sendRawTransaction, getBlock: async () => ({ blockID: "00000000000000001ebf88508a03865c71d452e25f4d51194196a1d22b6653dc" }) } } });
    return { i: input(source("tron", chain, "TronLink", trx), instruction(chain, IDS.TRON, 195, vaultTrx)), tx, sendTrx, addUpdateData, sign, sendRawTransaction };
  }
  it("preserves the committed amount, address and memo", async () => {
    const s = setup();
    await expect(sendMemoDeposit(s.i)).resolves.toEqual({ txid: s.tx.txID });
    expect(s.sendTrx).toHaveBeenCalledWith(vaultTrx, 1234567, trx);
    expect(s.addUpdateData).toHaveBeenCalledWith(s.tx, memoHex, "hex");
    expect(s.sendRawTransaction).toHaveBeenCalledWith(expect.objectContaining({ raw_data: expect.objectContaining({ data: memoHex }) }));
  });
  it("does not broadcast a signed transaction with changed bytes", async () => {
    const s = setup();
    s.sign.mockImplementationOnce(async (value) => ({ ...value, raw_data_hex: "5678", signature: ["11".repeat(65)] }));
    await expect(sendMemoDeposit(s.i)).rejects.toThrow(/changed/i);
    expect(s.sendRawTransaction).not.toHaveBeenCalled();
  });
});

describe("xrp", () => {
  function setup(requireTag = false) {
    const chain = "xrpl:0";
    const signAndWait = vi.fn(async (tx) => ({ response: { data: { meta: { isSuccess: true }, txBlob: encode({
      ...tx, Sequence: 1, Fee: "12", SigningPubKey: `02${"ab".repeat(32)}`, TxnSignature: "ab".repeat(64),
    }) } } }));
    const rpc = vi.fn(async (_url: string, req: RequestInit) => {
      const { method, params } = JSON.parse(req.body as string);
      return new Response(JSON.stringify({ result: method === "account_info"
        ? { status: "success", validated: true, account_data: { Account: vaultXrp, Flags: requireTag ? 0x20000 : 0 } }
        : { status: "success", engine_result: "tesSUCCESS", tx_json: {
          hash: createHash("sha512").update(`54584e00${params[0].tx_blob}`, "hex").digest("hex").slice(0, 64).toUpperCase(),
        } } }));
    });
    vi.stubGlobal("xrpl", { isCrossmark: true, crossmark: { async: { signInAndWait: vi.fn(), signAndWait }, session: { address: xrp, network: { type: "main", protocol: "xrpl" } } } });
    vi.stubGlobal("fetch", rpc);
    vi.stubGlobal("crypto", webcrypto);
    return { i: input(source("xrp", chain, "Crossmark", xrp), instruction(chain, IDS.XRP, 144, vaultXrp)), signAndWait, rpc };
  }
  it("preserves the payment memo and blocks a route whose required tag cannot be represented", async () => {
    const s = setup();
    await expect(sendMemoDeposit(s.i)).resolves.toEqual({ txid: expect.stringMatching(/^[A-F0-9]{64}$/) });
    expect(s.signAndWait.mock.calls[0]![0]).toEqual({ TransactionType: "Payment", Account: xrp, Destination: vaultXrp, Amount: "1234567", Memos: [{ Memo: { MemoData: memoHex.toUpperCase() } }] });
    expect(s.rpc).toHaveBeenCalledTimes(2);
    const blocked = setup(true);
    await expect(sendMemoDeposit(blocked.i)).rejects.toThrow(/destination tag/i);
    expect(blocked.signAndWait).not.toHaveBeenCalled();
    expect(blocked.i.onBroadcasting).not.toHaveBeenCalled();
  });
});
