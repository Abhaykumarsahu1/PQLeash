// Port of prepare/prepare.py and prepare/mldsa_min.py from
// https://github.com/fireblocks-labs/evm-ml-dsa-verifier
// MIT License, Copyright (c) 2026 Fireblocks Ltd.
// Builds the 20,545-byte public-key blob that the MLDSA44Verifier contract reads.
import { shake128, shake256 } from "@noble/hashes/sha3.js";

const Q = 8380417;
const N = 256;
const D = 13;
const K = 4;
const L = 4;
const ZETA = 1753n;
const PK_SIZE = 1312;
export const BLOB_SIZE = 20545;

function modpow(b: bigint, e: bigint, m: bigint): bigint {
  let r = 1n;
  b %= m;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}

function brv8(i: number): number {
  let r = 0;
  for (let b = 0; b < 8; b++) if (i & (1 << b)) r |= 1 << (7 - b);
  return r;
}

const ZETAS: number[] = Array.from({ length: 256 }, (_, i) => Number(modpow(ZETA, BigInt(brv8(i)), BigInt(Q))));

function ntt(a: number[]): number[] {
  const w = a.slice();
  let m = 0;
  for (let len = 128; len >= 1; len >>= 1) {
    for (let start = 0; start < N; start += 2 * len) {
      m += 1;
      const z = ZETAS[m];
      for (let j = start; j < start + len; j++) {
        const t = (z * w[j + len]) % Q;
        w[j + len] = (w[j] - t + Q) % Q;
        w[j] = (w[j] + t) % Q;
      }
    }
  }
  return w;
}

function rejNttPoly(seed: Uint8Array): number[] {
  let want = 3 * N + 96;
  for (;;) {
    const buf = shake128(seed, { dkLen: want });
    const out: number[] = [];
    for (let i = 0; i + 3 <= buf.length && out.length < N; i += 3) {
      const v = buf[i] | (buf[i + 1] << 8) | ((buf[i + 2] & 0x7f) << 16);
      if (v < Q) out.push(v);
    }
    if (out.length === N) return out;
    want *= 2;
  }
}

function expandPoly(rho: Uint8Array, i: number, j: number): number[] {
  const seed = new Uint8Array(34);
  seed.set(rho);
  seed[32] = j;
  seed[33] = i;
  return rejNttPoly(seed);
}

function pkDecode(pk: Uint8Array): { rho: Uint8Array; t1: number[][] } {
  if (pk.length !== PK_SIZE) throw new Error(`ML-DSA-44 public key must be ${PK_SIZE} bytes, got ${pk.length}`);
  const rho = pk.slice(0, 32);
  const t1: number[][] = [];
  let off = 32;
  for (let r = 0; r < K; r++) {
    const chunk = pk.subarray(off, off + 320);
    off += 320;
    const poly: number[] = [];
    for (let i = 0; i < N; i++) {
      const bit = 10 * i;
      const b = bit >> 3;
      const sh = bit & 7;
      const v = (chunk[b] | ((chunk[b + 1] ?? 0) << 8) | ((chunk[b + 2] ?? 0) << 16)) >> sh;
      poly.push(v & 0x3ff);
    }
    t1.push(poly);
  }
  return { rho, t1 };
}

function compact32(c: number[], out: Uint8Array, off: number): void {
  for (let w = 0; w < 32; w++) {
    for (let s = 0; s < 8; s++) {
      const v = c[8 * w + s];
      const p = off + w * 32 + (7 - s) * 4;
      out[p] = (v >>> 24) & 0xff;
      out[p + 1] = (v >>> 16) & 0xff;
      out[p + 2] = (v >>> 8) & 0xff;
      out[p + 3] = v & 0xff;
    }
  }
}

export function buildBlob(pk: Uint8Array): Uint8Array {
  const { rho, t1 } = pkDecode(pk);
  const out = new Uint8Array(BLOB_SIZE);
  out.set(shake256(pk, { dkLen: 64 }), 1);
  let off = 65;
  for (let i = 0; i < K; i++) {
    compact32(ntt(t1[i].map((c) => (c << D) % Q)), out, off);
    off += 1024;
  }
  for (let i = 0; i < K; i++) {
    for (let j = 0; j < L; j++) {
      compact32(expandPoly(rho, i, j), out, off);
      off += 1024;
    }
  }
  return out;
}