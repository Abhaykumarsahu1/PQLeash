import { esc } from "../chain";

export interface HeroState {
  mode: "none" | "live" | "cut";
  agent: string;
  spent: number;
  daily: number;
  per: number;
  symbol: string;
}

const n = (x: number) => x.toLocaleString(undefined, { maximumFractionDigits: 2 });
const short = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);

export function heroSvg(s: HeroState): string {
  const f = s.daily > 0 ? Math.min(1, s.spent / s.daily) : 0;
  const hot = f >= 0.8;
  const sym = esc(s.symbol);
    const segs = Array.from({ length: 20 }, (_, i) => {
    const on = s.mode === "live" && i < Math.round(f * 20);
    return `<rect class="seg${on ? " on" : ""}${on && hot ? " hot" : ""}" x="${40 + i * 34}" y="228" width="30" height="18" rx="4"/>`;
  }).join("");

    let rope: string;
  if (s.mode === "live") {
    const sag = Math.round(12 + 70 * (1 - f));
    const d = `M170 120 C 290 ${120 + sag}, 470 ${120 + sag}, 590 120`;
    rope = `<g class="rope${hot ? " hot" : ""}"><path class="rope-base" d="${d}"/><path class="rope-weave" d="${d}"/></g>`;
  } else if (s.mode === "cut") {
    rope = `<path class="rope-cut" d="M170 120 C 215 150, 250 150, 290 138"/>
            <path class="rope-cut" d="M470 138 C 510 150, 545 150, 590 120"/>
            <path class="snip" d="M360 112 L392 150 M392 112 L360 150"/>`;
  } else {
    rope = `<path class="rope-none" d="M170 120 H590"/>`;
  }

    const state = s.mode === "live" ? "ON LEASH" : s.mode === "cut" ? "OFF LEASH" : "UNASSIGNED";
  const left = s.mode === "none" ? "TODAY: no agent yet" : `TODAY ${n(s.spent)} / ${n(s.daily)} ${sym}`;
  const right = s.mode === "none" ? "" : `PER PAYMENT ≤ ${n(s.per)} ${sym}`;

  return `<svg viewBox="0 0 760 270" role="img" aria-label="Leash between you and your agent: ${state}">
    <g class="node you">
      <rect x="40" y="50" width="130" height="140" rx="18"/>
      <text class="t-label" x="105" y="80">OWNER</text>
      <text class="t-big" x="105" y="116">YOU</text>
      <text class="t-pill" x="105" y="144">ECDSA</text>
      <text class="t-pill pq" x="105" y="166">+ ML-DSA</text>
    </g>
    ${rope}
    <g class="node agent ${s.mode}">
      <rect x="590" y="50" width="130" height="140" rx="18"/>
      <text class="t-label" x="655" y="80">AGENT</text>
      <text class="t-big" x="655" y="116">${s.mode === "none" ? "—" : "AI"}</text>
      <text class="t-mono" x="655" y="144">${s.agent ? short(s.agent) : "no key"}</text>
      <text class="t-pill" x="655" y="166">${state}</text>
    </g>
    <text class="t-cap" x="40" y="216">${left}</text>
    <text class="t-cap end" x="720" y="216">${right}</text>
    ${segs}
  </svg>`;
}