// ─── InFlightIndicator — navbar tag for transfers still on their way ──────
// Orange in its active-state role: something of yours is moving right now.

import { Link } from "react-router-dom";
import { wk } from "../widgetKit";

export default function InFlightIndicator({ count, href }: { count: number; href: string }) {
  if (count <= 0) return null;
  return (
    <Link
      to={href}
      aria-label={`${count} in flight`}
      style={{
        display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 9px",
        border: "1px solid rgba(255,138,0,.35)", borderRadius: 3, textDecoration: "none",
        color: wk.orange, fontFamily: "Inter, sans-serif", fontSize: 9, fontWeight: 700,
        letterSpacing: "0.18em", textTransform: "uppercase", whiteSpace: "nowrap",
      }}
    >
      <span aria-hidden style={{ width: 6, height: 6, borderRadius: "50%", background: wk.orange }} />
      {count} in flight
    </Link>
  );
}
