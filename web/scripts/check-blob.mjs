import { readFileSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { Contract, JsonRpcProvider } from "ethers";
import { buildBlob } from "../src/pqblob.ts";

const keys = join(homedir(), "pqkeys");
const prep = join(homedir(), "evm-ml-dsa-verifier", "prepare", "prepare.py");
const toHex = (u) => Buffer.from(u).toString("hex");
const fromHex = (s) => Uint8Array.from(Buffer.from(s.trim().replace(/^0x/, ""), "hex"));

let onchain = null;
if (process.env.RPC && process.argv[2]) {
  const p = new JsonRpcProvider(process.env.RPC);
  const addr = await new Contract(process.argv[2], ["function pkBlob() view returns (address)"], p).pkBlob();
  onchain = (await p.getCode(addr)).toLowerCase().replace(/^0x/, "");
  console.log("wallet's on-chain key blob:", addr, "|", onchain.length / 2, "bytes\n");
}

let n = 0, bad = 0, chain = 0;
for (const f of readdirSync(keys).filter((x) => x.endsWith(".pk.hex"))) {
  const id = f.replace(".pk.hex", "");
  n++;
  let mine, ref;
  try { mine = toHex(buildBlob(fromHex(readFileSync(join(keys, f), "utf8")))); }
  catch (e) { console.log(id, "| TypeScript failed:", e.message); bad++; continue; }
  try { ref = execFileSync("python3", [prep, "--in", join(keys, f)], { encoding: "utf8", maxBuffer: 1 << 26 }).trim().toLowerCase(); }
  catch { console.log(id, "| the Python reference could not run"); bad++; continue; }
  const same = mine === ref;
  if (!same) bad++;
  const onc = onchain === null ? "n/a" : mine === onchain;
  if (onc === true) chain++;
  console.log(id, "| identical to prepare.py:", same, "| identical to the wallet's on-chain blob:", onc);
}
console.log(`\n${n} keys checked, ${bad} mismatches, ${chain} matched the wallet's on-chain blob.`);
console.log(bad === 0 && n > 0 ? "PASS: the TypeScript builder is byte-identical to prepare.py." : "FAIL: do not use this builder. Send me the lines above.");