/**
 * The swap button's label and enabled state. Every pre-trade problem the
 * page used to raise as a toast is said on the button instead.
 */
export interface SwapCtaInput {
  walletConnected: boolean;
  amountEntered: boolean;
  quoteLoading: boolean;
  hasQuote: boolean;
  /** Display balance of the pay token; non-numeric (e.g. "Loading...") counts as unknown. */
  balance?: string;
  amount: string;
  fromTicker?: string;
  action: "swap" | "wrap" | "unwrap";
}

export interface SwapCta {
  label: string;
  disabled: boolean;
}

const SCALE = 18;

/** Decimal string → integer at 18 decimals, or null when it isn't a plain number. */
function toScaled(value: string | undefined): bigint | null {
  const clean = (value ?? "").replace(/,/g, "").trim();
  const match = /^(\d*)(?:\.(\d*))?$/.exec(clean);
  if (!clean || !match) return null;
  const [, int = "", frac = ""] = match;
  if (!int && !frac) return null;
  return BigInt((int || "0") + frac.slice(0, SCALE).padEnd(SCALE, "0"));
}

export function swapCta(i: SwapCtaInput): SwapCta {
  if (!i.walletConnected) return { label: "Connect wallet", disabled: false };
  if (!i.amountEntered) return { label: "Enter an amount", disabled: true };
  if (!i.hasQuote) {
    return i.quoteLoading
      ? { label: "Finding best price…", disabled: true }
      : { label: "No route for this pair", disabled: true };
  }
  const balance = toScaled(i.balance);
  const amount = toScaled(i.amount);
  if (balance != null && amount != null && amount > balance) {
    return { label: `Insufficient ${i.fromTicker ?? "balance"}`, disabled: true };
  }
  return { label: `Review ${i.action}`, disabled: false };
}
