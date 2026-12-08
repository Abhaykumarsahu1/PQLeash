import { Contract } from "ethers";
import { ARTIFACTS, errText, esc, readSession, ro, short } from "../chain";
import type { WalletInfo } from "../chain";
import { approvePay } from "../actions";
import { loadGas, loadWallets } from "../store";
import { amt, dur, eq } from "./controls";
import type { Ctx } from "./controls";
import { duoCtl, duoHtml, duoReset } from "./duo";

export type Lane = "you" | "agent" | "paid" | "closed";
export interface Row {
  id: number; merchant: string; payee: string; amount: bigint; expiry: number;
  status: number; paidBy: string; lane: Lane; why: string[];
}

let off: (() => void) | null = null;
let busy = false;

export async function loadBoard(wallet: string, info: WalletInfo, agent: string): Promise<{ rows: Row[]; payable: number | null }> {
  const reg = new Contract(info.registry, ARTIFACTS.registry.abi, ro);
  const w = new Contract(wallet, ARTIFACTS.wallet.abi, ro);
  const next = Number(await reg.nextId());
  const first = Math.max(1, next - 40);
  const ids = Array.from({ length: Math.max(0, next - first) }, (_, i) => first + i);
  const invs = await Promise.all(ids.map((id) => reg.getInvoice(id)));
  const mine = ids.map((id, i) => ({ id, inv: invs[i] })).filter((x) => eq(x.inv.token as string, info.token));

  const payees = [...new Set(mine.map((x) => (x.inv.payee as string).toLowerCase()))];
  const flags = await Promise.all(payees.map((p) => w.payeeAllowed(p) as Promise<boolean>));
  const allowed = new Map(payees.map((p, i) => [p, flags[i]]));

  const now = Math.floor(Date.now() / 1000);
  const s = agent ? await readSession(wallet, agent) : null;
  const alive = !!s && s.active && now <= s.expiry;
  let budget = 0n;
  if (s && alive) budget = s.lastDay === Math.floor(now / 86400) ? (s.dailyCap > s.spentToday ? s.dailyCap - s.spentToday : 0n) : s.dailyCap;

  const rows: Row[] = [];
  let payable: number | null = null;
  for (const { id, inv } of mine) {
    const status = Number(inv.status);
    const amount = inv.amount as bigint;
    const expiry = Number(inv.expiry);
    const base = { id, merchant: inv.merchant as string, payee: inv.payee as string, amount, expiry, status, paidBy: inv.paidBy as string };
    if (status === 2) { rows.push({ ...base, lane: "paid", why: [] }); continue; }
    if (status === 3) { rows.push({ ...base, lane: "closed", why: ["Cancelled by the merchant"] }); continue; }
    if (now > expiry) { rows.push({ ...base, lane: "closed", why: ["Expired unpaid"] }); continue; }

    const why: string[] = [];
    if (!s) why.push("No agent is authorised yet");
    else if (!alive) why.push("The agent's session is cut or expired");
    else if (amount > s.perPaymentCap) why.push(`Above the agent's per-payment limit of ${amt(s.perPaymentCap, info.decimals)} ${info.symbol}`);
    else if (amount > budget) why.push("Would exceed the agent's daily limit");
    if (!allowed.get((inv.payee as string).toLowerCase())) why.push("Merchant is not on the allowlist");

    if (why.length === 0) {
      budget -= amount;
      if (payable === null) payable = id;
      rows.push({ ...base, lane: "agent", why: [] });
    } else rows.push({ ...base, lane: "you", why });
  }
  return { rows, payable };
}

const when = (r: Row) =>
  r.lane === "paid" ? "settled" : r.lane === "closed" ? "closed" : `expires in ${dur(r.expiry - Math.floor(Date.now() / 1000))}`;

