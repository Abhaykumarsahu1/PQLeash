import { errText, esc } from "../chain";
import { CHAIN } from "../config";
import { ATTACKS } from "../attacks";
import type { Attack, Result } from "../attacks";
import { loadLab, loadWallets, saveLab } from "../store";
import { eq } from "./controls";
import type { Ctx } from "./controls";
import { duoCtl, duoHtml, duoReset } from "./duo";

let busy = false;

const ago = (ms: number) => {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : `${Math.floor(s / 3600)} h ago`;
};
const COST = { free: "free, no signature", wallet: "1 wallet signature (nothing is sent)", both: "2 signatures (nothing is sent)" } as const;

export function mountLab(root: HTMLElement, ctx: Ctx) {
  const results: Record<string, Result> = loadLab<Result>(ctx.wallet());
  root.innerHTML = `
  <article class="card lab-head">
    <div>
      <h2>Attack lab</h2>
      <p class="muted">Try to break this wallet. Every attack is a free simulation run against the live contract on ${esc(CHAIN.name)}. Nothing is sent and no gas is spent, and the answer comes from the same code that guards real money.</p>
      <div class="score" id="score"></div>
    </div>
    <button class="btn primary" id="runFree">Run all free attacks</button>
  </article>
  <article class="card lab-duo">
    <p class="muted">Attacks 4 and 5 involve signatures. In the lock strip, a coral lock means the chain refused that step.</p>
    ${duoHtml("a")}
  </article>
  <div class="attacks" id="attacks"></div>
  <p class="muted fine">A blocked result shows that the live contract refuses this exact input right now. It is not an audit. The forged post-quantum signature stands in for an attacker who cannot produce a real one.</p>`;

  const q = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;

  const verdict = (r?: Result) => {
    if (!r) return `<div class="vd idle">Not run yet</div>`;
    const pill = r.kind === "blocked" ? `<span class="pill ok">BLOCKED</span>`
      : r.kind === "open" ? `<span class="pill bad">NOT BLOCKED</span>`
      : r.kind === "skip" ? `<span class="pill">NEEDS SETUP</span>` : `<span class="pill">COULD NOT RUN</span>`;
    const foot = r.kind === "skip" || r.kind === "error" ? "" : `<small>simulated ${ago(r.at)} · nothing was sent on-chain</small>`;
    return `<div class="vd">${pill}<b>${esc(r.reason)}</b>${r.note ? `<small>${esc(r.note)}</small>` : ""}${foot}</div>`;
  };

  const card = (a: Attack, i: number) => `
    <article class="card atk">
      <span class="atk-n">ATTACK ${i + 1} · ${COST[a.cost]}</span>
      <h3>${esc(a.title)}</h3>
      <span class="atk-k">The attacker tries</span><p>${esc(a.story)}</p>
      <span class="atk-k">What stops it</span><p>${esc(a.stopper)}</p>
      <div data-v="${a.id}">${verdict(results[a.id])}</div>
      <button class="btn small" data-run="${a.id}">Run attack</button>
    </article>`;

  function paint() {
    if (!root.isConnected) return;
    const done = ATTACKS.filter((a) => results[a.id]);
    const blocked = done.filter((a) => results[a.id].kind === "blocked").length;
    const open = done.filter((a) => results[a.id].kind === "open").length;
    q("#score").innerHTML = open
      ? `<div class="alarm">⚠ ${open} simulated attack${open > 1 ? "s were" : " was"} NOT blocked. Do not demo this build until that is fixed.</div>`
      : `<b>${blocked}</b> of ${ATTACKS.length} attacks blocked` + (done.length < ATTACKS.length ? ` · ${ATTACKS.length - done.length} not run yet` : " · all run");
    q("#attacks").innerHTML = ATTACKS.map(card).join("");
    root.querySelectorAll<HTMLButtonElement>("[data-run]").forEach((b) => {
      b.onclick = () => { const a = ATTACKS.find((x) => x.id === b.dataset.run); if (a) void run(a); };
    });
  }

  const lock = (on: boolean) =>
    root.querySelectorAll<HTMLButtonElement>("[data-run], #runFree").forEach((b) => (b.disabled = on));

  async function run(a: Attack) {
    if (busy) return;
    const info = ctx.info(), wallet = ctx.wallet();
    if (!info) { ctx.tick("The wallet is still loading. Wait a moment and try again.", "err"); return; }
    busy = true;
    lock(true);
    duoReset(root, "a");
    const agent = loadWallets().find((x) => eq(x.wallet, wallet))?.agents[0] ?? "";
    const slot = root.querySelector(`[data-v="${a.id}"]`);
    if (slot) slot.innerHTML = `<div class="vd idle">Simulating…</div>`;
    if (a.cost !== "free") ctx.tick("Your wallet will ask you to sign a message. It is only used for this simulation: nothing is sent to the chain.");
    try {
      const r = await a.run({ wallet, info, agent, duo: duoCtl(root, "a") });
      results[a.id] = { ...r, at: Date.now() };
    } catch (e) {
      results[a.id] = { kind: "error", reason: errText(e), at: Date.now() };
    }
    saveLab(wallet, results);
    busy = false;
    paint();
  }

  q("#runFree").onclick = async () => {
    for (const a of ATTACKS.filter((x) => x.cost === "free")) await run(a);
  };
  paint();
}