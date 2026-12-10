import { readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Contract, JsonRpcProvider, getBytes, keccak256, toUtf8Bytes } from "ethers";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";

const RPC = process.env.RPC;
const WALLET = process.argv[2];
const VERIFIER = process.env.VERIFIER || "0x9F4F96730Cd883bA1f1C917b1dd102C29ba82C38";
if (!RPC || !WALLET) { console.error("usage: RPC=<url> node scripts/check-noble.mjs <walletAddress>"); process.exit(1); }

const hex = (f) => Uint8Array.from(Buffer.from(readFileSync(f, "utf8").trim().replace(/^0x/, ""), "hex"));
const keys = join(homedir(), "pqkeys");
const p = new JsonRpcProvider(RPC);

const blob = await new Contract(WALLET, ["function pkBlob() view returns (address)"], p).pkBlob();
console.log("wallet's registered key blob:", blob);

const msg = getBytes(keccak256(toUtf8Bytes("pqleash browser-signing compatibility test")));
const verifier = new Contract(VERIFIER, ["function verify(address pkBlob, bytes message, bytes signature) view returns (bool)"], p);

let pass = false;
for (const f of readdirSync(keys).filter((n) => n.endsWith(".sk.hex"))) {
  const id = f.replace(".sk.hex", "");
  const sk = hex(join(keys, f));
  let sig;
  try { sig = ml_dsa44.sign(msg, sk); }
  catch (e) { console.log(id, "| noble cannot use this secret key:", e.message, `(${sk.length} bytes)`); continue; }
  let local = "n/a";
  try { local = ml_dsa44.verify(sig, msg, hex(join(keys, id + ".pk.hex"))); } catch { /* no pk file */ }
  let chain;
  try { chain = await verifier.verify(blob, msg, sig); }
  catch (e) { chain = "error: " + (e.shortMessage ?? e.message); }
  console.log(id, "| secret key", sk.length, "bytes | signature", sig.length, "bytes | noble verifies:", local, "| on-chain verifier:", chain);
  if (chain === true) pass = true;
}
console.log(pass ? "\nPASS: the real verifier accepted a noble signature." : "\nNo key matched. Send me the lines above.");