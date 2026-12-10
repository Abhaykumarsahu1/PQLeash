import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { CHAIN } from "./config";
import { buildBlob } from "./pqblob";

export interface Enc { v: 1; salt: string; iv: string; ct: string; iter: number }
export interface VaultEntry { id: string; pk: string; blob: string; enc: Enc; created: number }

const STORE = `pqleash.vault.${CHAIN.idHex}`;
const opened = new Map<string, Uint8Array>();
const bs = (u: Uint8Array) => u as unknown as BufferSource;
const toHex = (u: Uint8Array) => Array.from(u, (b) => b.toString(16).padStart(2, "0")).join("");
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const changed = () => window.dispatchEvent(new Event("pqleash:pq"));

function load(): VaultEntry[] {
  try { return JSON.parse(localStorage.getItem(STORE) ?? "[]") as VaultEntry[]; } catch { return []; }
}
function save(list: VaultEntry[]): void {
  try { localStorage.setItem(STORE, JSON.stringify(list)); }
  catch { throw new Error("This browser is blocking storage, so the key cannot be kept on this device."); }
  changed();
}

async function kdf(pass: string, salt: Uint8Array, iter: number): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: bs(salt), iterations: iter, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function encrypt(seed: Uint8Array, pass: string): Promise<Enc> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const iter = 600_000;
  const k = await kdf(pass, salt, iter);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: bs(iv) }, k, bs(seed)));
  return { v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct), iter };
}
export async function decrypt(e: Enc, pass: string): Promise<Uint8Array> {
  const k = await kdf(pass, unb64(e.salt), e.iter);
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bs(unb64(e.iv)) }, k, bs(unb64(e.ct)))); }
  catch { throw new Error("Wrong passphrase."); }
}

export const newSeed = () => crypto.getRandomValues(new Uint8Array(32));
export const phraseFromSeed = (seed: Uint8Array) => entropyToMnemonic(seed, wordlist);

export function seedFromPhrase(raw: string): Uint8Array {
  const clean = raw.trim().toLowerCase().split(/\s+/).join(" ");
  if (!validateMnemonic(clean, wordlist)) throw new Error("That is not a valid 24-word phrase. Check the spelling and the order of the words.");
  const e = mnemonicToEntropy(clean, wordlist);
  if (e.length !== 32) throw new Error("The recovery phrase must have exactly 24 words.");
  return e;
}

export function deriveFromSeed(seed: Uint8Array) {
  const k = ml_dsa44.keygen(seed);
  return { pk: k.publicKey, sk: k.secretKey, blobHex: "0x" + toHex(buildBlob(k.publicKey)) };
}

async function addEntry(seed: Uint8Array, pass: string, blob: string) {
  const d = deriveFromSeed(seed);
  const entry: VaultEntry = { id: "pqk_" + Date.now().toString(36), pk: toHex(d.pk), blob, enc: await encrypt(seed, pass), created: Date.now() };
  const rest = blob ? load().filter((e) => e.blob.toLowerCase() !== blob.toLowerCase()) : load();
  save([entry, ...rest]);
  opened.set(entry.id, d.sk);
  return { entry, blobHex: d.blobHex };
}
export const createKey = (seed: Uint8Array, pass: string) => addEntry(seed, pass, "");
export const restoreKey = (seed: Uint8Array, pass: string, blob: string) => addEntry(seed, pass, blob);

export function attachBlob(id: string, blob: string): void {
  const list = load();
  const e = list.find((x) => x.id === id);
  if (!e) throw new Error("The new key was not found on this device. Restore it with your recovery phrase.");
  e.blob = blob;
  save(list);
}
export const findByBlob = (blob: string) => load().find((e) => e.blob && e.blob.toLowerCase() === blob.toLowerCase());
export const isOpen = (e: VaultEntry) => opened.has(e.id);

export async function unlockEntry(e: VaultEntry, pass: string): Promise<void> {
  const seed = await decrypt(e.enc, pass);
  const d = deriveFromSeed(seed);
  seed.fill(0);
  if (toHex(d.pk) !== e.pk) throw new Error("The stored key does not match its public key. Restore it with your recovery phrase.");
  opened.set(e.id, d.sk);
  changed();
}
export function signWith(e: VaultEntry, msg: Uint8Array): Uint8Array {
  const sk = opened.get(e.id);
  if (!sk) throw new Error("The post-quantum key is locked.");
  return ml_dsa44.sign(msg, sk);
}
export function lockAll(): void { opened.forEach((sk) => sk.fill(0)); opened.clear(); changed(); }
export function pqStatus(blob: string): "none" | "locked" | "open" {
  const e = findByBlob(blob);
  return !e ? "none" : opened.has(e.id) ? "open" : "locked";
}