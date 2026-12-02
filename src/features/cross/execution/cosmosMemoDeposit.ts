import { calculateFee, GasPrice, SigningStargateClient } from "@cosmjs/stargate";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { TxBody, TxRaw } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { cosmosMemoProvider } from "@/lib/wallet/adapters/impl/cosmos";
import type { MemoPayment } from "./memoDeposit";

const CHAIN_ID = "cosmoshub-4";
// Cosmos chain-registry: PublicNode mainnet RPC and average gas price 0.025 uatom/gas.
const RPC = "https://cosmos-rpc.publicnode.com";
const GAS_PRICE = GasPrice.fromString("0.025uatom");
const SEND = "/cosmos.bank.v1beta1.MsgSend";

export async function sendCosmosMemo(payment: MemoPayment): Promise<string> {
  const { from, to, amount, memo, brand, checkExpiry, onBroadcasting } = payment;
  const connected = cosmosMemoProvider(brand);
  if (!connected) throw new Error("Reconnect a Cosmos Hub wallet that supports transaction signing.");
  async function checkAccount() {
    if (!connected || cosmosMemoProvider(brand)?.provider !== connected.provider ||
        (await connected.provider.getKey(CHAIN_ID)).bech32Address !== from)
      throw new Error("The Cosmos signer does not match the committed source.");
    checkExpiry();
  }
  await checkAccount();
  const signer = connected.offlineSigner(CHAIN_ID, { preferNoSetMemo: true, preferNoSetFee: true });
  const client = await SigningStargateClient.connectWithSigner(RPC, signer);
  try {
    if (await client.getChainId() !== CHAIN_ID) throw new Error("Cosmos RPC is not on Cosmos Hub mainnet.");
    const sequence = await client.getSequence(from);
    if (!(await signer.getAccounts()).some((account) => account.address === from))
      throw new Error("The Cosmos signer does not match the committed source.");
    const value = { fromAddress: from, toAddress: to, amount: [{ denom: "uatom", amount }] };
    const messages = [{ typeUrl: SEND, value }];
    const gas = await client.simulate(from, messages, memo);
    const fee = calculateFee(Math.ceil(gas * 1.3), GAS_PRICE);
    await checkAccount();
    const signed = await client.sign(from, messages, fee, memo, { ...sequence, chainId: CHAIN_ID });
    await checkAccount();
    const body = TxBody.decode(signed.bodyBytes);
    const msg = body.messages[0];
    const expected = MsgSend.encode(value).finish();
    if (body.memo !== memo || body.messages.length !== 1 || msg?.typeUrl !== SEND ||
        msg.value.length !== expected.length || expected.some((byte, index) => byte !== msg.value[index]) ||
        body.extensionOptions.length || body.nonCriticalExtensionOptions.length ||
        signed.signatures.length !== 1 || signed.signatures[0]?.length !== 64)
      throw new Error("The wallet changed the Cosmos deposit transaction or did not sign it.");
    const bytes = TxRaw.encode(signed).finish();
    onBroadcasting();
    return await client.broadcastTxSync(bytes);
  } finally {
    client.disconnect();
  }
}
