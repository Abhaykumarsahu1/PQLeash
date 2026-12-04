import { AbiCoder, Contract, Wallet, concat, getBytes, keccak256, randomBytes } from "ethers";
import { ARTIFACTS, errText, ro } from "./chain";
import type { WalletInfo } from "./chain";
import { asOwner, signBoth } from "./actions";
import type { DuoFn } from "./actions";
import { decodeReason } from "./reasons";
import { loadBoard } from "./ui/invoices";

const coder = AbiCoder.defaultAbiCoder();

export interface Result { kind: "blocked" | "open" | "skip" | "error"; reason: string; note?: string; at: number }
type R = Omit<Result, "at">;
export interface Env { wallet: string; info: WalletInfo; agent: string; duo: DuoFn }
export interface Attack {
  id: string; title: string; story: string; stopper: string;
  cost: "free" | "wallet" | "both";
  run(env: Env): Promise<R>;
}

async function simulate(fn: () => Promise<unknown>, note?: string): Promise<R> {
  try {
    await fn();
    return { kind: "open", reason: "The contract would have accepted this.", note };
  } catch (e: any) {
    if (e?.code === "CALL_EXCEPTION") return { kind: "blocked", reason: decodeReason(e), note };
    return { kind: "error", reason: errText(e), note };
  }
}
const skip = (reason: string): R => ({ kind: "skip", reason });
const stranger = () => Wallet.createRandom().address;
const big = (d: number) => 1_000_000n * 10n ** BigInt(d);
const chainNow = async () => (await ro.getBlock("latest"))?.timestamp ?? Math.floor(Date.now() / 1000);
const finish = (duo: DuoFn, o: R) =>
  duo("send", o.kind === "open" ? "done" : "error", o.kind === "blocked" ? "chain refused it" : o.kind === "open" ? "ACCEPTED" : "could not run");

const wallet = (env: Env) => new Contract(env.wallet, ARTIFACTS.wallet.abi, ro);

async function strangerAgent(env: Env): Promise<R> {
  return simulate(() => wallet(env).payInvoice.staticCall(1, { from: stranger() }));
}

async function strangerCut(env: Env): Promise<R> {
  return simulate(() => wallet(env).revokeAgent.staticCall(env.agent || stranger(), { from: stranger() }));
}

async function forgedGrant(env: Env): Promise<R> {
  const expiry = (await chainNow()) + 86400;
  const amt = big(env.info.decimals);
  return simulate(() => wallet(env).setAgent.staticCall(stranger(), [expiry, amt, amt], "0x1234", "0x"));
}

// ML-DSA-44 signature = 32-byte challenge + 2,304 bytes of z + 84 bytes of hints = 2,420 bytes.
// randomBytes() caps at 1,024 bytes, so build it in pieces. An empty hint section keeps it
// well-formed, but a random challenge and z can never verify.
const forgedSignature = () =>
  concat([randomBytes(1024), randomBytes(1024), randomBytes(288), new Uint8Array(84)]);

async function forgedPostQuantum(env: Env): Promise<R> {
  let o;
  try { o = await asOwner(env.wallet); } catch (e) { return skip(errText(e)); }
  const { provider, signer, c } = o;
  const [nonce, typehash, net] = await Promise.all([c.nonce(), c.SET_AGENT_TYPEHASH(), provider.getNetwork()]);
  const attacker = stranger();
  const expiry = (await chainNow()) + 86400;
  const amt = big(env.info.decimals);
  const digest = keccak256(coder.encode(
    ["uint256", "address", "uint256", "bytes32", "address", "uint64", "uint128", "uint128"],
    [net.chainId, env.wallet, nonce, typehash, attacker, expiry, amt, amt]));

  env.duo("ecdsa", "active", "sign in wallet (nothing is sent)");
  let sigE: string;
  try { sigE = await signer.signMessage(getBytes(digest)); }
  catch (e) { env.duo("ecdsa", "error"); return skip(errText(e)); }
  env.duo("ecdsa", "done", "valid owner signature");
  env.duo("mldsa", "error", "forged");
  env.duo("send", "active", "simulating (free)");
  const r = await simulate(
        () => c.setAgent.staticCall(attacker, [expiry, amt, amt], sigE, forgedSignature()),
    "The attacker holds a perfect wallet signature. Only the post-quantum lock stops them.");
  finish(env.duo, r);
  return r;
}

