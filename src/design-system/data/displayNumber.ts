/**
 * Display formatting for token amounts. Works on the decimal string so long
 * fractions keep their precision and never turn into scientific notation.
 * The integer part is always kept whole; `sig` limits how many significant
 * digits the fraction may add (counted from the first non-zero digit).
 */
export function formatDisplayAmount(value: string, opts: { sig?: number } = {}): string {
  const sig = opts.sig ?? 6;
  const raw = (value ?? "").trim();
  if (raw === "") return "0";
  const match = /^(-?)(\d*)(?:\.(\d*))?$/.exec(raw.replace(/,/g, ""));
  if (!match) return raw;
  const [, sign, intRaw, fracRaw = ""] = match;
  const intPart = intRaw.replace(/^0+(?=\d)/, "") || "0";

  let fracDigits: number;
  if (intPart !== "0") {
    fracDigits = Math.max(0, sig - intPart.length);
  } else {
    const firstNonZero = fracRaw.search(/[1-9]/);
    if (firstNonZero < 0) return "0";
    fracDigits = firstNonZero + sig;
  }

  // Round half-up at fracDigits using integer arithmetic on the digit string.
  const kept = fracRaw.slice(0, fracDigits).padEnd(fracDigits, "0");
  let scaled = BigInt(intPart + kept);
  if ((fracRaw[fracDigits] ?? "0") >= "5") scaled += 1n;
  const digits = scaled.toString().padStart(fracDigits + 1, "0");
  const intOut = digits.slice(0, digits.length - fracDigits);
  const fracOut = digits.slice(digits.length - fracDigits).replace(/0+$/, "");

  const grouped = intOut.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const out = fracOut ? `${grouped}.${fracOut}` : grouped;
  return out === "0" ? "0" : `${sign}${out}`;
}
