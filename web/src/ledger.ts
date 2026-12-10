import { BrowserProvider, Interface, ZeroAddress, formatUnits, id as topicId, zeroPadValue } from "ethers";
import type { Log, Provider } from "ethers";
import { ARTIFACTS, peekProvider, ro, short } from "./chain";
import type { WalletInfo } from "./chain";
import { CHAIN } from "./config";

export type Cat = "owner" | "agent" | "invoice";
export type Tone = "agent" | "pq" | "cut" | "ok" | "plain";

export interface Entry {
  block: number; idx: number; ts: number;
  cat: Cat; tone: Tone; title: string; detail: string; tx: string;
}
export interface LedgerData { entries: Entry[]; from: number; reached: number; latest: number; source: string }

export async function logProvider(): Promise<Provider> {
  try {
        const eth = peekProvider();
    if (eth) {
      const p = new BrowserProvider(eth);
      const net = await p.getNetwork();
      if (`0x${net.chainId.toString(16)}`.toLowerCase() === CHAIN.idHex.toLowerCase()) return p;
    }
  } catch { /* fall back to the RPC */ }
  return ro;
}

export async function scan(
  p: Provider,
  filter: { address: string; topics?: (string | null)[] },
  from: number,
  to: number,
): Promise<{ logs: Log[]; reached: number }> {
  const out: Log[] = [];
  let hi = to;
  let win = Math.min(to - from + 1, 200_000);
  let ok = 0, fails = 0;
  while (hi >= from && ok < 300) {
    const lo = Math.max(from, hi - win + 1);
    try {
      out.push(...(await p.getLogs({ ...filter, fromBlock: lo, toBlock: hi })));
      ok++;
      hi = lo - 1;
    } catch {
      fails++;
      if (win <= 5 || fails > 25) break;
      win = Math.max(5, Math.floor(win / 2));
    }
  }
  out.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index);
  return { logs: out, reached: hi + 1 };
}

const wIface = new Interface(ARTIFACTS.wallet.abi);
const rIface = new Interface(ARTIFACTS.registry.abi);
const tIface = new Interface(ARTIFACTS.token.abi);

const parse = (iface: Interface, l: Log) => {
  try { return iface.parseLog({ topics: [...l.topics], data: l.data }); } catch { return null; }
};
const num = (v: bigint, d: number) => Number(formatUnits(v, d)).toLocaleString(undefined, { maximumFractionDigits: 2 });

