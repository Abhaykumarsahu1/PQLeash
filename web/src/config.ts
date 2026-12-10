const env = import.meta.env as Record<string, string | undefined>;

export const CHAIN = {
  idHex: env.VITE_CHAIN_ID_HEX ?? "0xaa36a7",
  name: env.VITE_CHAIN_NAME ?? "Sepolia",
  rpc: env.VITE_RPC ?? "",
  explorer: env.VITE_EXPLORER ?? "https://sepolia.etherscan.io",
  currency: env.VITE_CURRENCY ?? "ETH",
};

export const VERIFIER = env.VITE_VERIFIER ?? "0x9F4F96730Cd883bA1f1C917b1dd102C29ba82C38";
export const HELPER = env.VITE_HELPER ?? "http://127.0.0.1:8787";
export const ENV_TOKEN = env.VITE_TOKEN ?? "";
export const ENV_REGISTRY = env.VITE_REGISTRY ?? "";

export const BLOB_SIZE = 20545;
export const BLOB_GAS_LIMIT = BigInt(env.VITE_BLOB_GAS_LIMIT || "34000000");
export const WALLET_GAS_LIMIT = BigInt(env.VITE_WALLET_GAS_LIMIT || "20000000");
export const HYBRID_GAS_LIMIT = 3_000_000n;

export const CONFIG_ERROR = CHAIN.rpc
  ? ""
  : "Set VITE_RPC in web/.env (use the same value as VITE_SEPOLIA_RPC in your AetherPQ app), then restart npm run dev.";

export const txUrl = (h: string) => `${CHAIN.explorer}/tx/${h}`;
export const addrUrl = (a: string) => `${CHAIN.explorer}/address/${a}`;
export const LEGACY_TX = env.VITE_LEGACY_TX === "1";