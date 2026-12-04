import { errText, esc, short } from "../chain";
import { CHAIN, txUrl } from "../config";
import { loadLedger } from "../ledger";
import type { Cat, LedgerData } from "../ledger";
import { loadWallets } from "../store";
import { eq } from "./controls";
import type { Ctx } from "./controls";

let off: (() => void) | null = null;
let cache: { wallet: string; data: LedgerData } | null = null;
let busy = false;
let filter: "all" | Cat = "all";
let sig = "";

const ago = (ts: number) => {
  const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  return s < 60 ? "just now" : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} d ago`;
};

export function mountLedger(root: HTMLElement, ctx: Ctx) {
  root.innerHTML = `
  <article class="card ledger-head">
    <div>
      <h2>Ledger</h2>
      <p class="muted">Every action on this wallet, read straight from the chain. Nothing here is typed in by hand: each line links to its transaction.</p>
      <p class="legend"><i class="lg agent"></i>agent alone <i class="lg pq"></i>needed your two signatures <i class="lg cut"></i>tightened or cancelled</p>
    </div>
    <div class="row">
      <button class="btn small" id="lRefresh">Refresh</button>
      <button class="btn small" id="lExport">Export JSON</button>
    </div>
  </article>
  <div class="filters">
    <button class="fchip on" data-f="all">All</button>
    <button class="fchip" data-f="owner">You</button>
    <button class="fchip" data-f="agent">Agent</button>
    <button class="fchip" data-f="invoice">Invoices</button>
  </div>
  <p class="muted" id="lNote"></p>
  <div class="tl" id="lList"><p class="muted">Reading the chain…</p></div>`;

  const q = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;
  if (!cache || cache.wallet !== ctx.wallet()) sig = "";

  function paint() {
    const hit = cache;
    if (!root.isConnected || !hit || hit.wallet !== ctx.wallet()) return;
    const d = hit.data;
    const list = d.entries.filter((e) => filter === "all" || e.cat === filter).slice().reverse();
    q("#lList").innerHTML = list.length
      ? list.map((e) => `
        <div class="tl-item ${e.tone}">
          <i class="tl-dot"></i>
          <div class="tl-top"><b>${esc(e.title)}</b><span>${e.ts ? `${ago(e.ts)} · ${esc(new Date(e.ts * 1000).toLocaleString())}` : `block ${e.block}`}</span></div>
          <div class="tl-detail">${esc(e.detail)}</div>
          <a href="${esc(txUrl(e.tx))}" target="_blank" rel="noopener">${esc(short(e.tx))} ↗</a>
        </div>`).join("")
      : `<p class="muted">Nothing here yet. Actions appear as soon as they are mined.</p>`;
    const partial = d.reached > d.from;
    q("#lNote").textContent = `${d.entries.length} events · scanned blocks ${d.reached.toLocaleString()} to ${d.latest.toLocaleString()} via ${d.source}.` +
      (partial ? ` Older history is hidden because the provider limits log queries. Connect MetaMask on ${CHAIN.name} for the full history.` : "");
  }

  async function load() {
    const info = ctx.info(), wallet = ctx.wallet();
    if (!info || busy) return;
    busy = true;
    if (!cache || cache.wallet !== wallet) q("#lNote").textContent = "Reading the chain…";
    try {
      const dep = loadWallets().find((x) => eq(x.wallet, wallet))?.deployBlock ?? 0;
      const data = await loadLedger(wallet, info, dep);
      cache = { wallet, data };
      sig = `${info.nonce}:${info.balance}`;
      paint();
    } catch (e) {
      ctx.tick("Could not read the ledger: " + errText(e), "err");
    }
    busy = false;
  }

  root.querySelectorAll<HTMLElement>("[data-f]").forEach((b) => {
    b.onclick = () => {
      filter = (b.dataset.f ?? "all") as "all" | Cat;
      root.querySelectorAll<HTMLElement>("[data-f]").forEach((x) => x.classList.toggle("on", x === b));
      paint();
    };
  });
  root.querySelectorAll<HTMLElement>("[data-f]").forEach((x) => x.classList.toggle("on", x.dataset.f === filter));

  q("#lRefresh").onclick = () => { void load(); };
  q("#lExport").onclick = () => {
    const d = cache?.data;
    if (!d) return;
    const body = {
      chain: CHAIN.name, wallet: ctx.wallet(), exportedAt: new Date().toISOString(),
      scanned: { fromBlock: d.reached, toBlock: d.latest },
      entries: d.entries.map((e) => ({
        time: e.ts ? new Date(e.ts * 1000).toISOString() : null, block: e.block,
        title: e.title, detail: e.detail, tx: e.tx, explorer: txUrl(e.tx),
      })),
    };
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }));
    a.download = `pqleash-ledger-${ctx.wallet().slice(2, 8)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  paint();
  if (off) off();
  const h = () => {
    const i = ctx.info();
    if (i && `${i.nonce}:${i.balance}` !== sig) void load();
  };
  window.addEventListener("pqleash:refreshed", h);
  off = () => window.removeEventListener("pqleash:refreshed", h);
  void load();
}