import { formatUnits, getAddress, isAddress } from "ethers";
import { CHAIN, CONFIG_ERROR, addrUrl, txUrl } from "../config";
import { connect, errText, esc, passiveAccount, readSession, readWallet, short } from "../chain";
import type { WalletInfo } from "../chain";
import { forgeWallet } from "../deploy";
import type { StepId } from "../deploy";
import { helperUp } from "../pq";
import { lastWallet, loadWallets, patchWallet, saveWallet, setLast } from "../store";
import { heroSvg } from "./hero";
import type { HeroState } from "./hero";
import { mountControls } from "./controls";
import type { Tab } from "./controls";
import { mountInvoices } from "./invoices";
import { mountDesk } from "./desk";
import { mountLedger } from "./ledger";
import { mountLab } from "./lab";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const S = { account: "", owner: "", helper: false, wallet: "", info: null as WalletInfo | null, tab: "leash" as Tab };

function tick(msg: string, kind: "info" | "ok" | "err" = "info", tx?: string) {
  const t = $("#ticker");
  t.className = kind;
  t.textContent = msg;
  if (tx) {
    const a = document.createElement("a");
    a.href = txUrl(tx);
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = "view transaction ↗";
    t.appendChild(a);
  }
}

const NAV = [["01", "Leash", "leash"], ["02", "Invoices", "invoices"], ["03", "Desk", "desk"], ["04", "Ledger", "ledger"], ["05", "Lab", "lab"]] as const;

export function mountApp() {
  const app = $("#app");
  if (CONFIG_ERROR) {
    app.innerHTML = `<div class="fatal card"><h2>One thing missing</h2><p>${esc(CONFIG_ERROR)}</p></div>`;
    return;
  }
  app.innerHTML = `
  <div class="app">
    <aside class="rail">
      <div class="mark" title="PQLeash">PQ</div>
      <nav>${NAV.map(([n, l, t]) => `<button class="nav" data-tab="${t}" ${t ? "" : `disabled title="Coming in the next stage"`}><i>${n}</i>${l}</button>`).join("")}</nav>
      <div class="rail-foot">${esc(CHAIN.name)}</div>
    </aside>
    <main class="stage">
      <header class="topbar">
        <div><div class="brand">PQLeash</div><div class="tag">a quantum-safe leash for AI agents</div></div>
        <div class="chips">
          <span class="chip" id="cHelper">helper …</span>
          <button class="btn small" id="cAcct">Connect wallet</button>
        </div>
      </header>
      <section id="view"></section>
    </main>
  </div>`;

  $("#cAcct").onclick = onConnect;
  document.querySelectorAll<HTMLButtonElement>(".nav[data-tab]").forEach((b) => (b.onclick = () => go(b.dataset.tab as Tab)));
  S.wallet = loadWallets().some((w) => w.wallet === lastWallet()) ? lastWallet() : "";
  show();
  paintHelper();
  passiveAccount().then((a) => { S.account = a; paintAccount(); });
  setInterval(() => { paintHelper(); refresh(); }, 12000);
}

const ctxFor = () => ({ wallet: () => S.wallet, info: () => S.info, tick, refresh, go });

function go(t: Tab) { S.tab = t; show(); }

