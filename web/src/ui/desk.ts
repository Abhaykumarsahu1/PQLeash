import { Wallet, getAddress, isAddress, parseUnits } from "ethers";
import { errText, passiveAccount, ro } from "../chain";
import { issueInvoice } from "../actions";
import { loadWallets } from "../store";
import { eq } from "./controls";
import type { Ctx } from "./controls";

export function mountDesk(root: HTMLElement, ctx: Ctx) {
  const wallet = ctx.wallet();
  const saved = loadWallets().find((x) => eq(x.wallet, wallet));
  root.innerHTML = `
  <div class="grid2">
    <article class="card">
      <h2>Merchant desk</h2>
      <p class="muted">Play the merchant. Issue an invoice and watch your agent react. Anyone can issue one; your allowlist decides whether the agent may pay it.</p>
      <div class="presets">
        <button class="btn small" data-p="normal">Normal bill</button>
        <button class="btn small" data-p="big">Big bill</button>
        <button class="btn small warn" data-p="stranger">Stranger's bill</button>
      </div>
      <p class="muted">Normal and Big use your first allowlisted merchant. Add one on the Leash tab first.</p>
      <label>Pay to (merchant address)</label>
      <input id="dPayee" placeholder="0x…" />
      <div class="trio">
        <div><label>Amount</label><input id="dAmt" value="0.5" inputmode="decimal" /></div>
        <div><label>Valid (hours)</label><input id="dHours" value="24" inputmode="numeric" /></div>
        <div><label>Reference</label><input id="dRef" placeholder="order-1" /></div>
      </div>
      <button class="btn primary" id="dIssue">Issue invoice</button>
      <div class="out" id="dOut"></div>
    </article>
    <article class="card">
      <h2>Run the agent</h2>
      <p class="muted">The agent is a separate program that watches the registry. In a terminal:</p>
      <pre class="cmd" id="dCmd"></pre>
      <button class="btn small" id="dCopy">Copy command</button>
      <ol class="how">
        <li><b>Normal bill</b> lands in <em>Agent will pay</em>. The agent pays it within seconds.</li>
        <li><b>Big bill</b> lands in <em>Needs you</em>: above the agent's per-payment limit. You approve it with two signatures.</li>
        <li><b>Stranger's bill</b> also lands in <em>Needs you</em>: the merchant is not allowlisted, so the agent will never pay it alone.</li>
      </ol>
    </article>
  </div>`;

  const q = <T extends HTMLElement>(s: string) => root.querySelector(s) as T;
  const put = (id: string, v: string) => { q<HTMLInputElement>("#" + id).value = v; };

  const cmd = `cd ~/pqleash && source ~/pqvenv/bin/activate
export RPC=<your RPC URL>
export WALLET=${wallet}
export AGENT_PK=<the agent key you copied>
python3 agent/payment_agent.py`;
  q("#dCmd").textContent = cmd;
  q("#dCopy").onclick = () => navigator.clipboard?.writeText(cmd);

  root.querySelectorAll<HTMLElement>("[data-p]").forEach((b) => {
    b.onclick = async () => {
      const kind = b.dataset.p;
      if (kind === "stranger") {
        put("dPayee", Wallet.createRandom().address);
        put("dAmt", "0.3");
        put("dRef", "stranger-bill");
      } else {
        put("dPayee", saved?.payees?.[0] ?? (await passiveAccount()));
        put("dAmt", kind === "big" ? "1.5" : "0.5");
        put("dRef", kind === "big" ? "big-bill" : "normal-bill");
      }
    };
  });

  q("#dIssue").onclick = async () => {
    const btn = q<HTMLButtonElement>("#dIssue");
    btn.disabled = true;
    try {
      const info = ctx.info();
      if (!info) throw new Error("The wallet is still loading. Wait a moment and try again.");
      const raw = q<HTMLInputElement>("#dPayee").value.trim();
      if (!isAddress(raw)) throw new Error("Enter a valid merchant address, or press a preset.");
      const amount = parseUnits(q<HTMLInputElement>("#dAmt").value.trim() || "0", info.decimals);
      if (amount <= 0n) throw new Error("Enter an amount above zero.");
      const hours = Number(q<HTMLInputElement>("#dHours").value);
      if (!Number.isFinite(hours) || hours < 1 || hours > 720) throw new Error("Validity must be between 1 and 720 hours.");
      const block = await ro.getBlock("latest");
      const expiry = (block?.timestamp ?? Math.floor(Date.now() / 1000)) + Math.floor(hours * 3600);

      ctx.tick("Confirm the invoice in your wallet. Any account can play the merchant.");
      const r = await issueInvoice(info.registry, getAddress(raw), info.token, amount, expiry, q<HTMLInputElement>("#dRef").value);
      ctx.tick(`Invoice #${r.id} issued.`, "ok", r.hash);
      q("#dOut").innerHTML = `<b>Invoice #${r.id}</b> is on the registry. <button class="btn small" id="dGo">See it on the board</button>`;
      q("#dGo").onclick = () => ctx.go?.("invoices");
      await ctx.refresh();
    } catch (e) { ctx.tick(errText(e), "err"); }
    btn.disabled = false;
  };
}