export function mountInvoices(root: HTMLElement, ctx: Ctx) {
  root.innerHTML = `
  <article class="card sheet hidden" id="iSheet">
    <h2 id="iSheetT">Approve</h2>
    <p class="muted" id="iSheetP"></p>
    ${duoHtml("i")}
  </article>
  <div class="lanes">
    <section class="lane you"><h3>Needs you <i id="nYou">0</i></h3><div id="lYou"></div></section>
    <section class="lane agent"><h3>Agent will pay <i id="nAgent">0</i></h3><div id="lAgent"></div></section>
    <section class="lane paid"><h3>Paid <i id="nPaid">0</i></h3><div id="lPaid"></div></section>
  </div>
  <details class="card closed"><summary>Closed invoices <span id="nClosed"></span></summary><div id="lClosed"></div></details>
  <article class="card cost"><h2>What each path costs</h2><div id="costBox"><p class="muted">Reading the chain…</p></div></article>`;

  const q = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;

  const card = (r: Row, info: WalletInfo) => `
    <div class="inv ${r.lane}">
      <div class="inv-top"><b>#${r.id}</b><span class="amt">${amt(r.amount, info.decimals)} ${esc(info.symbol)}</span></div>
      <div class="inv-meta"><span>to ${esc(short(r.payee))}</span><span>${when(r)}</span></div>
      ${r.why.length ? `<ul class="why">${r.why.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${r.lane === "you" ? `<button class="btn small primary" data-pay="${r.id}">Approve and pay</button>` : ""}
      ${r.lane === "agent" ? `<div class="hint">The agent pays this on its own as soon as it sees it.</div>` : ""}
      ${r.lane === "paid" ? `<div class="hint">${eq(r.paidBy, ctx.wallet()) ? "Settled from this vault" : "Paid by " + esc(short(r.paidBy))}</div>` : ""}
    </div>`;

  async function paintCost(wallet: string, agent: string, payable: number | null) {
    const g = loadGas();
    let agentGas: number | null = null;
    if (agent && payable !== null) {
      try {
        const w = new Contract(wallet, ARTIFACTS.wallet.abi, ro);
        agentGas = Number(await w.payInvoice.estimateGas(payable, { from: agent }));
      } catch { agentGas = null; }
    }
    const rows: [string, string, number | null, boolean, string][] = [
      ["Agent pays an invoice", "agent key only", agentGas, false, "estimate"],
      ["You approve a payment", "wallet + post-quantum", g.approveAndPay ?? null, true, "measured"],
      ["Authorise an agent", "wallet + post-quantum", g.setAgent ?? null, true, "measured"],
            ["Withdraw from the vault", "wallet + post-quantum", g.executeTransaction ?? null, true, "measured"],
      ["Allow a merchant", "wallet + post-quantum", g.allowPayee ?? null, true, "measured"],
      ["Revoke an agent", "wallet only", g.revokeAgent ?? null, false, "measured"],
      ["Remove a merchant", "wallet only", g.disallowPayee ?? null, false, "measured"],
    ];
    const max = Math.max(1, ...rows.map((r) => r[2] ?? 0));
    q("#costBox").innerHTML = rows.map(([name, who, gas, pq, kind]) => `
      <div class="cr">
        <div class="cr-name"><b>${name}</b><small>${who}</small></div>
        <div class="cr-bar"><i class="${pq ? "pq" : ""}" style="width:${gas ? Math.max(3, (gas / max) * 100) : 0}%"></i></div>
        <div class="cr-n">${gas ? gas.toLocaleString() : "—"}<small>${gas ? kind : "not run yet"}</small></div>
      </div>`).join("") +
      `<p class="muted">Gas from real transactions on this chain. Every step that needs the post-quantum signature pays for the ML-DSA check. The agent's own payments never do.</p>`;
  }

  async function paint() {
    if (!root.isConnected) return;
    const info = ctx.info(), wallet = ctx.wallet();
    if (!info) return;
    try {
      const agent = loadWallets().find((x) => eq(x.wallet, wallet))?.agents[0] ?? "";
      const { rows, payable } = await loadBoard(wallet, info, agent);
      const by = (l: Lane) => rows.filter((r) => r.lane === l).sort((a, b) => b.id - a.id);
      const fill = (id: string, list: Row[], empty: string) => {
        q("#" + id).innerHTML = list.length ? list.map((r) => card(r, info)).join("") : `<p class="muted">${empty}</p>`;
      };
      const you = by("you"), ag = by("agent"), paid = by("paid"), closed = by("closed");
      fill("lYou", you, "Nothing is waiting for you.");
      fill("lAgent", ag, "No invoice is queued for the agent.");
      fill("lPaid", paid, "Nothing paid yet.");
      fill("lClosed", closed, "No closed invoices.");
      q("#nYou").textContent = String(you.length);
      q("#nAgent").textContent = String(ag.length);
      q("#nPaid").textContent = String(paid.length);
      q("#nClosed").textContent = closed.length ? `(${closed.length})` : "";
      root.querySelectorAll<HTMLButtonElement>("[data-pay]").forEach((b) => (b.onclick = () => onApprove(Number(b.dataset.pay))));
      await paintCost(wallet, agent, payable);
    } catch (e) { ctx.tick("Could not read invoices: " + errText(e), "err"); }
  }

  async function onApprove(id: number) {
    if (busy) return;
    busy = true;
    const sheet = q("#iSheet");
    sheet.classList.remove("hidden");
    q("#iSheetT").textContent = `Approve invoice #${id}`;
    q("#iSheetP").textContent = "Your wallet signs, then the post-quantum key signs the same payment. The wallet then pays exactly this invoice and nothing else.";
    duoReset(root, "i");
    root.querySelectorAll<HTMLButtonElement>("[data-pay]").forEach((b) => (b.disabled = true));
    sheet.scrollIntoView({ behavior: "smooth", block: "start" });
    try {
      ctx.tick("Sign with your wallet first, then the post-quantum key signs the same payment…");
      const r = await approvePay(ctx.wallet(), id, duoCtl(root, "i"));
      ctx.tick(`Invoice #${id} paid with your approval.`, "ok", r.hash);
      await ctx.refresh();
    } catch (e) { ctx.tick(errText(e), "err"); }
    busy = false;
    await paint();
  }

  if (off) off();
  const h = () => { if (!busy) void paint(); };
  window.addEventListener("pqleash:refreshed", h);
  off = () => window.removeEventListener("pqleash:refreshed", h);
  void paint();
}