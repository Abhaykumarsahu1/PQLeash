import { Interface, getAddress } from "ethers";
import type { Provider } from "ethers";
import { ARTIFACTS, ro } from "./chain";
import { logProvider, scan } from "./ledger";
import { loadWallets, patchWallet } from "./store";

const wIface = new Interface(ARTIFACTS.wallet.abi);
const lc = (a: string) => a.toLowerCase();

async function findDeployBlock(p: Provider, addr: string, latest: number): Promise<number | null> {
  try {
    if ((await p.getCode(addr, latest)) === "0x") return null;
    let lo = 0, hi = latest;
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      if ((await p.getCode(addr, mid)) === "0x") lo = mid + 1; else hi = mid;
    }
    return lo;
  } catch { return null; }
}
export interface Rebuilt { agents: number; payees: number; complete: boolean }

export async function rebuildLists(wallet: string): Promise<Rebuilt> {
  const p = await logProvider();
  const latest = await p.getBlockNumber();
  const saved = loadWallets().find((x) => lc(x.wallet) === lc(wallet));
  let from = saved?.deployBlock ?? 0;
  if (!from) {
    let found = await findDeployBlock(p, wallet, latest);
    if (found === null && p !== ro) found = await findDeployBlock(ro, wallet, latest);
    from = found ?? Math.max(0, latest - 200_000);
    if (found !== null) patchWallet(wallet, { deployBlock: found });
  }

  const { logs, reached } = await scan(p, { address: wallet }, from, latest);
  const agents: string[] = [];
  const payees: string[] = [];
  const bump = (list: string[], a: string) => {
    const i = list.findIndex((x) => lc(x) === lc(a));
    if (i >= 0) list.splice(i, 1);
    list.unshift(a);
  };
  for (const l of logs) {
    let ev = null as ReturnType<typeof wIface.parseLog>;
    try { ev = wIface.parseLog({ topics: [...l.topics], data: l.data }); } catch { continue; }
    if (!ev) continue;
    if (ev.name === "AgentSet") bump(agents, getAddress(String(ev.args.agent)));
    else if (ev.name === "PayeeAllowed") bump(payees, getAddress(String(ev.args.payee)));
  }

  const cur = loadWallets().find((x) => lc(x.wallet) === lc(wallet));
  const merge = (fresh: string[], old: string[] = []) => [...fresh, ...old.filter((o) => !fresh.some((f) => lc(f) === lc(o)))];
  patchWallet(wallet, { agents: merge(agents, cur?.agents), payees: merge(payees, cur?.payees) });
  return { agents: agents.length, payees: payees.length, complete: reached <= from };
}