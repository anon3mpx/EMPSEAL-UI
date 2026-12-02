import { xrpValidator } from "../../validators/xrp";
import { walletError } from "../errors";
import type { WalletAdapter } from "../types";

// docs.crossmark.io/installing and /async/signInAndWait; the published SDK types
// provide response.data.{address,network,meta}; signAndWait returns a signed txBlob.
type CrossmarkNetwork = { protocol?: string; type?: string };
interface CrossmarkSigned {
  response?: { data?: { txBlob?: string; meta?: { isSuccess?: boolean; isRejected?: boolean } } };
}
interface Crossmark {
  async?: {
    signInAndWait(): Promise<{ response?: { data?: {
      address?: string;
      network?: CrossmarkNetwork;
      meta?: { isRejected?: boolean; isSuccess?: boolean };
    } } }>;
    signAndWait?(tx: object, options: { isModifiable: false }): Promise<CrossmarkSigned>;
  };
  session?: { address?: string; network?: CrossmarkNetwork };
}
function crossmarkProvider() {
  if (typeof window === "undefined") return;
  const xrpl = (window as unknown as { xrpl?: { isCrossmark?: boolean; crossmark?: Crossmark } }).xrpl;
  const api = xrpl?.crossmark;
  return xrpl?.isCrossmark && typeof api?.async?.signInAndWait === "function" ? api : undefined;
}

export function xrpMemoProvider() {
  const sdk = crossmarkProvider();
  const api = sdk?.async;
  return sdk && typeof api?.signAndWait === "function" ? { sdk, sign: api.signAndWait.bind(api) } : undefined;
}

// Xaman needs an app-specific payload/auth integration; GemWallet documents an SDK-mediated
// connection, not the injected Crossmark API. Neither is exposed through this connector.
export const adapters: WalletAdapter[] = [{
  kind: "xrp", brand: "Crossmark", installUrl: "https://crossmark.io/",
  isInstalled: () => !!crossmarkProvider(),
  async connect() {
    const api = crossmarkProvider()?.async;
    if (!api) throw walletError("NOT_INSTALLED", "Install Crossmark to connect an XRP Ledger wallet.");
    const data = (await api.signInAndWait())?.response?.data;
    if (data?.meta?.isRejected) throw walletError("USER_REJECTED", "Connection cancelled.");
    if (!data?.meta?.isSuccess) throw walletError("UNKNOWN", "Crossmark did not approve the connection.");
    if (data.network?.protocol !== "xrpl" || data.network?.type !== "main")
      throw walletError("WRONG_NETWORK", "Switch Crossmark to XRP Ledger mainnet.");
    if (typeof data.address !== "string" || !xrpValidator.validate(data.address).valid)
      throw walletError("UNKNOWN", "Crossmark returned an invalid classic XRP address.");
    return { address: data.address, actions: typeof api.signAndWait === "function" ? ["address", "memo-deposit"] : ["address"] };
  },
}];
