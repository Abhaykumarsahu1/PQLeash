import { BrowserProvider, Contract, JsonRpcProvider } from "ethers";
import walletArt from "./contracts/AgentWallet.json";
import registryArt from "./contracts/InvoiceRegistry.json";
import tokenArt from "./contracts/MockERC20.json";
import { CHAIN, LEGACY_TX } from "./config";

export const ARTIFACTS = { wallet: walletArt, registry: registryArt, token: tokenArt };
export const ro = new JsonRpcProvider(CHAIN.rpc);

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);
export const short = (a: string) => (a ? a.slice(0, 6) + "…" + a.slice(-4) : "");
export const errText = (e: any): string =>
  e?.code === 4001 || e?.code === "ACTION_REJECTED"
    ? "You rejected the request in your wallet."
    : e?.shortMessage ?? e?.message ?? String(e);

/* ---------- wallet discovery and selection ---------- */

export interface WalletOption { rdns: string; name: string; icon: string; provider: any }

const wallets: WalletOption[] = [];
let listening = false;
let chosen: any = null;
let picker: (() => Promise<any>) | null = null;

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("eip6963:announceProvider", (e: any) => {
    const d = e.detail;
    if (d?.info?.rdns && !wallets.some((w) => w.rdns === d.info.rdns)) {
      wallets.push({ rdns: d.info.rdns, name: String(d.info.name ?? d.info.rdns), icon: String(d.info.icon ?? ""), provider: d.provider });
    }
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}
if (typeof window !== "undefined") listen();

export async function listWallets(): Promise<WalletOption[]> {
  listen();
  await new Promise((r) => setTimeout(r, 250));
  const out = [...wallets];
  const eth = (window as any).ethereum;
  if (!out.length && eth) out.push({ rdns: "legacy", name: "Browser wallet", icon: "", provider: eth });
  return out;
}

export const setChosen = (p: any) => { chosen = p; };
export const peekProvider = (): any => chosen;
export const setWalletPicker = (fn: () => Promise<any>) => { picker = fn; };

async function pickProvider(): Promise<any> {
  if (chosen) return chosen;
  if (picker) { chosen = await picker(); return chosen; }
  chosen = (window as any).ethereum ?? null;
  return chosen;
}

/* ---------- connect ---------- */

export async function connect() {
  const eth = await pickProvider();
  if (!eth) throw new Error("No wallet selected. Press Connect wallet (top right) and choose one.");
  await new BrowserProvider(eth).send("eth_requestAccounts", []);
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: CHAIN.idHex }] });
  } catch (e: any) {
    if (e?.code !== 4902) throw e;
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [{
        chainId: CHAIN.idHex,
        chainName: CHAIN.name,
        rpcUrls: [CHAIN.rpc],
        nativeCurrency: { name: CHAIN.currency, symbol: CHAIN.currency, decimals: 18 },
        blockExplorerUrls: [CHAIN.explorer],
      }],
    });
  }
  const provider = new BrowserProvider(eth);
  const signer = await provider.getSigner();
    if (LEGACY_TX) {
    const send = signer.sendTransaction.bind(signer);
    signer.sendTransaction = async (tx) => {
      const fee = await provider.getFeeData();
      return send({ ...tx, type: 0, gasPrice: fee.gasPrice ?? 1_000_000_000n, maxFeePerGas: undefined, maxPriorityFeePerGas: undefined });
    };
  }
  const account = await signer.getAddress();
  window.dispatchEvent(new CustomEvent("pqleash:account", { detail: account }));
  return { provider, signer, account };
}

export async function passiveAccount(): Promise<string> {
  const eth = peekProvider();
  if (!eth) return "";
  try {
    const a: string[] = await eth.request({ method: "eth_accounts" });
    return a[0] ?? "";
  } catch { return ""; }
}

/* ---------- reading the wallet ---------- */

export interface WalletInfo {
  owner: string; nonce: bigint; pkBlob: string; token: string; registry: string;
  symbol: string; decimals: number; balance: bigint;
}

export async function readWallet(addr: string): Promise<WalletInfo> {
  const c = new Contract(addr, walletArt.abi, ro);
  const [owner, nonce, pkBlob, token, registry] =
    await Promise.all([c.ecdsaSigner(), c.nonce(), c.pkBlob(), c.token(), c.registry()]);
  const t = new Contract(token, tokenArt.abi, ro);
  const [symbol, decimals, balance] = await Promise.all([t.symbol(), t.decimals(), t.balanceOf(addr)]);
  return { owner, nonce, pkBlob, token, registry, symbol, decimals: Number(decimals), balance };
}

export interface Session {
  active: boolean; expiry: number; perPaymentCap: bigint; dailyCap: bigint; lastDay: number; spentToday: bigint;
}

export async function readSession(wallet: string, agent: string): Promise<Session> {
  const c = new Contract(wallet, walletArt.abi, ro);
  const s = await c.sessions(agent);
  return {
    active: s.active, expiry: Number(s.expiry), perPaymentCap: s.perPaymentCap,
    dailyCap: s.dailyCap, lastDay: Number(s.lastDay), spentToday: s.spentToday,
  };
}