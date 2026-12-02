import { CHAIN, ENV_REGISTRY, ENV_TOKEN } from "./config";

export interface Saved {
  wallet: string;
  owner: string;
  blob: string;
  keyId: string;
  deployBlock: number;
  agents: string[];
  keyAt: number;
}
export interface Infra { token: string; registry: string }

const WK = `pqleash.wallets.${CHAIN.idHex}`;
const IK = `pqleash.infra.${CHAIN.idHex}`;
const LK = `pqleash.last.${CHAIN.idHex}`;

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