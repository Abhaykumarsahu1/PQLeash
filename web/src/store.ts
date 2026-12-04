import { CHAIN, ENV_REGISTRY, ENV_TOKEN } from "./config";

export interface Saved {
  wallet: string;
  owner: string;
  blob: string;
  keyId: string;
  deployBlock: number;
  agents: string[];
  payees?: string[];
  keyAt: number;
}
export interface Infra { token: string; registry: string }

const WK = `pqleash.wallets.${CHAIN.idHex}`;
const IK = `pqleash.infra.${CHAIN.idHex}`;
const LK = `pqleash.last.${CHAIN.idHex}`;
const GK = `pqleash.gas.${CHAIN.idHex}`;
const LB = `pqleash.lab.${CHAIN.idHex}`;

function read<T>(k: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(k) ?? "") as T; } catch { return fallback; }
}
function write(k: string, v: unknown) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable: data stays on-chain */ }
}

export const loadWallets = (): Saved[] => read<Saved[]>(WK, []);

export function saveWallet(w: Saved) {
  const rest = loadWallets().filter((x) => x.wallet.toLowerCase() !== w.wallet.toLowerCase());
  write(WK, [w, ...rest]);
}

export function patchWallet(addr: string, patch: Partial<Saved>) {
  const all = loadWallets().map((x) => (x.wallet.toLowerCase() === addr.toLowerCase() ? { ...x, ...patch } : x));
  write(WK, all);
}

export function loadInfra(): Infra {
  const s = read<Partial<Infra>>(IK, {});
  return { token: ENV_TOKEN || s.token || "", registry: ENV_REGISTRY || s.registry || "" };
}
export const saveInfra = (i: Infra) => write(IK, i);

export const lastWallet = () => read<string>(LK, "");
export const setLast = (a: string) => write(LK, a);

export const loadGas = (): Record<string, number> => read<Record<string, number>>(GK, {});
export function logGas(method: string, gas: bigint) { write(GK, { ...loadGas(), [method]: Number(gas) }); }

export function loadLab<T>(wallet: string): Record<string, T> {
  const all = read<Record<string, Record<string, T>>>(LB, {});
  return all[wallet.toLowerCase()] ?? {};
}
export function saveLab<T>(wallet: string, v: Record<string, T>) {
  const all = read<Record<string, Record<string, T>>>(LB, {});
  all[wallet.toLowerCase()] = v;
  write(LB, all);
}