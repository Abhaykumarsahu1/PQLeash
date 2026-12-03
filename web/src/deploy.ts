import { Contract, ContractFactory, formatEther } from "ethers";
import type { Signer } from "ethers";
import { BLOB_GAS_LIMIT, CHAIN, VERIFIER } from "./config";
import { ARTIFACTS, connect } from "./chain";
import { bind, blobInitCode, helperUp, newKey } from "./pq";
import { loadInfra, saveInfra, saveWallet } from "./store";
import type { Infra } from "./store";

export type StepId = "connect" | "infra" | "key" | "blob" | "wallet";
export interface Hooks {
  step(id: StepId, s: "active" | "done" | "error"): void;
  say(m: string): void;
}
type Art = { abi: any; bytecode: { object: string } };

async function deploy(art: Art, signer: Signer, args: unknown[], gasLimit?: bigint) {
  const f = new ContractFactory(art.abi, art.bytecode.object, signer);
  const c = await f.deploy(...args, ...(gasLimit ? [{ gasLimit }] : []));
  const rc = await c.deploymentTransaction()!.wait();
  return { address: await c.getAddress(), block: rc!.blockNumber, gasUsed: rc!.gasUsed.toString() };
}

async function preflight() {
  const { provider, signer, account } = await connect();
  const bal = await provider.getBalance(account);
  const fee = await provider.getFeeData();
  const price = fee.maxFeePerGas ?? fee.gasPrice ?? 0n;
  const worst = (price * BLOB_GAS_LIMIT * 3n) / 2n;
  return { signer, account, bal, worst, enough: bal >= worst };
}

async function deployBlob(signer: Signer, blobHex: string, say: (m: string) => void): Promise<string> {
  say("Registering the key. Confirm in your wallet (about 32M gas)...");
  const tx = await signer.sendTransaction({ data: blobInitCode(blobHex), gasLimit: BLOB_GAS_LIMIT });
  const rc = await tx.wait();
  const addr = rc?.contractAddress;
  if (!addr) throw new Error("No contract address in the receipt.");
  say("Checking the stored code byte for byte...");
  const code = await signer.provider!.getCode(addr);
  if (code.toLowerCase() !== blobHex.toLowerCase()) throw new Error("On-chain code differs from the blob. Do not use it.");
  return addr;
}

async function ensureInfra(signer: Signer, say: (m: string) => void): Promise<Infra> {
  const infra = loadInfra();
  if (!infra.token) {
    say("Deploying a test stablecoin...");
    infra.token = (await deploy(ARTIFACTS.token, signer, [])).address;
  }
  if (!infra.registry) {
    say("Deploying the invoice registry...");
    infra.registry = (await deploy(ARTIFACTS.registry, signer, [])).address;
  }
  saveInfra(infra);
  return infra;
}

type Ctx = {
  signer?: Signer; account?: string; infra?: Infra;
  key?: { key_id: string; blob_hex: string }; blob?: string;
};
let ctx: Ctx = {};
const done = new Set<StepId>();
const reset = () => { ctx = {}; done.clear(); };

export async function forgeWallet(h: Hooks): Promise<string> {
  const run = async (id: StepId, fn: () => Promise<void>) => {
    if (done.has(id)) return;
    h.step(id, "active");
    try { await fn(); } catch (e) { h.step(id, "error"); throw e; }
    done.add(id);
    h.step(id, "done");
  };

  await run("connect", async () => {
    h.say("Confirm the connection in your wallet...");
    const pf = await preflight();
    if (!pf.enough) {
      throw new Error(`Not enough ${CHAIN.currency} on ${pf.account}. Key registration can cost up to ${formatEther(pf.worst)}; you have ${formatEther(pf.bal)}.`);
    }
    if (!(await helperUp())) {
      throw new Error("The ML-DSA helper is offline. Start it: cd ~/aetherpq-wallet/agent && python3 pq_service.py");
    }
    ctx.signer = pf.signer;
    ctx.account = pf.account;
  });

  await run("infra", async () => { ctx.infra = await ensureInfra(ctx.signer!, h.say); });

  await run("key", async () => {
    h.say("Generating a post-quantum key in the helper...");
    ctx.key = await newKey();
  });

  await run("blob", async () => {
    if (!ctx.blob) ctx.blob = await deployBlob(ctx.signer!, ctx.key!.blob_hex, h.say);
    h.say("Linking the secret key to its blob inside the helper...");
    await bind(ctx.key!.key_id, ctx.blob);
  });

  let addr = "";
  await run("wallet", async () => {
    h.say(`Deploying the wallet. Your ${short0(ctx.account!)} becomes the ECDSA owner. Confirm in your wallet...`);
    const d = await deploy(
      ARTIFACTS.wallet, ctx.signer!,
      [ctx.account, VERIFIER, ctx.blob, ctx.infra!.token, ctx.infra!.registry], 20_000_000n,
    );
    h.say("Reading the wallet back from the chain...");
    const c = new Contract(d.address, ARTIFACTS.wallet.abi, ctx.signer!.provider!);
    const [o, b, n, t, r] = await Promise.all([c.ecdsaSigner(), c.pkBlob(), c.nonce(), c.token(), c.registry()]);
    const same = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
    if (!same(o, ctx.account!) || !same(b, ctx.blob!) || n !== 0n || !same(t, ctx.infra!.token) || !same(r, ctx.infra!.registry)) {
      throw new Error("Wallet state does not match what was deployed. Do not use it.");
    }
    saveWallet({ wallet: d.address, owner: ctx.account!, blob: ctx.blob!, keyId: ctx.key!.key_id, deployBlock: d.block, agents: [], keyAt: Date.now() });
    addr = d.address;
  });

  reset();
  return addr;
}

const short0 = (a: string) => a.slice(0, 6) + "…" + a.slice(-4);