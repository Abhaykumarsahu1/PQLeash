import { AbiCoder, Contract, Interface, ZeroHash, getBytes, keccak256, toUtf8Bytes } from "ethers";
import type { Signer } from "ethers";
import { ARTIFACTS, connect } from "./chain";
import { HYBRID_GAS_LIMIT } from "./config";
import { mldsaSign } from "./pq";
import { decodeReason } from "./reasons";
import { logGas } from "./store";

export type DuoFn = (k: "ecdsa" | "mldsa" | "send", s: "idle" | "active" | "done" | "error", note?: string) => void;
const noDuo: DuoFn = () => {};
const coder = AbiCoder.defaultAbiCoder();

async function until<T>(read: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  let v = await read();
  for (let i = 0; i < 8 && !ok(v); i++) {
    await new Promise((r) => setTimeout(r, 1500));
    v = await read();
  }
  return v;
}

export async function asOwner(wallet: string) {
  const { provider, signer, account } = await connect();
  const c = new Contract(wallet, ARTIFACTS.wallet.abi, signer);
  const owner: string = await c.ecdsaSigner();
  if (owner.toLowerCase() !== account.toLowerCase()) {
    throw new Error(`Connect the owner account ${owner} in your wallet.`);
  }
  return { provider, signer, c };
}

export async function signBoth(signer: Signer, blob: string, digest: string, duo: DuoFn) {
  duo("ecdsa", "active", "sign in wallet");
  let sigE: string;
  try { sigE = await signer.signMessage(getBytes(digest)); }
  catch (e) { duo("ecdsa", "error"); throw e; }
  duo("ecdsa", "done", `${(sigE.length - 2) / 2} bytes`);

  duo("mldsa", "active", "helper signing");
  let sigM: string;
  try { sigM = await mldsaSign(blob, digest); }
  catch (e) { duo("mldsa", "error"); throw e; }
  duo("mldsa", "done", `${(sigM.length - 2) / 2} bytes`);
  return { sigE, sigM };
}

async function sendTx(c: Contract, method: string, args: unknown[], duo: DuoFn, gasLimit?: bigint) {
  duo("send", "active", "simulating (free)");
  try { await (c as any)[method].staticCall(...args); }
  catch (e) { duo("send", "error"); throw new Error("Nothing was sent. " + decodeReason(e)); }

  duo("send", "active", "confirm in wallet");
  let rc: any;
  try {
    const tx = await (c as any)[method](...args, gasLimit ? { gasLimit } : {});
    duo("send", "active", "waiting for a block");
    rc = await tx.wait();
  } catch (e) { duo("send", "error"); throw e; }
  if (rc?.status !== 1) { duo("send", "error"); throw new Error("The transaction was mined but reverted on-chain."); }
  duo("send", "done", `gas ${rc.gasUsed.toLocaleString()}`);
  logGas(method, rc.gasUsed);
  return { hash: rc.hash as string, gasUsed: rc.gasUsed as bigint };
}

export async function grantAgent(wallet: string, agent: string, per: bigint, daily: bigint, expiry: number, duo: DuoFn) {
  const { provider, signer, c } = await asOwner(wallet);
  const [nonce, blob, typehash, net] = await Promise.all([c.nonce(), c.pkBlob(), c.SET_AGENT_TYPEHASH(), provider.getNetwork()]);
  const digest = keccak256(coder.encode(
    ["uint256", "address", "uint256", "bytes32", "address", "uint64", "uint128", "uint128"],
    [net.chainId, wallet, nonce, typehash, agent, expiry, per, daily]));
  const { sigE, sigM } = await signBoth(signer, blob, digest, duo);
  const r = await sendTx(c, "setAgent", [agent, [expiry, per, daily], sigE, sigM], duo, HYBRID_GAS_LIMIT);
  await until(() => c.sessions(agent), (s) => s.active === true);
  return r;
}

export async function allowPayee(wallet: string, payee: string, duo: DuoFn) {
  const { provider, signer, c } = await asOwner(wallet);
  const [nonce, blob, typehash, net] = await Promise.all([c.nonce(), c.pkBlob(), c.ALLOW_PAYEE_TYPEHASH(), provider.getNetwork()]);
  const digest = keccak256(coder.encode(
    ["uint256", "address", "uint256", "bytes32", "address"],
    [net.chainId, wallet, nonce, typehash, payee]));
  const { sigE, sigM } = await signBoth(signer, blob, digest, duo);
  const r = await sendTx(c, "allowPayee", [payee, sigE, sigM], duo, HYBRID_GAS_LIMIT);
  await until(() => c.payeeAllowed(payee), (v) => v === true);
  return r;
}

export async function revokeAgent(wallet: string, agent: string, duo: DuoFn = noDuo) {
  const { c } = await asOwner(wallet);
  const r = await sendTx(c, "revokeAgent", [agent], duo);
  await until(() => c.sessions(agent), (s) => s.active === false);
  return r;
}

