import { ZeroAddress, formatUnits, getAddress, isAddress, parseUnits } from "ethers";
import { CHAIN } from "../config";
import { errText, esc, passiveAccount, ro } from "../chain";
import { withdraw } from "../actions";
import { amt } from "./controls";
import type { Ctx } from "./controls";
import { duoCtl, duoHtml, duoReset } from "./duo";

let off: (() => void) | null = null;
let busy = false;

export function mountWithdraw(root: HTMLElement, ctx: Ctx) {
  let asset: "token" | "native" = "token";
  root.innerHTML = `
  <article class="card">
    <h2>Withdraw from the vault</h2>
    <p class="muted">The one way money leaves the vault by your hand. It needs both of your signatures, and the agent can never do it.</p>
    <div class="tabsel">
      <button class="fchip on" data-a="token">Vault token</button>
      <button class="fchip" data-a="native">${esc(CHAIN.currency)} (gas coin)</button>
    </div>
    <label>Send to</label>
    <div class="row"><input id="wTo" placeholder="Recipient address 0x…" /><button class="btn small" id="wMe">My account</button></div>
    <label>Amount <span id="wBal"></span></label>
    <div class="row"><input id="wAmt" inputmode="decimal" placeholder="0" /><button class="btn small" id="wMax">Max</button></div>
    ${duoHtml("w")}
    <button class="btn primary" id="wReview">Review withdrawal</button>
    <div id="wSum" class="wd-sum hidden"></div>
  </article>`;

  const q = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;
  const dec = () => (asset === "token" ? ctx.info()?.decimals ?? 6 : 18);
  const label = () => (asset === "token" ? ctx.info()?.symbol ?? "" : CHAIN.currency);

    async function balance(): Promise<bigint> {
    const info = ctx.info();
    if (!info) return 0n;
    return asset === "token" ? info.balance : await ro.getBalance(ctx.wallet());
  }
  async function paintBal() {
    if (!root.isConnected) return;
    try { q("#wBal").textContent = `· vault holds ${amt(await balance(), dec())} ${label()}`; }
    catch { /* leave it blank */ }
  }

  root.querySelectorAll<HTMLElement>("[data-a]").forEach((b) => {
    b.onclick = () => {
      asset = b.dataset.a as "token" | "native";
      root.querySelectorAll<HTMLElement>("[data-a]").forEach((x) => x.classList.toggle("on", x === b));
      q("#wSum").classList.add("hidden");
      void paintBal();
    };
  });
  q("#wMe").onclick = async () => { q<HTMLInputElement>("#wTo").value = await passiveAccount(); };
  q("#wMax").onclick = async () => { q<HTMLInputElement>("#wAmt").value = formatUnits(await balance(), dec()); };

    q("#wReview").onclick = async () => {
    try {
      const info = ctx.info();
      if (!info) throw new Error("The wallet is still loading. Wait a moment and try again.");
      const raw = q<HTMLInputElement>("#wTo").value.trim();
      if (!isAddress(raw)) throw new Error("Enter a valid recipient address.");
      const to = getAddress(raw);
      if (to === ZeroAddress) throw new Error("The zero address is a burn address. Pick a real recipient.");
      if (to === getAddress(ctx.wallet())) throw new Error("The recipient is the vault itself.");
      const value = parseUnits(q<HTMLInputElement>("#wAmt").value.trim() || "0", dec());
      if (value <= 0n) throw new Error("Enter an amount above zero.");
      if (value > (await balance())) throw new Error("The vault holds less than that.");

      const sum = q("#wSum");
      sum.classList.remove("hidden");
      sum.innerHTML = `<b>Check this carefully. It cannot be undone.</b>
        <div>Move <b>${esc(amt(value, dec()))} ${esc(label())}</b> out of the vault to:</div>
        <code>${esc(to)}</code>
        <div class="muted">Your wallet will ask you to sign a message that shows only a code, so this summary is what you are agreeing to.</div>
        <div class="row"><button class="btn warn" id="wGo">Confirm and sign</button><button class="btn small" id="wNo">Cancel</button></div>`;
      q("#wNo").onclick = () => sum.classList.add("hidden");
      q("#wGo").onclick = () => { void go(to, value); };
    } catch (e) { ctx.tick(errText(e), "err"); }
  };

    async function go(to: string, value: bigint) {
    const info = ctx.info();
    if (busy || !info) return;
    busy = true;
    const btns = root.querySelectorAll<HTMLButtonElement>("button");
    btns.forEach((b) => (b.disabled = true));
    duoReset(root, "w");
    try {
      ctx.tick("Sign with your wallet first, then the post-quantum key signs the same withdrawal…");
      const r = await withdraw(ctx.wallet(), to, value, asset === "token" ? info.token : null, duoCtl(root, "w"));
      ctx.tick("Withdrawal complete.", "ok", r.hash);
      q("#wSum").classList.add("hidden");
      q<HTMLInputElement>("#wAmt").value = "";
      await ctx.refresh();
      await paintBal();
    } catch (e) { ctx.tick(errText(e), "err"); }
    btns.forEach((b) => (b.disabled = false));
    busy = false;
  }

  if (off) off();
  const h = () => { if (!busy) void paintBal(); };
  window.addEventListener("pqleash:refreshed", h);
  off = () => window.removeEventListener("pqleash:refreshed", h);
  void paintBal();
}