export async function loadLedger(wallet: string, info: WalletInfo, deployBlock: number): Promise<LedgerData> {
  const p = await logProvider();
  const source = p === ro ? "your RPC" : "MetaMask";
  const latest = await p.getBlockNumber();
  const from = deployBlock > 0 ? deployBlock : Math.max(0, latest - 50_000);
  const d = info.decimals, sym = info.symbol;
  const transfer = topicId("Transfer(address,address,uint256)");

  const [w, r, t] = await Promise.all([
    scan(p, { address: wallet }, from, latest),
    scan(p, { address: info.registry }, from, latest),
    scan(p, { address: info.token, topics: [transfer, null, zeroPadValue(wallet, 32)] }, from, latest),
  ]);
  const reached = Math.max(w.reached, r.reached, t.reached);

  const out: Entry[] = [];
  const add = (l: Log, e: Omit<Entry, "block" | "idx" | "ts" | "tx">) =>
    out.push({ block: l.blockNumber, idx: l.index, ts: 0, tx: l.transactionHash, ...e });

  for (const l of w.logs) {
    const ev = parse(wIface, l);
    if (!ev) continue;
    const a = ev.args;
    switch (ev.name) {
      case "AgentSet":
        add(l, { cat: "owner", tone: "pq", title: "Agent authorised",
          detail: `${short(a.agent)} · up to ${num(a.perPaymentCap, d)} per payment, ${num(a.dailyCap, d)} per day · until ${new Date(Number(a.expiry) * 1000).toLocaleDateString()} · two signatures` });
        break;
      case "AgentRevoked":
        add(l, { cat: "owner", tone: "cut", title: "Leash cut", detail: `${short(a.agent)} can no longer pay · owner key only` });
        break;
      case "PayeeAllowed":
        add(l, { cat: "owner", tone: "pq", title: "Merchant allowed", detail: `${short(a.payee)} · two signatures` });
        break;
      case "PayeeDisallowed":
        add(l, { cat: "owner", tone: "cut", title: "Merchant removed", detail: `${short(a.payee)} · owner key only` });
        break;
      case "AgentPaid":
        add(l, { cat: "agent", tone: "agent", title: `Agent paid invoice #${a.id}`, detail: `${num(a.amount, d)} ${sym} to ${short(a.payee)} · agent key only` });
        break;
      case "OwnerApprovedPayment":
        add(l, { cat: "owner", tone: "pq", title: `You approved invoice #${a.id}`, detail: `${num(a.amount, d)} ${sym} to ${short(a.payee)} · two signatures` });
        break;
      case "KeyRotated":
        add(l, { cat: "owner", tone: "pq", title: "Post-quantum key rotated", detail: `${short(a.newBlob)} is now the active key · two signatures` });
        break;
            case "TransactionExecuted": {
        const data = String(a.data);
        if (String(a.to).toLowerCase() === info.token.toLowerCase() && data.startsWith("0xa9059cbb")) {
          const t = tIface.decodeFunctionData("transfer", data);
          add(l, { cat: "owner", tone: "pq", title: "Vault withdrawal",
            detail: `${num(t[1], d)} ${sym} sent to ${short(t[0])} · two signatures` });
        } else if (data === "0x") {
          add(l, { cat: "owner", tone: "pq", title: "Native coin sent out",
            detail: `${num(a.value, 18)} ${CHAIN.currency} to ${short(a.to)} · two signatures` });
        } else {
          add(l, { cat: "owner", tone: "pq", title: "Owner transaction executed", detail: `to ${short(a.to)} · two signatures` });
        }
        break;
      }
    }
  }

  const mine = new Set<string>();
  for (const l of r.logs) {
    const ev = parse(rIface, l);
    if (!ev) continue;
    const a = ev.args;
    if (ev.name === "InvoiceCreated" && String(a.token).toLowerCase() === info.token.toLowerCase()) {
      mine.add(String(a.id));
      add(l, { cat: "invoice", tone: "plain", title: `Invoice #${a.id} issued`, detail: `${num(a.amount, d)} ${sym} owed to ${short(a.payee)} by merchant ${short(a.merchant)}` });
    } else if (ev.name === "InvoiceCancelled" && mine.has(String(a.id))) {
      add(l, { cat: "invoice", tone: "cut", title: `Invoice #${a.id} cancelled`, detail: "Cancelled by the merchant" });
    }
  }

  for (const l of t.logs) {
    const ev = parse(tIface, l);
    if (!ev || ev.name !== "Transfer") continue;
    const a = ev.args;
    add(l, { cat: "owner", tone: "ok", title: "Vault funded",
      detail: `+${num(a.value, d)} ${sym} ${String(a.from) === ZeroAddress ? "minted (test token)" : "from " + short(a.from)}` });
  }

    out.sort((x, y) => x.block - y.block || x.idx - y.idx);
  const recent = out.slice(-150);
  const blocks = [...new Set(recent.map((e) => e.block))];
  const times = new Map<number, number>();
  for (let i = 0; i < blocks.length; i += 8) {
    await Promise.all(blocks.slice(i, i + 8).map(async (b) => {
      try { const blk = await p.getBlock(b); if (blk) times.set(b, blk.timestamp); } catch { /* leave the time blank */ }
    }));
  }
  for (const e of recent) e.ts = times.get(e.block) ?? 0;
  return { entries: recent, from, reached, latest, source };
}