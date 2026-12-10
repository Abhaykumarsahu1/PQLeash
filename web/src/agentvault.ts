import { Wallet, getBytes, hexlify } from "ethers";
import type { Provider } from "ethers";
import { CHAIN } from "./config";
import { decrypt, encrypt } from "./pqvault";
import type { Enc } from "./pqvault";

interface AgentKey { address: string; enc: Enc; created: number }
const STORE = `pqleash.agentkeys.${CHAIN.idHex}`;
const opened = new Map<string, Uint8Array>();
const lc = (a: string) => a.toLowerCase();
const changed = () => window.dispatchEvent(new Event("pqleash:agentkey"));

function load(): AgentKey[] {
  try { return JSON.parse(localStorage.getItem(STORE) ?? "[]") as AgentKey[]; } catch { return []; }
}
function store(list: AgentKey[]): void {
  try { localStorage.setItem(STORE, JSON.stringify(list)); }
  catch { throw new Error("This browser is blocking storage, so the agent key cannot be kept here."); }
  changed();
}

export async function saveAgentKey(address: string, privateKey: string, pass: string): Promise<void> {
  const bytes = getBytes(privateKey);
  const enc = await encrypt(bytes, pass);
  store([{ address, enc, created: Date.now() }, ...load().filter((k) => lc(k.address) !== lc(address))]);
  opened.set(lc(address), bytes);
  changed();
}
export const hasAgentKey = (a: string) => load().some((k) => lc(k.address) === lc(a));
export const agentKeyOpen = (a: string) => opened.has(lc(a));

export async function unlockAgentKey(address: string, pass: string): Promise<void> {
  const k = load().find((x) => lc(x.address) === lc(address));
  if (!k) throw new Error("This agent's key is not stored in this browser.");
  const bytes = await decrypt(k.enc, pass);
  if (lc(new Wallet(hexlify(bytes)).address) !== lc(address)) throw new Error("The stored key does not match this agent.");
  opened.set(lc(address), bytes);
  changed();
}
export function agentSigner(address: string, provider: Provider): Wallet {
  const b = opened.get(lc(address));
  if (!b) throw new Error("The agent key is locked.");
  return new Wallet(hexlify(b), provider);
}
export function lockAgentKeys(): void {
  opened.forEach((b) => b.fill(0));
  opened.clear();
  changed();
}