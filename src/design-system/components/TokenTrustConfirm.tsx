// ─── TokenTrustConfirm — the one-time check before an unverified token ────
// Shown in place of the picker list. Verification is a label, never a block:
// "Use this token" always selects it.

import { useState } from "react";
import { MicroLabel, WidgetCTA, wk } from "../widgetKit";
import type { PickerToken } from "./TokenPicker";

export default function TokenTrustConfirm({
  token,
  onBack,
  onConfirm,
}: {
  token: PickerToken;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    if (!token.address) return;
    void navigator.clipboard?.writeText(token.address).then(() => setCopied(true), () => undefined);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, padding: "6px 2px 4px" }}>
      <MicroLabel>Check this token</MicroLabel>
      <div style={{ fontSize: 13.5, fontWeight: 600, color: wk.t1 }}>
        {token.ticker}
        {token.name && <span style={{ fontWeight: 400, color: wk.t3 }}> · {token.name}</span>}
        {token.chainName && <span style={{ fontWeight: 400, color: wk.t3 }}> · {token.chainName}</span>}
      </div>
      {token.address && (
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <code style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere", fontSize: 11.5, color: wk.t2, fontFamily: "'Space Grotesk', monospace" }}>
            {token.address}
          </code>
          <button
            type="button"
            onClick={copy}
            style={{ background: "none", border: `1px solid ${wk.borderStrong}`, borderRadius: 3, color: wk.t2, padding: "5px 9px", fontSize: 10, cursor: "pointer", fontFamily: "Inter, sans-serif" }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      )}
      <p style={{ margin: 0, fontSize: 11.5, lineHeight: 1.55, color: wk.t2 }}>
        Not on any list we track. Check the address before you trade.
      </p>
      <WidgetCTA state="ready" label="Use this token" onClick={onConfirm} />
      <button
        type="button"
        onClick={onBack}
        style={{ background: "none", border: "none", color: wk.t3, fontSize: 11, fontWeight: 600, letterSpacing: "0.12em", textTransform: "uppercase", cursor: "pointer", padding: 6, fontFamily: "Inter, sans-serif" }}
      >
        Back
      </button>
    </div>
  );
}
