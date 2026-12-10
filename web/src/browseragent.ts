import { Contract } from "ethers";
import { ARTIFACTS, errText, readWallet, ro } from "./chain";
import { CHAIN, LEGACY_TX } from "./config";
import { agentSigner } from "./agentvault";
import { decodeReason } from "./reasons";
import { loadWallets } from "./store";
import { amt } from "./ui/controls";
import { loadBoard } from "./ui/invoices";
import type { Row } from "./ui/invoices";
import type { WalletInfo } from "./chain";

export interface AgentLog { t: number; kind: "info" | "ok" | "warn" | "err"; msg: string; tx?: string }
export interface AgentState { running: boolean; wallet: string; agent: string; log: AgentLog[]; gas: bigint | null }

const S: AgentState = { running: false, wallet: "", agent: "", log: [], gas: null };
let timer: number | undefined;
let busy = false;
const explained = new Set<number>();
const sent = new Map<number, number>();
const emit = () => window.dispatchEvent(new Event("pqleash:agent"));
export const agentState = () => S;

function log(kind: AgentLog["kind"], msg: string, tx?: string) {
  S.log = [{ t: Date.now(), kind, msg, tx }, ...S.log].slice(0, 40);
  emit();
}

async function overrides() {
  if (!LEGACY_TX) return {};
  const fee = await ro.getFeeData();
  return { type: 0, gasPrice: fee.gasPrice ?? undefined };
}

async function pay(r: Row, info: WalletInfo): Promise<void> {
  const label = `Invoice #${r.id} (${amt(r.amount, info.decimals)} ${info.symbol})`;
  const c = new Contract(S.wallet, ARTIFACTS.wallet.abi, agentSigner(S.agent, ro));
  sent.set(r.id, Date.now());
  try { await c.payInvoice.staticCall(r.id); }
  catch (e) { log("warn", `${label}: not paying. ${decodeReason(e)}`); return; }
  if ((await ro.getBalance(S.agent)) === 0n) {
    sent.delete(r.id);
    log("err", `${label}: the agent has no ${CHAIN.currency} for gas. Send some to ${S.agent}.`);
    return;
  }
  try {
    const tx = await c.payInvoice(r.id, await overrides());
    log("info", `${label}: sent, waiting for a block…`, tx.hash);
    const rc = await tx.wait(1, 180_000);
    if (rc?.status === 1) log("ok", `${label}: paid.`, tx.hash);
    else log("err", `${label}: the transaction failed on-chain.`, tx.hash);
  } catch (e: any) {
    if (e?.code === "TIMEOUT") log("warn", `${label}: still waiting for a block. It will show as paid once it lands.`);
    else log("err", `${label}: ${decodeReason(e)}`);
  }
}

async function tick(): Promise<void> {
  if (busy || !S.running) return;
  busy = true;
  try {
    const cur = loadWallets().find((x) => x.wallet.toLowerCase() === S.wallet.toLowerCase())?.agents[0];
    if (cur && cur.toLowerCase() !== S.agent.toLowerCase()) { stopAgent("The wallet's current agent changed."); busy = false; return; }
    const info = await readWallet(S.wallet);
    S.gas = await ro.getBalance(S.agent);
    emit();
    const { rows } = await loadBoard(S.wallet, info, S.agent);
    for (const r of rows) {
      if (r.lane === "you" && !explained.has(r.id)) {
        explained.add(r.id);
        log("warn", `Invoice #${r.id} (${amt(r.amount, info.decimals)} ${info.symbol}): needs the owner. ${r.why.join("; ")}`);
      }
    }
    const todo = rows.filter((r) => r.lane === "agent" && Date.now() - (sent.get(r.id) ?? 0) > 300_000).sort((a, b) => a.id - b.id);
    for (const r of todo) {
      if (!S.running) break;
      await pay(r, info);
    }
  } catch (e) { log("err", errText(e)); }
  busy = false;
}

export function startAgent(wallet: string, agent: string): void {
  if (S.running) return;
  S.wallet = wallet;
  S.agent = agent;
  S.running = true;
  explained.clear();
  sent.clear();
  log("info", "Agent started. It checks for invoices every 10 seconds while this tab is open.");
  void tick();
  timer = window.setInterval(() => { void tick(); }, 10_000);
}

export function stopAgent(why = "Agent stopped."): void {
  if (timer !== undefined) window.clearInterval(timer);
  timer = undefined;
  if (S.running) { S.running = false; log("info", why); } else emit();
}