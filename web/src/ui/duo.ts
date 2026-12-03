import type { DuoFn } from "../actions";

export const duoHtml = (p: string) => `
  <div class="duo" id="${p}-duo">
    <div class="dl" data-k="ecdsa"><span class="dl-ic"></span><b>1 · Wallet</b><small>ECDSA</small><em></em></div>
    <i class="dl-wire"></i>
    <div class="dl pq" data-k="mldsa"><span class="dl-ic"></span><b>2 · Post-quantum</b><small>ML-DSA-44</small><em></em></div>
    <i class="dl-wire"></i>
    <div class="dl" data-k="send"><span class="dl-ic"></span><b>3 · Chain</b><small>simulate, then send</small><em></em></div>
  </div>`;

export const duoCtl = (root: ParentNode, p: string): DuoFn => (k, s, note) => {
  const el = root.querySelector(`#${p}-duo .dl[data-k="${k}"]`);
  if (!el) return;
  el.className = "dl" + (k === "mldsa" ? " pq" : "") + " " + s;
  const em = el.querySelector("em");
  if (em) em.textContent = note ?? "";
};

export const duoReset = (root: ParentNode, p: string) =>
  (["ecdsa", "mldsa", "send"] as const).forEach((k) => duoCtl(root, p)(k, "idle"));