async function replayApproval(env: Env): Promise<R> {
  let o;
  try { o = await asOwner(env.wallet); } catch (e) { return skip(errText(e)); }
  const { provider, signer, c } = o;
  const [regAddr, token, nonce, blob, typehash, net] = await Promise.all([
    c.registry(), c.token(), c.nonce(), c.pkBlob(), c.PAY_TYPEHASH(), provider.getNetwork()]);
  if (nonce < 1n) return skip("Do one two-signature action first, so there is an older approval to replay.");

  const reg = new Contract(regAddr, ARTIFACTS.registry.abi, provider);
  const next = Number(await reg.nextId());
  let pick: { id: number; inv: any } | null = null;
  for (let id = next - 1; id >= Math.max(1, next - 20); id--) {
    const inv = await reg.getInvoice(id);
    if ((inv.token as string).toLowerCase() === (token as string).toLowerCase()) { pick = { id, inv }; break; }
  }
  if (!pick) return skip("No invoice exists yet. Issue one on the Desk first.");

  const digest = keccak256(coder.encode(
    ["uint256", "address", "uint256", "bytes32", "uint256", "address", "address", "uint256"],
    [net.chainId, env.wallet, nonce - 1n, typehash, pick.id, pick.inv.payee, pick.inv.token, pick.inv.amount]));
  const { sigE, sigM } = await signBoth(signer, blob, digest, env.duo);
  env.duo("send", "active", "simulating (free)");
  const r = await simulate(
    () => c.approveAndPay.staticCall(pick.id, sigE, sigM),
    `Both signatures are genuine, but they were made for action ${nonce - 1n}. The wallet is now at ${nonce}.`);
  finish(env.duo, r);
  return r;
}

async function agentOverreach(env: Env): Promise<R> {
  if (!env.agent) return skip("Authorise an agent first.");
  const { rows } = await loadBoard(env.wallet, env.info, env.agent);
  const target = rows.filter((r) => r.lane === "you").sort((a, b) => b.id - a.id)[0];
  if (!target) return skip("No invoice is waiting for you. Issue a Big bill or a Stranger's bill on the Desk first.");
  return simulate(
    () => wallet(env).payInvoice.staticCall(target.id, { from: env.agent }),
    `Invoice #${target.id}: ${target.why.join("; ")}`);
}

async function doublePay(env: Env): Promise<R> {
  if (!env.agent) return skip("Authorise an agent first.");
  const { rows } = await loadBoard(env.wallet, env.info, env.agent);
  const target = rows.filter((r) => r.lane === "paid").sort((a, b) => b.id - a.id)[0];
  if (!target) return skip("No invoice has been paid yet. Let the agent pay one first.");
  return simulate(
    () => wallet(env).payInvoice.staticCall(target.id, { from: env.agent }),
    `Invoice #${target.id} is already settled.`);
}

export const ATTACKS: Attack[] = [
  { id: "stranger-agent", title: "A stranger pretends to be your agent", cost: "free", run: strangerAgent,
    story: "A random address with no session calls payInvoice on your wallet.",
    stopper: "Only addresses you authorised with two signatures have a session." },
  { id: "stranger-cut", title: "A stranger tries to cut your agent off", cost: "free", run: strangerCut,
    story: "Someone calls revokeAgent to knock your agent offline.",
    stopper: "Revoking is restricted to your owner key." },
  { id: "forged-grant", title: "A stranger grants themselves a huge budget", cost: "free", run: forgedGrant,
    story: "They ask to become an agent with a 1,000,000 limit, backed by made-up signatures.",
    stopper: "Granting power needs your wallet signature and your post-quantum signature over the exact request." },
  { id: "quantum", title: "A quantum attacker forges your wallet signature", cost: "wallet", run: forgedPostQuantum,
    story: "Assume ECDSA is broken: they hold a flawless wallet signature for a grant to themselves. They add a made-up post-quantum signature.",
    stopper: "The second lock. ML-DSA-44 must also sign the same request, so a broken ECDSA key alone is not enough." },
  { id: "replay", title: "Replay an old approval", cost: "both", run: replayApproval,
    story: "An approval you signed with both keys earlier is submitted again.",
    stopper: "Every signed request carries the wallet's action counter. Once the counter moves on, the old signature is dead." },
  { id: "overreach", title: "Your agent is pushed past its limits", cost: "free", run: agentOverreach,
    story: "An invoice that is waiting for you (too big, or from an unlisted merchant) is handed to your agent to pay.",
    stopper: "The per-payment limit, the daily limit and the merchant allowlist, checked on-chain on every payment." },
  { id: "double-pay", title: "Pay the same invoice twice", cost: "free", run: doublePay,
    story: "The agent tries to pay an invoice that has already been paid.",
    stopper: "The registry marks an invoice paid before money moves, so a second payment finds it closed." },
];