function show() {
  document.querySelectorAll<HTMLElement>(".nav[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === S.tab && !!S.wallet));
  if (!S.wallet) return showDoor();
  if (S.tab === "invoices") return showInvoices();
  if (S.tab === "desk") return showDesk();
  if (S.tab === "ledger") return showLedger();
  if (S.tab === "lab") return showLab();
  showLeash();
}

function showInvoices() {
  $("#view").innerHTML = `<div id="invoices"></div>`;
  mountInvoices($("#invoices"), ctxFor());
  void refresh();
}

function showDesk() {
  $("#view").innerHTML = `<div id="desk"></div>`;
  mountDesk($("#desk"), ctxFor());
}

function showLedger() {
  $("#view").innerHTML = `<div id="ledger"></div>`;
  mountLedger($("#ledger"), ctxFor());
  void refresh();
}

function showLab() {
  $("#view").innerHTML = `<div id="lab"></div>`;
  mountLab($("#lab"), ctxFor());
  void refresh();
}

async function paintHelper() {
  S.helper = await helperUp();
  const c = $("#cHelper");
  c.textContent = S.helper ? "helper online" : "helper offline";
  c.className = "chip " + (S.helper ? "ok" : "bad");
}

function paintAccount() {
  const b = $("#cAcct");
  b.textContent = S.account ? short(S.account) : "Connect wallet";
  const wrong = !!S.account && !!S.owner && S.account.toLowerCase() !== S.owner.toLowerCase();
  b.classList.toggle("warn", wrong);
  b.title = wrong ? "This account is not the wallet's owner" : "";
}

async function onConnect() {
  try {
    const c = await connect();
    S.account = c.account;
    paintAccount();
    tick("Wallet connected.", "ok");
  } catch (e) { tick(errText(e), "err"); }
}

const STEPS: [StepId, string, string][] = [
  ["connect", "Connect and check funds", "Your account becomes the ECDSA owner."],
  ["infra", "Token and invoice registry", "Deployed once, reused after that."],
  ["key", "Make the ML-DSA-44 key", "Your local helper makes it. The secret never leaves your machine."],
  ["blob", "Register the key on-chain", "The 20,545-byte public key is stored as contract code."],
  ["wallet", "Deploy the AgentWallet", "Hybrid signatures plus spend rules, in one contract."],
];

function showDoor() {
  const saved = loadWallets();
  $("#view").innerHTML = `
  <div class="door">
    <p class="kicker">POST-QUANTUM · AGENT PAYMENTS</p>
    <h1>Give your AI agent a wallet.<br/><em>Keep the leash.</em></h1>
    <p class="lede">The agent pays invoices on its own, inside caps you set. Anything bigger waits for you, signed with two keys, one of them quantum-safe.</p>
    <div class="door-grid">
      <article class="card">
        <h2>Forge a new wallet</h2>
        <ol class="locks">${STEPS.map(([id, t, d], i) =>
          `<li id="lk-${id}" class="lk"><span class="lock">${i + 1}</span><div><b>${t}</b><small>${d}</small></div></li>`).join("")}</ol>
        <button class="btn primary" id="forgeBtn">Forge wallet</button>
      </article>
      <article class="card">
        <h2>Open an existing one</h2>
        <div class="saved-list">${saved.length
          ? saved.map((w) => `<button class="saved" data-w="${esc(w.wallet)}">${esc(short(w.wallet))}<small>owner ${esc(short(w.owner))}</small></button>`).join("")
          : `<p class="muted">No wallets saved in this browser yet.</p>`}</div>
        <div class="row"><input id="openAddr" placeholder="AgentWallet address 0x…" /><button class="btn" id="openBtn">Open</button></div>
      </article>
    </div>
  </div>`;

  $("#forgeBtn").onclick = onForge;
  $("#openBtn").onclick = () => openWallet(($("#openAddr") as HTMLInputElement).value.trim());
  document.querySelectorAll<HTMLElement>(".saved").forEach((b) => (b.onclick = () => openWallet(b.dataset.w ?? "")));
}

function setLock(id: StepId, st: "active" | "done" | "error") {
  const li = document.getElementById(`lk-${id}`);
  if (li) li.className = "lk " + st;
}

async function onForge() {
  const btn = $("#forgeBtn") as HTMLButtonElement;
  btn.disabled = true;
  try {
    const addr = await forgeWallet({ step: setLock, say: (m) => tick(m) });
    tick("Wallet forged and verified on-chain.", "ok");
    S.wallet = addr;
    setLast(addr);
    go("leash");
  } catch (e) {
    tick(errText(e), "err");
    btn.textContent = "Retry";
    btn.disabled = false;
  }
}

async function openWallet(raw: string) {
  try {
    if (!isAddress(raw)) throw new Error("That is not a valid address.");
    const addr = getAddress(raw);
    const w = await readWallet(addr);
    const known = loadWallets().find((x) => x.wallet.toLowerCase() === addr.toLowerCase());
    if (!known) saveWallet({ wallet: addr, owner: w.owner, blob: w.pkBlob, keyId: "", deployBlock: 0, agents: [], keyAt: 0 });
    S.wallet = addr;
    setLast(addr);
    go("leash");
  } catch (e) { tick("Could not open it: " + errText(e), "err"); }
}

function showLeash() {
  $("#view").innerHTML = `
  <div class="leash">
    <div class="card hero">
      <div class="hero-svg"></div>
      <p class="hero-note" id="heroNote">Reading the chain…</p>
    </div>
    <div class="stats">
      <div class="stat"><span>VAULT</span><b id="stBal">…</b></div>
      <div class="stat"><span>PROTECTED ACTIONS</span><b id="stNonce">…</b></div>
      <div class="stat"><span>PQ KEY</span><b id="stKey">…</b></div>
      <div class="stat"><span>OWNER</span><b id="stOwner">…</b></div>
    </div>
    <div id="controls"></div>
    <div class="card addr">
      <div><small>WALLET</small><code id="stWallet"></code></div>
      <div class="row">
        <button class="btn small" id="cp">Copy</button>
        <a class="btn small" id="ex" target="_blank" rel="noopener">Explorer</a>
        <button class="btn small" id="sw">Switch wallet</button>
      </div>
    </div>
    <details class="card track"><summary>Track an agent address</summary>
      <div class="row"><input id="trkAddr" placeholder="Agent address 0x…" /><button class="btn small" id="trkBtn">Track</button></div>
    </details>
  </div>`;

  $("#stWallet").textContent = S.wallet;
  ($("#ex") as HTMLAnchorElement).href = addrUrl(S.wallet);
  $("#cp").onclick = () => navigator.clipboard?.writeText(S.wallet);
  $("#sw").onclick = () => showDoor();
  $("#trkBtn").onclick = () => {
    const v = ($("#trkAddr") as HTMLInputElement).value.trim();
    if (!isAddress(v)) return tick("That is not a valid agent address.", "err");
    const cur = loadWallets().find((x) => x.wallet.toLowerCase() === S.wallet.toLowerCase());
    const rest = (cur?.agents ?? []).filter((a) => a.toLowerCase() !== v.toLowerCase());
    patchWallet(S.wallet, { agents: [getAddress(v), ...rest] });
    tick("Agent tracked.", "ok");
    refresh();
  };
  mountControls($("#controls"), ctxFor());
  refresh();
}

const fmtDur = (sec: number) => {
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
};
const amount = (v: bigint, dec: number) => Number(formatUnits(v, dec));

async function refresh() {
  if (!S.wallet) return;
  try {
    const w: WalletInfo = await readWallet(S.wallet);
    S.owner = w.owner;
    S.info = w;
    paintAccount();
    const view = document.querySelector(".hero-svg");
    if (!view) { window.dispatchEvent(new Event("pqleash:refreshed")); return; }

    const saved = loadWallets().find((x) => x.wallet.toLowerCase() === S.wallet.toLowerCase());
    const agent = saved?.agents[0] ?? "";

    let hero: HeroState = { mode: "none", agent: "", spent: 0, daily: 0, per: 0, symbol: w.symbol };
    let note = "No agent yet. Once you authorise one, the rope appears and tightens as it spends.";
    if (agent) {
      const s = await readSession(S.wallet, agent);
      const now = Math.floor(Date.now() / 1000);
      const alive = s.active && now <= s.expiry;
      const today = Math.floor(now / 86400);
      hero = {
        mode: alive ? "live" : "cut", agent, symbol: w.symbol,
        spent: s.lastDay === today ? amount(s.spentToday, w.decimals) : 0,
        daily: amount(s.dailyCap, w.decimals), per: amount(s.perPaymentCap, w.decimals),
      };
      note = alive
        ? `Agent ${short(agent)} is on the leash. Session expires in ${fmtDur(s.expiry - now)}.`
        : `Leash cut: the session for ${short(agent)} is ${s.active ? "expired" : "revoked or never granted"}.`;
    }
    view.innerHTML = heroSvg(hero);
    $("#heroNote").textContent = note;
    $("#stBal").textContent = `${amount(w.balance, w.decimals).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${w.symbol}`;
    $("#stNonce").textContent = w.nonce.toString();
    $("#stKey").textContent = short(w.pkBlob);
    $("#stOwner").textContent = short(w.owner);
    window.dispatchEvent(new Event("pqleash:refreshed"));
  } catch (e) { tick("Could not read the wallet: " + errText(e), "err"); }
}