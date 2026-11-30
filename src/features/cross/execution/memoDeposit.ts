import { NON_EVM_CHAIN_IDS as IDS } from "@/lib/wallet/chainKind";
import { cosmosMemoProvider } from "@/lib/wallet/adapters/impl/cosmos";
import { tronMemoProvider } from "@/lib/wallet/adapters/impl/tron";
import { xrpMemoProvider } from "@/lib/wallet/adapters/impl/xrp";
import { addressValidFor, caip2OfChainId, nativeAssetOf, nativeDecimals } from "../v2/nonEvm";
import type { DepositInstruction } from "../v2/planCheck";
import type { CrossWalletAccount } from "../v2/useCrossWallets";

interface MemoDepositInput {
  account: CrossWalletAccount;
  instruction: DepositInstruction;
  expectedSourceAddress: string;
  onBroadcasting: () => void;
}
export interface MemoPayment {
  from: string;
  to: string;
  amount: string;
  memo: string;
  brand: string;
  checkExpiry: () => void;
  onBroadcasting: () => void;
}

function paymentKind(account: CrossWalletAccount, i: DepositInstruction) {
  const id = i.chainId;
  if (id === undefined || i.chain !== account.chain || i.chain !== caip2OfChainId(id) ||
      i.asset !== nativeAssetOf(id) || i.decimals !== nativeDecimals(id) ||
      !/^[1-9][0-9]{0,19}$/.test(i.amount)) return;
  const amount = BigInt(i.amount);
  if (id === IDS.COSMOS && account.kind === "cosmos" && account.address.startsWith("cosmos1") && i.address.startsWith("cosmos1") &&
      amount <= 0xffff_ffff_ffff_ffffn && ["Keplr", "Leap"].includes(account.brand)) return "cosmos";
  if (id === IDS.TRON && account.kind === "tron" && account.brand === "TronLink" && amount <= BigInt(Number.MAX_SAFE_INTEGER)) return "tron";
  if (id === IDS.XRP && account.kind === "xrp" && account.brand === "Crossmark" && amount <= 100_000_000_000_000_000n) return "xrp";
}

function matchesSource(account: CrossWalletAccount, address: string | undefined) {
  return account.address === address && account.actions.includes("memo-deposit") &&
    account.providerId === `native:${account.kind}:${account.brand.toLowerCase()}`;
}

export function canSendMemoDeposit({ account, instruction, expectedSourceAddress }: {
  account?: CrossWalletAccount; instruction: DepositInstruction; expectedSourceAddress?: string;
}): boolean {
  if (!account || !matchesSource(account, expectedSourceAddress)) return false;
  switch (paymentKind(account, instruction)) {
    case "cosmos": return !!cosmosMemoProvider(account.brand);
    case "tron": return tronMemoProvider()?.defaultAddress.base58 === account.address;
    case "xrp": {
      const session = xrpMemoProvider()?.sdk.session;
      return session?.address === account.address && session.network?.type === "main" && session.network.protocol === "xrpl";
    }
    default: return false;
  }
}

export async function sendMemoDeposit({ account, instruction: i, expectedSourceAddress, onBroadcasting }: MemoDepositInput): Promise<{ txid: string }> {
  const expiresAt = i.expiresAt;
  const checkExpiry = () => {
    if (!Number.isFinite(expiresAt) || Date.now() >= expiresAt * 1000) throw new Error("Deposit quote expired; do not send funds.");
  };
  checkExpiry();
  if (!matchesSource(account, expectedSourceAddress)) throw new Error("The wallet does not match the committed source.");
  const kind = paymentKind(account, i), id = i.chainId;
  if (!kind || id === undefined || !addressValidFor(id, account.address) || !addressValidFor(id, i.address) || account.address === i.address)
    throw new Error("This deposit cannot be sent by this wallet. Use the external instructions.");
  const memo = i.memo ?? "";
  const bytes = new TextEncoder().encode(memo);
  if (new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes) !== memo)
    throw new Error("The deposit memo cannot be encoded unchanged.");
  const payment = { from: account.address, to: i.address, amount: i.amount, memo, brand: account.brand, checkExpiry, onBroadcasting };
  // Load only the selected chain's transaction codec and RPC client when paying.
  const txid = kind === "cosmos" ? await (await import("./cosmosMemoDeposit")).sendCosmosMemo(payment)
    : kind === "tron" ? await (await import("./tronMemoDeposit")).sendTronMemo(payment)
      : await (await import("./xrpMemoDeposit")).sendXrpMemo(payment);
  if (!/^[a-f0-9]{64}$/i.test(txid)) throw new Error("The node did not return a deposit transaction ID.");
  return { txid };
}
