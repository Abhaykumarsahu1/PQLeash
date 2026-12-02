import { concat, toBeHex, zeroPadValue } from "ethers";
import { HELPER } from "./config";

async function post(path: string, body?: object) {
  const r = await fetch(`${HELPER}${path}`, { method: "POST", body: body ? JSON.stringify(body) : undefined });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error ?? "helper error");
  return d;
}

export async function helperUp(): Promise<boolean> {
  try { return (await fetch(`${HELPER}/health`)).ok; } catch { return false; }
}

export const newKey = (): Promise<{ key_id: string; blob_hex: string; blob_size: number }> => post("/newkey");
export const bind = (key_id: string, blob: string) => post("/bind", { key_id, blob });
export const mldsaSign = async (blob: string, digest: string): Promise<string> =>
  (await post("/sign", { blob, digest })).signature;

export function blobInitCode(blobHex: string): string {
  const len = (blobHex.length - 2) / 2;
  const L = zeroPadValue(toBeHex(len), 2);
  return concat(["0x61", L, "0x600e600039", "0x61", L, "0x6000f3", blobHex]);
}