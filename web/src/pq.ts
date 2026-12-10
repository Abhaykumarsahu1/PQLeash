import { concat, getBytes, toBeHex, zeroPadValue } from "ethers";
import { askNewKey, askRestore, askUnlock } from "./ui/pqdialogs";
import { attachBlob, createKey, findByBlob, isOpen, newSeed, phraseFromSeed, signWith } from "./pqvault";
export { lockAll, pqStatus } from "./pqvault";

export async function newKey(): Promise<{ key_id: string; blob_hex: string; blob_size: number }> {
  const seed = newSeed();
  try {
    const pass = await askNewKey(phraseFromSeed(seed));
    if (pass === null) throw new Error("Key creation was cancelled. Nothing was deployed.");
    const k = await createKey(seed, pass);
    return { key_id: k.entry.id, blob_hex: k.blobHex, blob_size: (k.blobHex.length - 2) / 2 };
  } finally { seed.fill(0); }
}

export async function bind(key_id: string, blob: string): Promise<void> {
  attachBlob(key_id, blob);
}

export async function mldsaSign(blob: string, digest: string): Promise<string> {
  let e = findByBlob(blob);
  if (!e) {
    if (!(await askRestore(blob))) throw new Error("This wallet's post-quantum key is not on this device. Enter your recovery phrase to restore it.");
  }
  e = findByBlob(blob);
  if (!e) throw new Error("The post-quantum key could not be restored.");
  if (!isOpen(e) && !(await askUnlock(e))) throw new Error("The post-quantum key stays locked, so nothing was signed.");
  e = findByBlob(blob);
  if (!e) throw new Error("The post-quantum key could not be found.");
  const sig = signWith(e, getBytes(digest));
  return "0x" + Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function blobInitCode(blobHex: string): string {
  const len = (blobHex.length - 2) / 2;
  const L = zeroPadValue(toBeHex(len), 2);
  return concat(["0x61", L, "0x600e600039", "0x61", L, "0x6000f3", blobHex]);
}