import { Contract, Wallet, formatUnits, getAddress, isAddress, parseUnits } from "ethers";
import { CHAIN, addrUrl } from "../config";
import { ARTIFACTS, errText, esc, readSession, ro, short } from "../chain";
import type { Session, WalletInfo } from "../chain";
import { allowPayee, disallowPayee, fundVault, grantAgent, revokeAgent } from "../actions";
import type { DuoFn } from "../actions";
import { loadWallets, patchWallet } from "../store";
import { duoCtl, duoHtml, duoReset as duoClear } from "./duo";
import { saveAgentKey } from "../agentvault";
import { askNewPass } from "./pqdialogs";

export type Tab = "leash" | "invoices" | "desk" | "ledger" | "lab";

export interface Ctx {
  wallet(): string;
  info(): WalletInfo | null;
  tick(msg: string, kind?: "info" | "ok" | "err", tx?: string): void;
  refresh(): Promise<void>;
  go?: (t: Tab) => void;
}

let off: (() => void) | null = null;
export const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const amt = (v: bigint, d: number) => Number(formatUnits(v, d)).toLocaleString(undefined, { maximumFractionDigits: 2 });
export const dur = (s: number) => {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
};

function worstCase(s: Session, now: number, vault: bigint): bigint {
  if (!s.active || now > s.expiry) return 0n;
  const today = Math.floor(now / 86400);
  const lastBucket = Math.floor(s.expiry / 86400);
  const leftToday = s.lastDay === today ? (s.dailyCap > s.spentToday ? s.dailyCap - s.spentToday : 0n) : s.dailyCap;
  const later = BigInt(Math.max(0, lastBucket - today)) * s.dailyCap;
  const total = leftToday + later;
  return total < vault ? total : vault;
}

