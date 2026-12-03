// ─── WalletAfterPreview — review-step balance changes and simulation result ──
// The credit is the outcome (orange); the debit stays neutral. No green/red:
// those colours belong to price impact only.

import type { TxPreview } from "../data/txPreview";
import { MicroLabel, wk } from "../widgetKit";
import TokenLogo from "./TokenLogo";

const STATUS_LINE: Record<TxPreview["status"], string> = {
  ok: "Simulated just now: this transaction succeeds.",
  "after-approval": "We'll check the swap after you approve.",
  unavailable: "Preview unavailable for this route.",
  reverts: "",
};

const fmtUsd = (v: number) => (v < 0.01 ? "< $0.01" : `$${v.toFixed(2)}`);

export default function WalletAfterPreview({ preview, onRefreshQuote }: { preview: TxPreview; onRefreshQuote?: () => void }) {
  const row = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, fontSize: 12 } as const;
  return (
    <section aria-label="Your wallet after this" style={{ marginTop: 16, display: "flex", flexDirection: "column", gap: 10 }}>
      <MicroLabel>YOUR WALLET AFTER THIS</MicroLabel>
      {preview.rows.map((r) => (
        <div key={`${r.sign}${r.ticker}`} style={row}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
            <TokenLogo ticker={r.ticker} size={18} />
            <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 300, fontVariantNumeric: "tabular-nums", color: r.sign === "+" ? wk.orange : wk.t1 }}>
              {`${r.sign === "-" ? "−" : "+"}${r.amount} ${r.ticker}`}
            </span>
          </span>
          {r.note && <span style={{ color: wk.t3, fontSize: 11 }}>{r.note}</span>}
        </div>
      ))}
      <div style={row}>
        <span style={{ color: wk.t3 }}>Approvals</span>
        <span style={{ color: wk.t2 }}>{preview.approvals}</span>
      </div>
      {preview.networkFeeUsd != null && (
        <div style={row}>
          <span style={{ color: wk.t3 }}>Network fee</span>
          <span style={{ color: wk.t2 }}>{`≈ ${fmtUsd(preview.networkFeeUsd)}`}</span>
        </div>
      )}
      {preview.status === "reverts" ? (
        onRefreshQuote && (
          <button
            type="button"
            onClick={onRefreshQuote}
            style={{ alignSelf: "flex-start", background: "none", border: "none", padding: 0, minHeight: 32, color: wk.orange, fontSize: 12, cursor: "pointer" }}
          >
            Refresh quote
          </button>
        )
      ) : (
        <span style={{ fontSize: 11, color: wk.t2 }}>{STATUS_LINE[preview.status]}</span>
      )}
    </section>
  );
}
