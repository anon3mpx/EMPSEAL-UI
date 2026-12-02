import { bech32Encode, convertBits } from "../../codec/bech32";
import { walletError } from "../errors";
import type { WalletAdapter } from "../types";

// CIP-30 enable/getNetworkId/getChangeAddress; keys from the Cardano Foundation wallet registry.
// Only a CIP-19 mainnet payment address is eligible; no address-signing or source route is exposed.
interface Cip30Provider {
  enable(): Promise<{ getNetworkId(): Promise<number>; getChangeAddress(): Promise<string> }>;
}
function providerFor(key: string): Cip30Provider | undefined {
  if (typeof window === "undefined") return;
  const provider = (window as unknown as { cardano?: Record<string, Cip30Provider> }).cardano?.[key];
  return typeof provider?.enable === "function" ? provider : undefined;
}

function paymentAddress(hex: unknown): string {
  if (typeof hex !== "string" || !/^(?:[a-f\d]{2}){29,57}$/i.test(hex))
    throw walletError("UNKNOWN", "The wallet did not return a Cardano payment address.");
  const bytes = hex.match(/../g)!.map((b) => parseInt(b, 16));
  const header = bytes[0]!;
  if ((header & 0xf) !== 1) throw walletError("WRONG_NETWORK", "Switch the wallet to Cardano mainnet.");
  const type = header >> 4;
  // Base and enterprise addresses have fixed sizes. Legacy pointer/stake/Byron addresses are not accepted.
  if (!(type <= 3 && bytes.length === 57) && !((type === 6 || type === 7) && bytes.length === 29))
    throw walletError("UNKNOWN", "Choose a Cardano Shelley payment address.");
  return bech32Encode("addr", convertBits(bytes, 8, 5, true)!);
}

const supported = [
  ["eternl", "Eternl", "https://eternl.io/"],
  ["lace", "Lace", "https://www.lace.io/"],
  ["yoroi", "Yoroi", "https://www.yoroi-wallet.com/"],
] as const;

export const adapters: WalletAdapter[] = supported.map(([key, brand, installUrl]) => ({
  kind: "ada", brand, installUrl,
  isInstalled: () => !!providerFor(key),
  async connect() {
    const provider = providerFor(key);
    if (!provider) throw walletError("NOT_INSTALLED", `Install ${brand} to connect Cardano.`);
    let api: Awaited<ReturnType<Cip30Provider["enable"]>>;
    try { api = await provider.enable(); } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === -3)
        throw walletError("USER_REJECTED", "Connection cancelled.");
      throw walletError("UNKNOWN", `Could not connect ${brand}.`, error);
    }
    if (await api.getNetworkId() !== 1) throw walletError("WRONG_NETWORK", `Switch ${brand} to Cardano mainnet.`);
    return { address: paymentAddress(await api.getChangeAddress()), actions: ["address"] };
  },
}));
