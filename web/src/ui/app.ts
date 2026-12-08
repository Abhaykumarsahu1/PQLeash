import { formatUnits, getAddress, isAddress } from "ethers";
import { CHAIN, CONFIG_ERROR, addrUrl, txUrl } from "../config";
import { connect, errText, esc, peekProvider, readSession, readWallet, setChosen, setWalletPicker, short } from "../chain";
import { openNeedWallet, openWalletDialog } from "./wallets";
import type { WalletInfo } from "../chain";
import { forgeWallet } from "../deploy";
import type { StepId } from "../deploy";
import { lockAll, pqStatus } from "../pq";
import { askRestore, askUnlock } from "./pqdialogs";
import { findByBlob } from "../pqvault";
import { lastWallet, loadWallets, patchWallet, saveWallet, setLast } from "../store";
import { heroSvg } from "./hero";
import type { HeroState } from "./hero";
import { mountControls } from "./controls";
import type { Tab } from "./controls";
import { mountInvoices } from "./invoices";
import { mountDesk } from "./desk";
import { mountLedger } from "./ledger";
import { mountLab } from "./lab";
import { mountWithdraw } from "./withdraw";
import { mountLanding } from "./landing";
import { rebuildLists } from "../restore";
import { mountAgentMode } from "./agentmode";
import { agentState } from "../browseragent";
import { logoSvg } from "./logo";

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
            <button class="mark" id="markBtn" title="Back to the welcome screen">${logoSvg("rail", true)}</button>
      <nav>${NAV.map(([n, l, t]) => `<button class="nav" data-tab="${t}" ${t ? "" : `disabled title="Coming in the next stage"`}><i>${n}</i>${l}</button>`).join("")}</nav>
      <div class="rail-foot">${esc(CHAIN.name)}</div>
    </aside>
    <main class="stage">
      <header class="topbar">
        <div><div class="brand">PQLeash</div><div class="tag">a quantum-safe leash for AI agents</div></div>
        <div class="chips">
                  <span class="chip ok hidden" id="cAgent">agent running</span>
                    <button class="chip" id="cPq">PQ key</button>
          <button class="btn small" id="cAcct">Connect wallet</button>
        </div>
      </header>
      <section id="view"></section>
    </main>
  </div>`;

  $("#cAcct").onclick = onConnect;
    window.addEventListener("pqleash:account", (e) => {
    S.account = String((e as CustomEvent).detail ?? "");
    watchAccounts(peekProvider());
    paintAccount();
  });
  setWalletPicker(askWallet);
  document.querySelectorAll<HTMLButtonElement>(".nav[data-tab]").forEach((b) => (b.onclick = () => go(b.dataset.tab as Tab)));
  S.wallet = loadWallets().some((w) => w.wallet === lastWallet()) ? lastWallet() : "";
  show();
    $("#cPq").onclick = onPq;
  window.addEventListener("pqleash:pq", paintPq);
  window.addEventListener("pqleash:agent", () => $("#cAgent").classList.toggle("hidden", !agentState().running));
  paintPq();
  setInterval(() => { paintPq(); refresh(); }, 12000);
    $("#markBtn").onclick = () => openLanding();
  if (sessionStorage.getItem("pqleash.entered")) $(".app").classList.add("in");
  else openLanding();
}

function openLanding() {
  const app = $(".app");
  app.classList.remove("in");
  mountLanding(() => {
    sessionStorage.setItem("pqleash.entered", "1");
    app.classList.add("in");
  });
}

const ctxFor = () => ({ wallet: () => S.wallet, info: () => S.info, tick, refresh, go });

function go(t: Tab) {
  if (!S.wallet) { void needWallet(); return; }
  S.tab = t;
  show();
}

function show() {
    document.querySelectorAll<HTMLElement>(".nav").forEach((b) => b.classList.toggle("locked", !S.wallet));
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
  $("#view").innerHTML = `<div id="desk"></div><div id="agentmode"></div>`;
  mountDesk($("#desk"), ctxFor());
  mountAgentMode($("#agentmode"), ctxFor());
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

function paintPq() {
  const c = $("#cPq");
  const blob = S.info?.pkBlob;
  if (!S.wallet || !blob) { c.textContent = "PQ key: no wallet open"; c.className = "chip"; return; }
  const st = pqStatus(blob);
    const bn = document.getElementById("pqBanner");
  if (bn) {
    bn.classList.toggle("hidden", st === "open");
    const t = document.getElementById("pqBannerText");
    if (t) t.textContent = st === "none"
      ? "This browser does not have your post-quantum key. Restore it with your 24-word recovery phrase before you sign anything."
      : "Your post-quantum key is locked. Unlock it with your passphrase to sign.";
    const b = document.getElementById("pqBannerBtn");
    if (b) b.textContent = st === "none" ? "Restore with 24 words" : "Unlock";
  }
  c.textContent = st === "open" ? "PQ key unlocked" : st === "locked" ? "PQ key locked" : "PQ key not on this device";
  c.className = "chip " + (st === "open" ? "ok" : st === "locked" ? "" : "bad");
}

async function onPq() {
  const blob = S.info?.pkBlob;
  if (!blob) return;
  const st = pqStatus(blob);
  if (st === "open") { lockAll(); tick("Post-quantum key locked.", "info"); return; }
  if (st === "locked") { const e = findByBlob(blob); if (e) await askUnlock(e); return; }
  await askRestore(blob);
}

function paintAccount() {
  const b = $("#cAcct");
  b.textContent = S.account ? short(S.account) : "Connect wallet";
  const wrong = !!S.account && !!S.owner && S.account.toLowerCase() !== S.owner.toLowerCase();
  b.classList.toggle("warn", wrong);
  b.title = wrong ? "This account is not the wallet's owner" : "";
}

async function askWallet(): Promise<any> {
  const pick = await openWalletDialog(S.account);
  return pick && pick.kind === "wallet" ? pick.wallet.provider : null;
}

const watched = new WeakSet<object>();
function watchAccounts(p: any) {
  if (!p?.on || watched.has(p)) return;
  watched.add(p);
  p.on("accountsChanged", (a: string[]) => { S.account = a[0] ?? ""; paintAccount(); });
}

async function onConnect() {
  try {
    const pick = await openWalletDialog(S.account);
    if (!pick) return;
    if (pick.kind === "disconnect") {
      setChosen(null);
      S.account = "";
      paintAccount();
      tick("Disconnected from this page.", "info");
      return;
    }
    setChosen(pick.wallet.provider);
    await connect();
    tick(`Connected with ${pick.wallet.name}.`, "ok");
  } catch (e) {
    setChosen(null);
    tick(errText(e), "err");
  }
}

async function needWallet() {
  const choice = await openNeedWallet();
  if (!choice) return;
  showDoor();
  const target = document.getElementById(choice === "forge" ? "forgeCard" : "openCard");
  target?.scrollIntoView({ behavior: "smooth", block: "center" });
  target?.classList.add("flash");
  window.setTimeout(() => target?.classList.remove("flash"), 1800);
  if (choice === "open") (document.getElementById("openAddr") as HTMLInputElement | null)?.focus({ preventScroll: true });
}

const STEPS: [StepId, string, string][] = [
  ["connect", "Connect and check funds", "Your account becomes the ECDSA owner."],
  ["infra", "Token and invoice registry", "Deployed once, reused after that."],
    ["key", "Make the post-quantum key", "Made in your browser. You get a 24-word recovery phrase to keep."],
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
      <article class="card" id="forgeCard">
        <h2>Forge a new wallet</h2>
        <ol class="locks">${STEPS.map(([id, t, d], i) =>
          `<li id="lk-${id}" class="lk"><span class="lock">${i + 1}</span><div><b>${t}</b><small>${d}</small></div></li>`).join("")}</ol>
        <button class="btn primary" id="forgeBtn">Forge wallet</button>
      </article>
      <article class="card" id="openCard">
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
    if (!known) await rebuildNow(addr);
    go("leash");
  } catch (e) { tick("Could not open it: " + errText(e), "err"); }
}

async function rebuildNow(addr: string = S.wallet) {
  tick("Reading the wallet's history from the chain…");
  try {
    const r = await rebuildLists(addr);
    tick(`Found ${r.agents} agent(s) and ${r.payees} merchant(s) on-chain.` + (r.complete ? "" : " Older history was out of reach, so add anything missing by hand."), "ok");
    await refresh();
  } catch (e) { tick("Could not rebuild the lists: " + errText(e), "err"); }
}

function showLeash() {
  $("#view").innerHTML = `
  <div class="leash">
      <div class="pqbanner hidden" id="pqBanner"><span id="pqBannerText"></span><button class="btn small primary" id="pqBannerBtn">Restore with 24 words</button></div>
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
    <div id="withdraw"></div>
    <div class="card addr">
      <div><small>WALLET</small><code id="stWallet"></code></div>
      <div class="row">
        <button class="btn small" id="cp">Copy</button>
        <a class="btn small" id="ex" target="_blank" rel="noopener">Explorer</a>
        <button class="btn small" id="rb">Rebuild lists from chain</button>
        <button class="btn small" id="sw">Switch wallet</button>
      </div>
    </div>
    <details class="card track"><summary>Track an agent address</summary>
      <div class="row"><input id="trkAddr" placeholder="Agent address 0x…" /><button class="btn small" id="trkBtn">Track</button></div>
    </details>
  </div>`;

  $("#stWallet").textContent = S.wallet;
    $("#pqBannerBtn").onclick = onPq;
  ($("#ex") as HTMLAnchorElement).href = addrUrl(S.wallet);
  $("#cp").onclick = () => navigator.clipboard?.writeText(S.wallet);
  $("#rb").onclick = () => void rebuildNow();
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
  mountWithdraw($("#withdraw"), ctxFor());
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
    paintPq();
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