export async function disallowPayee(wallet: string, payee: string, duo: DuoFn = noDuo) {
  const { c } = await asOwner(wallet);
  const r = await sendTx(c, "disallowPayee", [payee], duo);
  await until(() => c.payeeAllowed(payee), (v) => v === false);
  return r;
}

export async function fundVault(wallet: string, token: string, amount: bigint, mode: "mint" | "send"): Promise<string> {
  const { signer } = await connect();
  const t = new Contract(token, ARTIFACTS.token.abi, signer);
  try {
    const tx = mode === "mint" ? await t.mint(wallet, amount) : await t.transfer(wallet, amount);
    const rc = await tx.wait();
    return rc.hash as string;
  } catch (e) { throw new Error(decodeReason(e)); }
}

export async function approvePay(wallet: string, id: number, duo: DuoFn) {
  const { provider, signer, c } = await asOwner(wallet);
  const [regAddr, token, net] = await Promise.all([c.registry(), c.token(), provider.getNetwork()]);
  const reg = new Contract(regAddr, ARTIFACTS.registry.abi, provider);
  const inv = await reg.getInvoice(id);
  const block = await provider.getBlock("latest");
  const now = block?.timestamp ?? Math.floor(Date.now() / 1000);
  if (Number(inv.status) !== 1) throw new Error("This invoice is not open: it is already paid, cancelled, or unknown.");
  if (now > Number(inv.expiry)) throw new Error("This invoice has expired.");
  if ((inv.token as string).toLowerCase() !== (token as string).toLowerCase()) {
    throw new Error("This invoice is in a different token than the wallet pays in.");
  }
  const tok = new Contract(token, ARTIFACTS.token.abi, provider);
  if ((await tok.balanceOf(wallet)) < inv.amount) throw new Error("The vault holds less than this invoice. Fund it first.");

  const [nonce, blob, typehash] = await Promise.all([c.nonce(), c.pkBlob(), c.PAY_TYPEHASH()]);
  const digest = keccak256(coder.encode(
    ["uint256", "address", "uint256", "bytes32", "uint256", "address", "address", "uint256"],
    [net.chainId, wallet, nonce, typehash, id, inv.payee, inv.token, inv.amount]));
  const { sigE, sigM } = await signBoth(signer, blob, digest, duo);
  const r = await sendTx(c, "approveAndPay", [id, sigE, sigM], duo, HYBRID_GAS_LIMIT);
  await until(() => reg.getInvoice(id), (v) => Number(v.status) === 2);
  return r;
}

export async function issueInvoice(registry: string, payee: string, token: string, amount: bigint, expiry: number, ref: string) {
  const { signer } = await connect();
  const reg = new Contract(registry, ARTIFACTS.registry.abi, signer);
  const refHash = ref.trim() ? keccak256(toUtf8Bytes(ref.trim())) : ZeroHash;
  try { await reg.createInvoice.staticCall(payee, token, amount, expiry, refHash); }
  catch (e) { throw new Error("Nothing was sent. " + decodeReason(e)); }
  let rc: any;
  try {
    const tx = await reg.createInvoice(payee, token, amount, expiry, refHash);
    rc = await tx.wait();
  } catch (e) { throw new Error(decodeReason(e)); }
  const iface = new Interface(ARTIFACTS.registry.abi);
  let id = "?";
  for (const l of rc.logs) {
    try {
      const p = iface.parseLog(l);
      if (p?.name === "InvoiceCreated") id = p.args.id.toString();
    } catch { /* a log from another contract */ }
  }
  return { id, hash: rc.hash as string };
}

export async function withdraw(wallet: string, to: string, amount: bigint, token: string | null, duo: DuoFn) {
  const { provider, signer, c } = await asOwner(wallet);
  let target = to, value = amount, data = "0x";
  if (token) {
    const tok = new Contract(token, ARTIFACTS.token.abi, provider);
    if ((await tok.balanceOf(wallet)) < amount) throw new Error("The vault holds less than that.");
    target = token;
    value = 0n;
    data = new Interface(ARTIFACTS.token.abi).encodeFunctionData("transfer", [to, amount]);
  } else if ((await provider.getBalance(wallet)) < amount) {
    throw new Error("The vault holds less than that.");
  }

  const [nonce, blob, net] = await Promise.all([c.nonce(), c.pkBlob(), provider.getNetwork()]);
  const digest = keccak256(coder.encode(
    ["uint256", "address", "uint256", "address", "uint256", "bytes"],
    [net.chainId, wallet, nonce, target, value, data]));
  const { sigE, sigM } = await signBoth(signer, blob, digest, duo);
  const r = await sendTx(c, "executeTransaction", [target, value, data, sigE, sigM], duo, HYBRID_GAS_LIMIT);
  await until(() => c.nonce() as Promise<bigint>, (n) => n > nonce);
  return r;
}