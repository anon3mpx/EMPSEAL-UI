import { expect, it } from "vitest";
import { NON_EVM_CHAIN_IDS as IDS } from "@/lib/wallet/chainKind";
import { base58CheckEncode } from "@/lib/wallet/codec/base58check";
import { caip2OfChainId } from "./nonEvm";
import { nextWalletAction, requiredWallets, sourceActionForSteps } from "./requiredWallets";
import type { CrossWalletAccount } from "./useCrossWallets";
import { corridorMap } from "./useV2Corridors";

const BASE = 8453, ARB = 42161;
const EVM = "0x0123456789abcdef0123456789abcdef01234567";
const BTC = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
const SOL = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const OTHER_SOL = "AKnL4NNf3DGWZJS6cPknBuEGnVsV4A4m5tgebLHaRSZ9";
const ADA = "addr1vyu7dvsylnvqky62napq5ggqm3cvvskqmvxn25ckr393tzgm64zra";
const deposit = sourceActionForSteps([{ walletMode: "external-wallet", readiness: "executable" }]);
const review = { phase: "review", sourceAction: deposit, destinationSwap: false } as const;
const quote = { phase: "quote", destinationSwap: false } as const;
const none = () => false;
const evm = (id: number, address = EVM): CrossWalletAccount => ({
  chain: caip2OfChainId(id)!, kind: "evm", address, brand: "Fixture", providerId: "fixture", actions: ["address", "evm-sign"],
});

it("EVM → EVM needs only the EVM wallet", () => {
  const requirements = requiredWallets(BASE, ARB, quote);
  expect(requirements).toMatchObject({ source: "evm", sourceAction: "evm-sign", destinationAction: "address" });
  expect(nextWalletAction(requirements, { canConnect: () => true })).toEqual({ kind: "connect-source", label: "Connect Base wallet" });
  expect(nextWalletAction(requirements, { source: evm(BASE), sourceAddress: EVM, recipient: EVM, canConnect: () => true }).kind).toBe("ready");
});

it("BTC → Base accepts a valid refund address for an external deposit and asks for a recipient if none is selected", () => {
  const requirements = requiredWallets(IDS.BTC, BASE, review);
  const wallets = { sourceAddress: BTC, canConnect: () => true };
  expect(nextWalletAction(requirements, wallets)).toEqual({ kind: "enter-destination", label: "Add recipient on Base" });
  expect(nextWalletAction(requirements, { ...wallets, recipient: EVM }).kind).toBe("ready");
});

it("a supported native-to-native deposit fixture never asks for an EVM wallet", () => {
  const requirements = requiredWallets(IDS.BTC, IDS.SOL, review);
  expect(nextWalletAction(requirements, { sourceAddress: BTC, canConnect: none })).toEqual({ kind: "enter-destination", label: "Add recipient on Solana" });
  expect(nextWalletAction(requirements, { sourceAddress: BTC, recipient: SOL, canConnect: none }).kind).toBe("ready");
});

it("LTC → Base can proceed to external deposit instructions without a Litecoin connector", () => {
  const requirements = requiredWallets(IDS.LTC, BASE, review);
  const wallets = { recipient: EVM, canConnect: none };
  expect(nextWalletAction(requirements, wallets)).toEqual({ kind: "enter-source", label: "Enter Litecoin address" });
  expect(nextWalletAction(requirements, { ...wallets, sourceAddress: base58CheckEncode(0x30, new Uint8Array(20)) }).kind).toBe("ready");
});

it("a pasted Solana sender can quote and is prompted for a matching sign-only wallet at review", () => {
  const wallets = { sourceAddress: SOL, recipient: EVM, canConnect: () => true };
  const sourceAction = sourceActionForSteps([
    { walletMode: "evm-signer", readiness: "informational" },
    { walletMode: "solana-signer", readiness: "executable" },
  ]);
  const requirements = requiredWallets(IDS.SOL, BASE, { ...review, sourceAction });
  expect(nextWalletAction(requiredWallets(IDS.SOL, BASE, quote), wallets).kind).toBe("ready");
  expect(nextWalletAction(requirements, wallets)).toEqual({ kind: "connect-source", label: "Connect Solana wallet" });
  const source = { chain: caip2OfChainId(IDS.SOL)!, kind: "solana", address: SOL, brand: "Fixture", providerId: "fixture", actions: ["address"] } as const;
  expect(nextWalletAction(requirements, { ...wallets, source }).kind).toBe("connect-source");
  const signer = { ...source, actions: ["address", "solana-sign-only"] } as const;
  expect(nextWalletAction(requirements, { ...wallets, source: { ...signer, address: OTHER_SOL } }).kind).toBe("connect-source");
  expect(nextWalletAction(requirements, { ...wallets, source: signer }).kind).toBe("ready");
});

it("Cardano is offered as a destination only", () => {
  const base = caip2OfChainId(BASE)!, ada = caip2OfChainId(IDS.ADA)!;
  const corridors = corridorMap([
    { from: base, to: ada, executableAutomatic: 1 },
    { from: ada, to: base, executableAutomatic: 0 },
  ]);
  expect(corridors.get(BASE)?.has(IDS.ADA)).toBe(true);
  expect(corridors.has(IDS.ADA)).toBe(false);
  const requirements = requiredWallets(BASE, IDS.ADA, quote);
  expect(nextWalletAction(requirements, { source: evm(BASE), sourceAddress: EVM, canConnect: none })).toEqual({ kind: "enter-destination", label: "Add recipient on Cardano" });
  expect(nextWalletAction(requirements, { source: evm(BASE), sourceAddress: EVM, recipient: ADA, canConnect: none }).kind).toBe("ready");
});

it("swap tail marks the destination as must-sign and a different connected account cannot sign it", () => {
  const requirements = requiredWallets(IDS.BTC, BASE, { ...review, destinationSwap: true });
  const wallets = { sourceAddress: BTC, recipient: EVM, canConnect: () => true };
  expect(requirements.destinationAction).toBe("evm-sign");
  expect(nextWalletAction(requirements, { ...wallets, destination: evm(BASE, "0x2222222222222222222222222222222222222222") })).toEqual({ kind: "connect-destination", label: "Connect Base wallet" });
  expect(nextWalletAction(requirements, { ...wallets, destination: evm(ARB) }).kind).toBe("connect-destination");
  expect(nextWalletAction(requirements, { ...wallets, destination: evm(BASE, EVM.toUpperCase().replace("0X", "0x")) }).kind).toBe("ready");
});

it("EVM to EVM needs only the source wallet and no typed recipient", () => {
  const requirements = requiredWallets(BASE, ARB, quote);
  expect(nextWalletAction(requirements, { canConnect: () => true }).kind).toBe("connect-source");
  expect(nextWalletAction(requirements, { source: evm(BASE), sourceAddress: EVM, canConnect: () => true }).kind).toBe("ready");
});

it("a cross-family route still asks for a recipient", () => {
  const requirements = requiredWallets(BASE, IDS.SOL, quote);
  expect(nextWalletAction(requirements, { source: evm(BASE), sourceAddress: EVM, canConnect: none }).kind).toBe("enter-destination");
});
