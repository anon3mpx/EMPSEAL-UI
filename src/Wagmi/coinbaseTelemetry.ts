// Coinbase Wallet SDK 4.1+ and Base Account load an analytics client (cca-lite.coinbase.com) unless
// `preference.telemetry` is false. Ad blockers reject those requests and the client keeps retrying,
// flooding the console. Import this module before any RainbowKit config builds its connectors.
import { coinbaseWallet } from "@rainbow-me/rainbowkit/wallets";

export const coinbasePreference = { options: "all", telemetry: false } as const;

coinbaseWallet.preference = coinbasePreference as typeof coinbaseWallet.preference;
