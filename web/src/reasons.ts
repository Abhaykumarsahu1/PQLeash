import { Interface } from "ethers";
import { ARTIFACTS, errText } from "./chain";

const PLAIN: Record<string, string> = {
  NotOwner: "Only the wallet owner can do this.",
  NotAgent: "This agent has no active session (never authorised, or revoked).",
  SessionExpired: "The agent's session has expired.",
  BadSessionConfig: "Invalid limits: expiry must be in the future, and the per-payment limit must be above zero and not above the daily limit.",
  PayeeNotAllowed: "This merchant is not on the allowlist.",
  WrongToken: "This invoice is in a different token than the wallet pays in.",
  OverPerPaymentCap: "The amount is above the agent's per-payment limit. The owner must approve it.",
  OverDailyCap: "This would exceed the agent's daily limit.",
  InvalidECDSASignature: "The wallet signature does not match the owner, or the action changed after it was signed.",
  InvalidMLDSASignature: "The post-quantum signature was rejected.",
  BadBlob: "The key blob has the wrong size.",
  BlobIntegrity: "The registered post-quantum key was altered or is missing.",
  CallFailed: "The wallet's outgoing call failed.",
  NotOpen: "The invoice is already paid, cancelled, or does not exist.",
  Expired: "The invoice has expired.",
  ZeroAmount: "The amount cannot be zero.",
  BadExpiry: "The expiry must be in the future.",
  NotMerchant: "Only the merchant who created the invoice can cancel it.",
  ERC20InsufficientBalance: "The wallet's token balance is too low.",
  ERC20InsufficientAllowance: "The token allowance is too low.",
};

const IFACES = [ARTIFACTS.wallet, ARTIFACTS.registry, ARTIFACTS.token].map((a) => new Interface(a.abi));

export function decodeReason(e: any): string {
  const name: string | undefined = e?.revert?.name;
  if (name && PLAIN[name]) return PLAIN[name];
  const data: unknown = e?.data ?? e?.info?.error?.data ?? e?.error?.data;
  if (typeof data === "string" && data.startsWith("0x") && data.length >= 10) {
    for (const i of IFACES) {
      try {
        const p = i.parseError(data);
        if (p) return PLAIN[p.name] ?? p.name;
      } catch { /* try the next contract */ }
    }
  }
  return errText(e);
}