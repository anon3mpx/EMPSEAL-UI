// ─── RouteSheet — every route for the trade, opened from the "Route ›" stat ─
// Owner rule: a route row shows output and ETA only, never a fee; cost lives
// in the widget's own Total cost stat. Rows are a radiogroup; orange marks the
// active route (the active-state role) and nothing else.

import type { ReactNode } from "react";
import Modal from "./Modal";
import { MicroLabel, railIconUrls, wk, type RailCardData } from "../widgetKit";

interface RouteSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  routes: RailCardData[];
  activeName?: string;
  onPick?: (name: string) => void;
  /** Under the list: the route diagram and impact meter. */
  detail?: ReactNode;
}

export default function RouteSheet({ open, onClose, title, routes, activeName, onPick, detail }: RouteSheetProps) {
  if (!open) return null;
  const isActive = (r: RailCardData) => (activeName != null ? r.name === activeName : r.isActive);
  return (
    <Modal open={open} onClose={onClose} title={title} eyebrow="ROUTES" maxWidth={460} theme="slab">
      <div role="radiogroup" aria-label={title} style={{ display: "flex", flexDirection: "column" }}>
        {routes.map((r) => {
          const active = isActive(r);
          const icons = r.logos ?? railIconUrls(r.name);
          return (
            <button
              key={r.name}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={r.name}
              onClick={() => onPick?.(r.name)}
              style={{
                display: "flex", alignItems: "center", gap: 12, width: "100%", padding: "13px 10px",
                background: active ? "rgba(var(--widget-primary-rgb, 255, 138, 0), 0.06)" : "transparent",
                border: "none", borderLeft: `2px solid ${active ? "var(--widget-primary, #FF8A00)" : "transparent"}`,
                borderBottom: `1px solid ${wk.border}`, color: wk.t1, cursor: onPick ? "pointer" : "default",
                textAlign: "left", fontFamily: "Inter, sans-serif",
              }}
            >
              <span style={{ display: "flex", gap: 3, flexShrink: 0 }}>
                {icons.length > 0 ? icons.map((src) => (
                  <span key={src} style={{ width: 18, height: 18, borderRadius: 4, overflow: "hidden", background: "rgba(255,255,255,.05)" }}>
                    <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                  </span>
                )) : !r.logos && <span aria-hidden style={{ width: 18, height: 18, borderRadius: 4, background: "rgba(255,255,255,.05)" }} />}
              </span>
              <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 600, color: active ? wk.t1 : wk.t2 }}>{r.name}</span>
                  {r.tag && <MicroLabel style={{ color: active ? wk.orange : wk.t3 }}>{r.tag}</MicroLabel>}
                </span>
                {r.note && <span style={{ fontSize: 10, lineHeight: 1.4, color: wk.t2 }}>{r.note}</span>}
              </span>
              <span style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4, flexShrink: 0 }}>
                <span style={{ fontFamily: "'Space Grotesk', sans-serif", fontWeight: 300, fontSize: 15, color: active ? wk.orange : wk.t1, fontVariantNumeric: "tabular-nums" }}>
                  {r.outAmount}
                </span>
                <span style={{ fontSize: 10, color: wk.t3, fontVariantNumeric: "tabular-nums" }}>{r.eta}</span>
              </span>
            </button>
          );
        })}
      </div>
      {detail && <div style={{ marginTop: 20 }}>{detail}</div>}
    </Modal>
  );
}
