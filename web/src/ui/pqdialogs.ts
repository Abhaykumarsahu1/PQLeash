import { errText, ro } from "../chain";
import { deriveFromSeed, restoreKey, seedFromPhrase, unlockEntry } from "../pqvault";
import type { VaultEntry } from "../pqvault";
import { modal } from "./wallets";

const MIN_PASS = 8;
const q = <T extends HTMLElement>(root: ParentNode, s: string) => root.querySelector(s) as T;

function pickThree(n: number): number[] {
  const s = new Set<number>();
  while (s.size < 3) s.add(Math.floor(Math.random() * n));
  return [...s].sort((a, b) => a - b);
}

export function askNewKey(phrase: string): Promise<string | null> {
  return new Promise((resolve) => {
    const words = phrase.split(" ");
    const ask = pickThree(words.length);
    const { ov, close } = modal("Save your recovery phrase", `
      <h2>Save your recovery phrase</h2>
      <p class="muted">These 24 words <b>are</b> your post-quantum key. Write them on paper and keep them private. If this browser's data is ever lost, they are the only way back to your wallet's second lock.</p>
      <p class="perr warn">This is not your MetaMask phrase. Never type your MetaMask phrase into this or any website.</p>
      <div class="phrase" id="ph"></div>
      <label>Check: type the words you wrote down</label>
      <div class="trio" id="chk">${ask.map((i) => `<div><label>Word ${i + 1}</label><input data-i="${i}" autocomplete="off" spellcheck="false" /></div>`).join("")}</div>
      <label>Passphrase for this device</label>
      <input id="p1" type="password" autocomplete="new-password" placeholder="At least ${MIN_PASS} characters" />
      <input id="p2" type="password" autocomplete="new-password" placeholder="Repeat the passphrase" style="margin-top:8px" />
      <p class="muted fine">The passphrase locks the key inside this browser. If you forget it, the 24 words still restore everything.</p>
      <p class="perr" id="err"></p>
      <button class="btn primary" id="go">I saved it, continue</button>`, () => resolve(null));
    q(ov, ".wbox").classList.add("wide");
    const grid = q(ov, "#ph");
    words.forEach((w, i) => {
      const cell = document.createElement("div");
      cell.className = "pw";
      const n = document.createElement("i");
      n.textContent = String(i + 1);
      cell.append(n, document.createTextNode(w));
      grid.appendChild(cell);
    });
    const err = q(ov, "#err");
    q(ov, "#go").onclick = () => {
      const bad = ask.some((i) => q<HTMLInputElement>(ov, `[data-i="${i}"]`).value.trim().toLowerCase() !== words[i]);
      const p1 = q<HTMLInputElement>(ov, "#p1").value, p2 = q<HTMLInputElement>(ov, "#p2").value;
      if (bad) { err.textContent = "One of the words does not match. Check your paper copy."; return; }
      if (p1.length < MIN_PASS) { err.textContent = `The passphrase needs at least ${MIN_PASS} characters.`; return; }
      if (p1 !== p2) { err.textContent = "The two passphrases differ."; return; }
      close();
      resolve(p1);
    };
  });
}

export function askUnlock(e: VaultEntry): Promise<boolean> {
  return new Promise((resolve) => {
    const { ov, close } = modal("Unlock your post-quantum key", `
      <h2>Unlock your post-quantum key</h2>
      <p class="muted">Enter the passphrase you chose for this device. The key stays unlocked until you lock it or close the tab.</p>
      <input id="pw" type="password" autocomplete="current-password" placeholder="Passphrase" />
      <p class="perr" id="err"></p>
      <button class="btn primary" id="go">Unlock</button>
      <button class="btn small" id="forgot">I forgot it: restore with my 24 words</button>`, () => resolve(false));
    const pw = q<HTMLInputElement>(ov, "#pw"), err = q(ov, "#err"), go = q<HTMLButtonElement>(ov, "#go");
    pw.focus();
    const run = async () => {
      go.disabled = true;
      err.textContent = "Unlocking…";
      try { await unlockEntry(e, pw.value); close(); resolve(true); }
      catch (x) { err.textContent = errText(x); go.disabled = false; }
    };
    go.onclick = run;
    pw.onkeydown = (ev) => { if (ev.key === "Enter") void run(); };
    q(ov, "#forgot").onclick = async () => { close(); resolve(await askRestore(e.blob)); };
  });
}

