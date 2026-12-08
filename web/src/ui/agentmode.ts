import { formatEther } from "ethers";
import { CHAIN, addrUrl, txUrl } from "../config";
import { errText, esc, ro, short } from "../chain";
import { agentKeyOpen, hasAgentKey, unlockAgentKey } from "../agentvault";
import { agentState, startAgent, stopAgent } from "../browseragent";
import { loadWallets } from "../store";
import { eq } from "./controls";
import type { Ctx } from "./controls";
import { askPass } from "./pqdialogs";

let off: (() => void) | null = null;

export function mountAgentMode(root: HTMLElement, ctx: Ctx) {
  root.innerHTML = `
  <article class="card am">
    <div class="am-head">
      <div>
        <h2>Agent mode</h2>
        <p class="muted">Run your agent in this tab. It pays invoices from this page with its own key, inside the limits you set, and stops when you close the tab. For an always-on agent, use the Python script instead.</p>
      </div>
      <span class="chip" id="amChip">STOPPED</span>
    </div>
    <div id="amBody"></div>
    <div class="am-feed" id="amFeed"></div>
  </article>`;

  const q = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;
  let bal: bigint | null = null;
  const agent = () => loadWallets().find((x) => eq(x.wallet, ctx.wallet()))?.agents[0] ?? "";

  async function readBal() {
    const a = agent();
    if (!a) { bal = null; return; }
    try { bal = await ro.getBalance(a); } catch { /* keep the previous value */ }
  }

  async function toggle() {
    const a = agent();
    if (!a) return;
    if (agentState().running) { stopAgent("Stopped by you."); return; }
    try {
      if (!agentKeyOpen(a)) {
        const pass = await askPass("Unlock the agent key", "Enter the passphrase you chose for this agent on this device.");
        if (pass === null) return;
        await unlockAgentKey(a, pass);
      }
      startAgent(ctx.wallet(), a);
    } catch (e) { ctx.tick(errText(e), "err"); }
  }

  function paint() {
    if (!root.isConnected) return;
    const a = agent(), st = agentState();
    const running = st.running && eq(st.wallet, ctx.wallet());
    const sym = esc(CHAIN.currency);
    let body = "";
    if (!a) {
      body = `<p class="muted">No agent yet. Authorise one on the Leash tab, then come back here.</p>`;
    } else {
      const gas = bal ?? st.gas;
      const gasText = gas === null ? "…" : Number(formatEther(gas)).toLocaleString(undefined, { maximumFractionDigits: 6 });
      body = `<div class="am-addr"><span>Agent <a href="${esc(addrUrl(a))}" target="_blank" rel="noopener">${esc(short(a))}</a></span><span>Gas balance: <b>${esc(gasText)} ${sym}</b></span></div>`;
      if (gas !== null && gas === 0n) body += `<p class="am-note">The agent has no ${sym} for gas. Send some to <code>${esc(a)}</code> before starting.</p>`;
      if (!hasAgentKey(a)) {
        body += `<p class="muted">This agent's key is not stored in this browser, so it cannot run here. On the Leash tab press Generate, then "Keep in this browser", and authorise that agent.</p>`;
      } else {
        body += `<div class="row"><button class="btn primary" id="amGo">${running ? "Stop agent" : agentKeyOpen(a) ? "Start agent" : "Unlock and start"}</button></div>`;
      }
    }
    q("#amBody").innerHTML = body;
    const chip = q("#amChip");
    chip.textContent = running ? "RUNNING" : "STOPPED";
    chip.className = "chip" + (running ? " ok" : "");
    const t = (ms: number) => new Date(ms).toLocaleTimeString();
    q("#amFeed").innerHTML = st.log.length
      ? st.log.map((l) => `<div class="am-line ${l.kind}"><time>${esc(t(l.t))}</time><span>${esc(l.msg)}${l.tx ? ` <a href="${esc(txUrl(l.tx))}" target="_blank" rel="noopener">tx ↗</a>` : ""}</span></div>`).join("")
      : `<div class="muted">The agent's decisions appear here.</div>`;
    const go = root.querySelector<HTMLButtonElement>("#amGo");
    if (go) go.onclick = () => { void toggle(); };
  }

  if (off) off();
  const onState = () => paint();
  const onRefresh = () => { void readBal().then(paint); };
  window.addEventListener("pqleash:agent", onState);
  window.addEventListener("pqleash:agentkey", onState);
  window.addEventListener("pqleash:refreshed", onRefresh);
  off = () => {
    window.removeEventListener("pqleash:agent", onState);
    window.removeEventListener("pqleash:agentkey", onState);
    window.removeEventListener("pqleash:refreshed", onRefresh);
  };
  void readBal().then(paint);
}