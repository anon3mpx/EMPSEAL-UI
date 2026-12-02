// Collapsed rail picker (chosen 2026-12-02 over the horizontal card strip): one row for the selected rail,
// tap it to list the rest. Output + ETA only, as on the cards — a fee never appears per rail.
import { useId, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import Skeleton from "./components/Skeleton";
import { MicroLabel, railIconUrls, wk } from "./widgetKit";
import type { RailCardData } from "./widgetKit";

const SPACE = "'Space Grotesk', sans-serif";
const ACCENT_BORDER = "rgba(var(--widget-primary-rgb, 255, 138, 0), .5)";
const ACCENT_BG = "rgba(var(--widget-primary-rgb, 255, 138, 0), .055)";
const num: CSSProperties = { fontFamily: SPACE, fontVariantNumeric: "tabular-nums", letterSpacing: "-.02em" };
const toneColor = (tone?: RailCardData["tone"]) => (tone === "bad" ? "#F87171" : tone === "warn" ? "#FBBF24" : wk.t3);

/** One logo per hop; a two-hop route overlaps the second logo on the first. */
function RailIcon({ rail }: { rail: RailCardData }) {
  const icons = railIconUrls(rail.name);
  const modeColor = rail.mode === "A" ? "#FFB347" : "#93C5FD";
  return icons.length > 0 ? (
    <span style={{ display: "inline-flex", flexShrink: 0 }}>
      {icons.map((icon, i) => (
        <span key={icon} style={{
          width: 20, height: 20, borderRadius: 5, overflow: "hidden", background: "rgba(255,255,255,.05)",
          marginLeft: i ? -6 : 0, boxShadow: i ? `0 0 0 1.5px ${wk.bg}` : undefined,
        }}>
          <img src={icon} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
        </span>
      ))}
    </span>
  ) : (
    <span aria-hidden style={{ width: 20, height: 20, display: "inline-flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
      <span style={{ width: 6, height: 6, borderRadius: "50%", background: modeColor, boxShadow: `0 0 6px ${modeColor}` }} />
    </span>
  );
}

function Tag({ children }: { children: ReactNode }) {
  return (
    <span style={{
      fontSize: 7.5, fontWeight: 700, letterSpacing: "0.16em", padding: "2px 5px", borderRadius: 2, color: wk.orange,
      border: "1px solid rgba(var(--widget-primary-rgb, 255, 138, 0), .4)", flexShrink: 0,
    }}>
      {children}
    </span>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" style={{
      width: 12, height: 12, stroke: wk.t2, fill: "none", strokeWidth: 2, flexShrink: 0,
      transform: open ? "rotate(180deg)" : undefined, transition: "transform .16s",
    }}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

const rowBase: CSSProperties = {
  display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left", fontFamily: "Inter, sans-serif",
  background: "transparent", border: "none", color: "inherit", padding: "11px 12px",
};

/** The collapsed row: the selected rail, or a prompt to choose one when none is selected. */
function SelectedRow({ rail, count, best }: { rail?: RailCardData; count: number; best: RailCardData }) {
  if (!rail) {
    return (
      <span style={{ flex: 1, minWidth: 0, fontSize: 11, fontWeight: 600, color: wk.t1 }}>
        Choose a route · {count} options · up to <span style={{ ...num, color: wk.orange }}>{best.outAmount}</span>
      </span>
    );
  }
  return (
    <>
      <RailIcon rail={rail} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 6px" }}>
          <span style={{ fontSize: 11.5, fontWeight: 600, color: wk.t1, overflowWrap: "break-word" }}>{rail.name}</span>
          {rail.tag && <Tag>{rail.tag}</Tag>}
        </span>
        <span style={{ ...num, display: "block", fontSize: 9.5, color: wk.t3, marginTop: 3 }}>
          {rail.eta}{count > 1 ? ` · ${count} rails compared` : ""}
        </span>
        {rail.note && <span style={{ display: "block", fontSize: 9, lineHeight: 1.3, marginTop: 3, color: toneColor(rail.tone) }}>{rail.note}</span>}
      </span>
      <span style={{ ...num, fontSize: 19, lineHeight: 1, color: rail.isActive ? wk.orange : wk.t1 }}>{rail.outAmount}</span>
    </>
  );
}

function OptionRow({ rail, onPick }: { rail: RailCardData; onPick: () => void }) {
  return (
    <button type="button" onClick={onPick} style={{ ...rowBase, padding: "9px 12px", borderTop: `1px solid ${wk.border}`, cursor: "pointer" }}>
      <RailIcon rail={rail} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 6px" }}>
          <span style={{ fontSize: 11, fontWeight: 600, color: wk.t2, overflowWrap: "break-word" }}>{rail.name}</span>
          {rail.tag && <Tag>{rail.tag}</Tag>}
        </span>
        {rail.note && <span style={{ display: "block", fontSize: 9, lineHeight: 1.3, marginTop: 3, color: toneColor(rail.tone) }}>{rail.note}</span>}
      </span>
      <span style={{ ...num, fontSize: 10, color: wk.t3, minWidth: 34 }}>{rail.eta}</span>
      <span style={{ ...num, fontSize: 14, color: wk.t1, minWidth: 64, textAlign: "right" }}>{rail.outAmount}</span>
    </button>
  );
}

export default function RailPicker({
  rails, onSelect, count, label = "Rail", pending,
}: { rails: RailCardData[]; onSelect: (name: string) => void; count?: number; label?: string; pending?: boolean }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (rails.length === 0) return null;
  const selected = rails.find((r) => r.isActive);
  const others = rails.filter((r) => r !== selected);
  const single = rails.length === 1;
  const pick = (name: string) => { setOpen(false); onSelect(name); };
  const frame: CSSProperties = {
    borderRadius: 5, overflow: "hidden", transition: "border-color .16s, background .16s",
    border: `1px solid ${selected ? ACCENT_BORDER : wk.borderStrong}`, background: selected ? ACCENT_BG : "transparent",
  };
  const row = <SelectedRow rail={selected ?? (single ? rails[0] : undefined)} count={count ?? rails.length} best={rails[0]!} />;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "16px 0 8px" }}>
        <MicroLabel>{label}</MicroLabel>
        <span style={{ fontSize: 9, color: wk.t3 }}>{count ?? rails.length} available{pending ? " · finding more…" : ""}</span>
      </div>
      <div style={frame}>
        {single && selected ? (
          <div style={rowBase}>{row}</div>
        ) : single ? (
          <button type="button" onClick={() => pick(rails[0]!.name)} style={{ ...rowBase, cursor: "pointer" }}>{row}</button>
        ) : (
          <button
            type="button" aria-expanded={open} aria-controls={listId}
            onClick={() => setOpen((o) => !o)} style={{ ...rowBase, cursor: "pointer" }}
          >
            {row}
            <Chevron open={open} />
          </button>
        )}
        {open && !single && (
          <div id={listId} style={{ background: wk.bg }}>
            {others.map((r) => <OptionRow key={r.name} rail={r} onPick={() => pick(r.name)} />)}
          </div>
        )}
      </div>
    </div>
  );
}

/** Same footprint as RailPicker's collapsed row, so the layout doesn't jump when offers arrive. */
export function RailPickerSkeleton({ label = "Rail" }: { label?: string }) {
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "16px 0 8px" }}>
        <MicroLabel>{label}</MicroLabel>
        <Skeleton variant="rect" width={70} height={11} radius={3} />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "11px 12px", borderRadius: 5, border: `1px solid ${wk.border}` }}>
        <Skeleton variant="circle" width={20} height={20} />
        <div style={{ flex: 1 }}>
          <Skeleton variant="text" width={80} height={11} style={{ marginBottom: 6 }} />
          <Skeleton variant="text" width={110} height={9} />
        </div>
        <Skeleton variant="text" width={64} height={18} />
      </div>
    </div>
  );
}