export function askRestore(blob: string): Promise<boolean> {
  return new Promise((resolve) => {
    const { ov, close } = modal("Restore your post-quantum key", `
      <h2>Restore your post-quantum key</h2>
      <p class="muted">This browser does not have the key for this wallet. Enter your 24-word recovery phrase to restore it here. It is checked against the key the wallet trusts on-chain.</p>
      <p class="perr warn">Use only the PQLeash phrase you saved when you forged this wallet. Never your MetaMask phrase.</p>
      <label>Recovery phrase (24 words)</label>
      <textarea id="ph" rows="4" spellcheck="false" autocomplete="off" placeholder="word1 word2 word3 …"></textarea>
      <label>New passphrase for this device</label>
      <input id="p1" type="password" autocomplete="new-password" placeholder="At least ${MIN_PASS} characters" />
      <input id="p2" type="password" autocomplete="new-password" placeholder="Repeat the passphrase" style="margin-top:8px" />
      <p class="perr" id="err"></p>
      <button class="btn primary" id="go">Restore</button>`, () => resolve(false));
    q(ov, ".wbox").classList.add("wide");
    const err = q(ov, "#err"), go = q<HTMLButtonElement>(ov, "#go");
    go.onclick = async () => {
      go.disabled = true;
      err.textContent = "";
      try {
        const seed = seedFromPhrase(q<HTMLTextAreaElement>(ov, "#ph").value);
        const p1 = q<HTMLInputElement>(ov, "#p1").value, p2 = q<HTMLInputElement>(ov, "#p2").value;
        if (p1.length < MIN_PASS) throw new Error(`The passphrase needs at least ${MIN_PASS} characters.`);
        if (p1 !== p2) throw new Error("The two passphrases differ.");
        err.textContent = "Checking against the chain…";
        const d = deriveFromSeed(seed);
        const onchain = (await ro.getCode(blob)).toLowerCase();
        if (onchain === "0x") throw new Error("No key is registered at that address on this network.");
        if (onchain !== d.blobHex.toLowerCase()) throw new Error("These words do not match the key this wallet trusts. Check the words, or try another phrase.");
        await restoreKey(seed, p1, blob);
        seed.fill(0);
        close();
        resolve(true);
      } catch (x) { err.textContent = errText(x); go.disabled = false; }
    };
  });
}

export function askPass(title: string, text: string): Promise<string | null> {
  return new Promise((resolve) => {
    const { ov, close } = modal(title, `
      <h2></h2><p class="muted"></p>
      <input id="pw" type="password" autocomplete="current-password" placeholder="Passphrase" />
      <button class="btn primary" id="go">Continue</button>`, () => resolve(null));
    q(ov, "h2").textContent = title;
    q(ov, ".muted").textContent = text;
    const pw = q<HTMLInputElement>(ov, "#pw");
    pw.focus();
    const done = () => { if (!pw.value) return; close(); resolve(pw.value); };
    q(ov, "#go").onclick = done;
    pw.onkeydown = (e) => { if (e.key === "Enter") done(); };
  });
}

export function askNewPass(title: string, text: string): Promise<string | null> {
  return new Promise((resolve) => {
    const { ov, close } = modal(title, `
      <h2></h2><p class="muted"></p>
      <input id="p1" type="password" autocomplete="new-password" placeholder="At least ${MIN_PASS} characters" />
      <input id="p2" type="password" autocomplete="new-password" placeholder="Repeat the passphrase" style="margin-top:8px" />
      <p class="perr" id="err"></p>
      <button class="btn primary" id="go">Save</button>`, () => resolve(null));
    q(ov, "h2").textContent = title;
    q(ov, ".muted").textContent = text;
    const err = q(ov, "#err");
    q(ov, "#go").onclick = () => {
      const p1 = q<HTMLInputElement>(ov, "#p1").value, p2 = q<HTMLInputElement>(ov, "#p2").value;
      if (p1.length < MIN_PASS) { err.textContent = `The passphrase needs at least ${MIN_PASS} characters.`; return; }
      if (p1 !== p2) { err.textContent = "The two passphrases differ."; return; }
      close();
      resolve(p1);
    };
  });
}