export function mountControls(root: HTMLElement, ctx: Ctx) {
  root.innerHTML = `
  <div class="grid2">
    <article class="card">
      <h2>Authorise an agent</h2>
      <p class="muted">Two signatures from you. After that the agent pays invoices alone, inside these limits.</p>
      <label>Agent address</label>
      <div class="row"><input id="gAgent" placeholder="0x… or press Generate" /><button class="btn small" id="gGen">Generate</button></div>
      <div id="gKey" class="keybox hidden"></div>
      <div class="trio">
        <div><label>Per payment ≤</label><input id="gPer" value="50" inputmode="decimal" /></div>
        <div><label>Per day ≤</label><input id="gDay" value="100" inputmode="decimal" /></div>
        <div><label>Valid (days)</label><input id="gDays" value="7" inputmode="numeric" /></div>
      </div>
      ${duoHtml("g")}
      <button class="btn primary" id="gGo">Authorise with two signatures</button>
    </article>
    <article class="card">
      <h2>On the leash</h2>
      <div id="agentBox"><p class="muted">Reading the chain…</p></div>
    </article>
  </div>
  <div class="grid2">
    <article class="card">
      <h2>Merchant allowlist</h2>
      <p class="muted">The agent can only pay invoices owed to merchants on this list.</p>
      <div id="allowList"></div>
      <label>Add a merchant</label>
      <div class="row"><input id="pAddr" placeholder="Merchant address 0x…" /></div>
      ${duoHtml("p")}
      <button class="btn primary" id="pAdd">Allow with two signatures</button>
    </article>
    <article class="card">
      <h2>Fund the vault</h2>
      <p class="muted">The agent spends from this balance. Removing money later needs both of your keys.</p>
      <label>Amount</label>
      <input id="fAmt" value="1000" inputmode="decimal" />
      <div class="row"><button class="btn primary" id="fMint">Mint test tokens</button><button class="btn" id="fSend">Deposit from my account</button></div>
      <p class="muted">Mint only works on the test token. With a real stablecoin, use Deposit.</p>
    </article>
  </div>`;

  const q = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;
  const saved = () => loadWallets().find((x) => eq(x.wallet, ctx.wallet()));
  const duoFn = (p: string): DuoFn => duoCtl(root, p);
  const duoReset = (p: string) => duoClear(root, p);

   q("#gGen").onclick = () => {
    const k = Wallet.createRandom();
    q<HTMLInputElement>("#gAgent").value = k.address;
    const box = q("#gKey");
    box.classList.remove("hidden");
    box.innerHTML = `<b>Agent key, shown once.</b> Keep it in this browser to run the agent from the Desk tab, or copy it for the Python agent (<code>AGENT_PK</code>). It holds no funds and can only act inside the limits above. Send it a little ${esc(CHAIN.currency)} for gas.<code class="pk">${k.privateKey}</code><div class="row"><button class="btn small primary" id="gKeep">Keep in this browser (encrypted)</button><button class="btn small" id="gCopy">Copy key</button></div>`;
    q("#gCopy").onclick = () => navigator.clipboard?.writeText(k.privateKey);
    q("#gKeep").onclick = async () => {
      const pass = await askNewPass("Keep this agent in the browser", "Choose a passphrase that locks the agent's key on this device.");
      if (pass === null) return;
      try {
        await saveAgentKey(k.address, k.privateKey, pass);
        (q("#gKeep") as HTMLButtonElement).disabled = true;
        ctx.tick("Agent key saved in this browser, encrypted.", "ok");
      } catch (e) { ctx.tick(errText(e), "err"); }
    };
  };

  q("#gGo").onclick = async () => {
    const btn = q<HTMLButtonElement>("#gGo");
    btn.disabled = true;
    duoReset("g");
    try {
      const w = ctx.wallet(), info = ctx.info();
      if (!w || !info) throw new Error("The wallet is still loading. Wait a moment and try again.");
      const raw = q<HTMLInputElement>("#gAgent").value.trim();
      if (!isAddress(raw)) throw new Error("Enter a valid agent address, or press Generate.");
      const agent = getAddress(raw);
      const per = parseUnits(q<HTMLInputElement>("#gPer").value.trim() || "0", info.decimals);
      const day = parseUnits(q<HTMLInputElement>("#gDay").value.trim() || "0", info.decimals);
      const days = Number(q<HTMLInputElement>("#gDays").value);
      if (per <= 0n) throw new Error("The per-payment limit must be above zero.");
      if (per > day) throw new Error("The per-payment limit cannot be above the daily limit.");
      if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("Validity must be between 1 and 365 days.");
      const block = await ro.getBlock("latest");
      const expiry = (block?.timestamp ?? Math.floor(Date.now() / 1000)) + days * 86400;

      ctx.tick("Sign with your wallet first, then the post-quantum key signs the same request…");
      const r = await grantAgent(w, agent, per, day, expiry, duoFn("g"));
      const cur = saved();
      patchWallet(w, { agents: [agent, ...(cur?.agents ?? []).filter((a) => !eq(a, agent))] });
      ctx.tick("Agent authorised. The leash is on.", "ok", r.hash);
      await ctx.refresh();
    } catch (e) { ctx.tick(errText(e), "err"); }
    btn.disabled = false;
  };

  async function paintAgent() {
    const box = q("#agentBox");
    const info = ctx.info(), w = ctx.wallet(), agent = saved()?.agents[0];
    if (!info) { box.innerHTML = `<p class="muted">Reading the chain…</p>`; return; }
    if (!agent) {
      box.innerHTML = `<p class="muted">No agent yet. Authorise one and this panel shows its limits, the worst-case loss, and the button that cuts the leash.</p>`;
      return;
    }
    const s = await readSession(w, agent);
    const now = Math.floor(Date.now() / 1000);
    const alive = s.active && now <= s.expiry;
    const spent = s.lastDay === Math.floor(now / 86400) ? s.spentToday : 0n;
    const worst = worstCase(s, now, info.balance);
    const pct = info.balance > 0n ? Number((worst * 100n) / info.balance) : 0;
    const sym = esc(info.symbol);
    box.innerHTML = `
      <div class="kv"><span>AGENT</span><b><a href="${esc(addrUrl(agent))}" target="_blank" rel="noopener">${esc(short(agent))}</a></b></div>
      <div class="kv"><span>STATUS</span><b class="${alive ? "ok" : "bad"}">${alive ? "ON LEASH" : s.active ? "EXPIRED" : "CUT"}</b></div>
      <div class="kv"><span>PER PAYMENT ≤</span><b>${amt(s.perPaymentCap, info.decimals)} ${sym}</b></div>
      <div class="kv"><span>PER DAY ≤</span><b>${amt(s.dailyCap, info.decimals)} ${sym}</b></div>
      <div class="kv"><span>SPENT TODAY</span><b>${amt(spent, info.decimals)} ${sym}</b></div>
      <div class="kv"><span>EXPIRES IN</span><b>${alive ? dur(s.expiry - now) : "—"}</b></div>
      <div class="meter">
        <div class="meter-top"><span>WORST CASE IF THIS KEY LEAKS NOW</span><b>${amt(worst, info.decimals)} ${sym}</b></div>
        <div class="meter-bar"><i style="width:${Math.min(100, pct)}%"></i></div>
        <small>Capped by your limits and the vault balance, and only payable to merchants you allowlisted.</small>
      </div>
      <button class="btn warn" id="revokeBtn" ${alive ? "" : "disabled"}>Cut the leash</button>`;
    q("#revokeBtn").onclick = onRevoke;
  }

  async function onRevoke() {
    const agent = saved()?.agents[0];
    if (!agent) return;
    const btn = q<HTMLButtonElement>("#revokeBtn");
    btn.disabled = true;
    try {
      ctx.tick("Confirm in your wallet. Revoking needs only your owner key, no post-quantum signature.");
      const r = await revokeAgent(ctx.wallet(), agent);
      ctx.tick("Leash cut. The agent can no longer pay.", "ok", r.hash);
      await ctx.refresh();
    } catch (e) { ctx.tick(errText(e), "err"); btn.disabled = false; }
  }

  async function paintAllow() {
    const box = q("#allowList");
    const list = saved()?.payees ?? [];
    if (!list.length) { box.innerHTML = `<p class="muted">No merchants yet. The agent cannot pay anyone until you add one.</p>`; return; }
    const c = new Contract(ctx.wallet(), ARTIFACTS.wallet.abi, ro);
    const flags: boolean[] = await Promise.all(list.map((p) => c.payeeAllowed(p)));
    box.innerHTML = list.map((p, i) => `<div class="al"><code>${esc(short(p))}</code>
      <span class="badge ${flags[i] ? "ok" : "bad"}">${flags[i] ? "allowed" : "removed"}</span>
      ${flags[i] ? `<button class="btn small" data-rm="${esc(p)}">Remove</button>` : ""}</div>`).join("");
    box.querySelectorAll<HTMLElement>("[data-rm]").forEach((b) => (b.onclick = () => onRemove(b.dataset.rm ?? "")));
  }

  async function onRemove(p: string) {
    try {
      ctx.tick("Confirm in your wallet. Removing a merchant needs only your owner key.");
      const r = await disallowPayee(ctx.wallet(), p);
      ctx.tick("Merchant removed from the allowlist.", "ok", r.hash);
      await paintAllow();
    } catch (e) { ctx.tick(errText(e), "err"); }
  }

  q("#pAdd").onclick = async () => {
    const btn = q<HTMLButtonElement>("#pAdd");
    btn.disabled = true;
    duoReset("p");
    try {
      const raw = q<HTMLInputElement>("#pAddr").value.trim();
      if (!isAddress(raw)) throw new Error("Enter a valid merchant address.");
      const payee = getAddress(raw);
      ctx.tick("Sign with your wallet first, then the post-quantum key signs the same request…");
      const r = await allowPayee(ctx.wallet(), payee, duoFn("p"));
      patchWallet(ctx.wallet(), { payees: [payee, ...(saved()?.payees ?? []).filter((x) => !eq(x, payee))] });
      ctx.tick("Merchant allowed.", "ok", r.hash);
      q<HTMLInputElement>("#pAddr").value = "";
      await ctx.refresh();
      await paintAllow();
    } catch (e) { ctx.tick(errText(e), "err"); }
    btn.disabled = false;
  };

  const fund = async (mode: "mint" | "send") => {
    const info = ctx.info();
    if (!info) return;
    try {
      const v = parseUnits(q<HTMLInputElement>("#fAmt").value.trim() || "0", info.decimals);
      if (v <= 0n) throw new Error("Enter an amount above zero.");
      ctx.tick(mode === "mint" ? "Confirm the mint in your wallet…" : "Confirm the deposit in your wallet…");
      const hash = await fundVault(ctx.wallet(), info.token, v, mode);
      ctx.tick("Vault funded.", "ok", hash);
      await ctx.refresh();
    } catch (e) { ctx.tick(errText(e), "err"); }
  };
  q("#fMint").onclick = () => fund("mint");
  q("#fSend").onclick = () => fund("send");

  async function paintAll() {
    if (!root.isConnected) return;
    try { await Promise.all([paintAgent(), paintAllow()]); }
    catch (e) { ctx.tick("Could not read agent data: " + errText(e), "err"); }
  }

  if (off) off();
  const h = () => { void paintAll(); };
  window.addEventListener("pqleash:refreshed", h);
  off = () => window.removeEventListener("pqleash:refreshed", h);
  void paintAll();
}