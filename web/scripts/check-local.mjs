import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomFillSync } from "node:crypto";
import { Contract, JsonRpcProvider, getBytes, keccak256, toUtf8Bytes } from "ethers";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";

const [verifierAddr, blobAddr, keyId] = process.argv.slice(2);
if (!process.env.RPC || !verifierAddr || !blobAddr || !keyId) {
  console.error("usage: RPC=<url> node scripts/check-local.mjs <verifier> <pkBlob> <keyId>");
  process.exit(1);
}
const hex = (f) => Uint8Array.from(Buffer.from(readFileSync(f, "utf8").trim().replace(/^0x/, ""), "hex"));
const sk = hex(join(homedir(), "pqkeys", keyId + ".sk.hex"));
const v = new Contract(verifierAddr, ["function verify(address pkBlob, bytes message, bytes signature) view returns (bool)"], new JsonRpcProvider(process.env.RPC));

let bad = 0;
const expect = (label, got, want) => { const ok = got === want; if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", label, "->", got, "(expected", want + ")"); };

for (let i = 0; i < 5; i++) {
  const msg = getBytes(keccak256(toUtf8Bytes("pqleash shanghai check " + i)));
  const sig = ml_dsa44.sign(msg, sk);
  expect(`valid signature #${i}`, await v.verify(blobAddr, msg, sig), true);
  const tampered = Uint8Array.from(msg); tampered[i] ^= 1;
  expect(`tampered message #${i}`, await v.verify(blobAddr, tampered, sig), false);
  const flipped = Uint8Array.from(sig); flipped[100 + i] ^= 1;
  expect(`flipped signature byte #${i}`, await v.verify(blobAddr, msg, flipped), false);
}
const forged = new Uint8Array(2420); randomFillSync(forged);
expect("random forged signature", await v.verify(blobAddr, getBytes(keccak256(toUtf8Bytes("x"))), forged), false);
const m0 = getBytes(keccak256(toUtf8Bytes("gas")));
console.log("verify gas:", (await v.verify.estimateGas(blobAddr, m0, ml_dsa44.sign(m0, sk))).toString());
console.log(bad === 0 ? "\nPASS: the Shanghai build verifies correctly." : "\nFAIL: do not deploy this build. " + bad + " check(s) failed.");