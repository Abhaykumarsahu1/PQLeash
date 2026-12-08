import { listWallets, short } from "../chain";
import type { WalletOption } from "../chain";

export type WalletPick = { kind: "wallet"; wallet: WalletOption } | { kind: "disconnect" } | null;

export function modal(label: string, html: string, onCancel: () => void) {
  const ov = document.createElement("div");
  ov.className = "wdlg";
  ov.innerHTML = `<div class="wbox" role="dialog" aria-modal="true" aria-label="${label}"><button class="wclose" aria-label="Close">×</button>${html}</div>`;
  document.body.appendChild(ov);
  const key = (e: KeyboardEvent) => { if (e.key === "Escape") cancel(); };
  const close = () => { document.removeEventListener("keydown", key); ov.remove(); };
  const cancel = () => { close(); onCancel(); };
  document.addEventListener("keydown", key);
  ov.onclick = (e) => { if (e.target === ov) cancel(); };
  (ov.querySelector(".wclose") as HTMLElement).onclick = cancel;
  return { ov, close };
}

export function openWalletDialog(account: string): Promise<WalletPick> {
  return new Promise((resolve) => {
    if (document.querySelector(".wdlg")) { resolve(null); return; }
    const { ov, close } = modal("Connect a wallet", `
      <h2>Connect a wallet</h2>
      <p class="muted" id="wsub"></p>
      <div class="wlist" id="wlist"><p class="muted">Looking for wallets…</p></div>
      <div id="wfoot"></div>`, () => resolve(null));
    const q = <T extends HTMLElement>(s: string) => ov.querySelector(s) as T;
    q("#wsub").textContent = account
      ? `Connected as ${short(account)}. Pick a wallet to switch, or disconnect.`
      : "Choose the wallet extension you want to use.";

    if (account) {
      q("#wfoot").innerHTML = `<button class="btn small warn" id="wDis">Disconnect from this page</button>
        <p class="muted fine">This only forgets the connection here. To fully revoke access, use your wallet's connected-sites settings.</p>`;
      q("#wDis").onclick = () => { close(); resolve({ kind: "disconnect" }); };
    }

    void listWallets().then((ws) => {
      const list = q("#wlist");
      list.textContent = "";
      if (!ws.length) {
        list.innerHTML = `<p class="muted">No wallet extension was found in this browser. Install one, then reload.</p>
          <a class="btn small" href="https://metamask.io/download" target="_blank" rel="noopener">Get MetaMask</a>`;
        return;
      }
      for (const w of ws) {
        const b = document.createElement("button");
        b.className = "wopt";
        if (/^(data:image\/|https:\/\/)/.test(w.icon)) {
          const img = document.createElement("img");
          img.src = w.icon;
          img.alt = "";
          b.appendChild(img);
        } else {
          const ph = document.createElement("span");
          ph.className = "wopt-ph";
          b.appendChild(ph);
        }
        const name = document.createElement("b");
        name.textContent = w.name;
        b.appendChild(name);
        const go = document.createElement("i");
        go.textContent = "Connect →";
        b.appendChild(go);
        b.onclick = () => { close(); resolve({ kind: "wallet", wallet: w }); };
        list.appendChild(b);
      }
      (list.querySelector("button") as HTMLElement | null)?.focus();
    });
  });
}

export function openNeedWallet(): Promise<"forge" | "open" | null> {
  return new Promise((resolve) => {
    if (document.querySelector(".wdlg")) { resolve(null); return; }
    const { ov, close } = modal("Create or add a wallet", `
      <h2>Create or add a wallet first</h2>
      <p class="muted">The console runs on an AgentWallet. Forge a new one in a few minutes, or open one you already have.</p>
      <div class="wchoice">
        <button class="btn primary" id="nwF">Forge a new wallet</button>
        <button class="btn" id="nwO">Open an existing one</button>
      </div>`, () => resolve(null));
    const forge = ov.querySelector("#nwF") as HTMLElement;
    forge.onclick = () => { close(); resolve("forge"); };
    (ov.querySelector("#nwO") as HTMLElement).onclick = () => { close(); resolve("open"); };
    forge.focus();
  });
}