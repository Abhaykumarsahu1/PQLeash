#!/usr/bin/env python3
import json, os, time
from pathlib import Path
from eth_account import Account
from web3 import Web3
from web3.exceptions import TimeExhausted

RPC = os.environ["RPC"]
WALLET = Web3.to_checksum_address(os.environ["WALLET"])
AGENT_PK = os.environ["AGENT_PK"]
POLL_SECS = int(os.getenv("POLL_SECS", "3"))
START_BLOCK = int(os.getenv("START_BLOCK", "0"))
DUMB_MODE = os.getenv("DUMB_MODE") == "1"

STATE_FILE = Path("agent/state.json")
PENDING_FILE = Path("agent/pending_approvals.json")

def load_abi(name):
    return json.loads(Path(f"out/{name}.sol/{name}.json").read_text())["abi"]

w3 = Web3(Web3.HTTPProvider(RPC))
acct = Account.from_key(AGENT_PK)
wallet = w3.eth.contract(address=WALLET, abi=load_abi("AgentWallet"))
registry = w3.eth.contract(address=wallet.functions.registry().call(), abi=load_abi("InvoiceRegistry"))
TOKEN = wallet.functions.token().call()

ERRORS = {
    "NotAgent()": "I have no active session (revoked or never granted)",
    "SessionExpired()": "my session has expired",
    "PayeeNotAllowed()": "payee is not on the allowlist",
    "WrongToken()": "invoice is in a token this wallet does not pay in",
    "OverPerPaymentCap()": "amount is above my per-payment cap",
    "OverDailyCap()": "this would exceed my daily cap",
    "NotOpen()": "invoice is already paid, cancelled, or does not exist",
    "Expired()": "invoice has expired",
    "ERC20InsufficientBalance(address,uint256,uint256)": "wallet balance is too low",
}
SELECTORS = {"0x" + Web3.keccak(text=sig)[:4].hex().removeprefix("0x"): msg for sig, msg in ERRORS.items()}

def explain(err):
    text = str(err).lower()
    for selector, msg in SELECTORS.items():
        if selector in text:
            return msg
    return f"unknown failure: {err}"

def load_json(path, default):
    return json.loads(path.read_text()) if path.exists() else default

def save_json(path, obj):
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(obj, indent=2))

def decide(inv):
    merchant, payee, token, amount, expiry, status, paid_by, ref = inv
    active, s_expiry, per_cap, daily_cap, last_day, spent = wallet.functions.sessions(acct.address).call()
    now = w3.eth.get_block("latest")["timestamp"]

    if not active:
        return "SKIP", "I have no active session"
    if now > s_expiry:
        return "SKIP", "my session expired"
    if status != 1:
        return "SKIP", "invoice is not open"
    if now > expiry:
        return "SKIP", "invoice expired"
    if token != TOKEN:
        return "SKIP", "invoice token is not the wallet's token"
    if not wallet.functions.payeeAllowed(payee).call():
        return "SKIP", "payee is not on the allowlist"
    if amount > per_cap:
        return "NEEDS_OWNER", "above my per-payment cap, owner must approve"
    used_today = spent if last_day == now // 86400 else 0
    if used_today + amount > daily_cap:
        return "SKIP", "would exceed my daily cap"
    return "PAY", "within all limits"

def pay(invoice_id):
    try:
        wallet.functions.payInvoice(invoice_id).call({"from": acct.address})
    except Exception as e:
        return "BLOCKED", explain(e)

    for attempt in range(1, 4):
        try:
            tx = wallet.functions.payInvoice(invoice_id).build_transaction({
                "from": acct.address,
                "nonce": w3.eth.get_transaction_count(acct.address, "pending"),
                "gasPrice": w3.eth.gas_price,
                "chainId": w3.eth.chain_id,
            })
            signed = acct.sign_transaction(tx)
            raw = getattr(signed, "raw_transaction", None) or signed.rawTransaction
            tx_hash = w3.eth.send_raw_transaction(raw)
            try:
                receipt = w3.eth.wait_for_transaction_receipt(tx_hash, timeout=120, poll_latency=2)
            except TimeExhausted:
                return "PENDING", tx_hash.hex()
            return ("PAID" if receipt["status"] == 1 else "FAILED"), tx_hash.hex()
        except Exception as e:
            print(f"   attempt {attempt} failed: {e}")
            time.sleep(2 * attempt)
    return "FAILED", "gave up after 3 attempts"

def handle(log, state):
    invoice_id = log["args"]["id"]
    if str(invoice_id) in state["inflight"]:
        return
    inv = registry.functions.getInvoice(invoice_id).call()
    action, reason = decide(inv)
    print(f"Invoice #{invoice_id} ({inv[3] / 1e6:g}): {action} - {reason}")

    if DUMB_MODE and action != "PAY":
        print("   DUMB_MODE: sending anyway to prove the contract blocks it")
        action = "PAY"

    if action == "NEEDS_OWNER":
        queue = load_json(PENDING_FILE, [])
        queue.append({"id": invoice_id, "payee": inv[1], "amount": inv[3], "reason": reason})
        save_json(PENDING_FILE, queue)
    elif action == "PAY":
        result, detail = pay(invoice_id)
        print(f"   -> {result}: {detail}")
        if result == "PENDING":
            state["inflight"][str(invoice_id)] = detail

def settle_inflight(state):
    for invoice_id, tx_hash in list(state["inflight"].items()):
        try:
            receipt = w3.eth.get_transaction_receipt(tx_hash)
        except Exception:
            continue
        print(f"Invoice #{invoice_id} confirmed: {'PAID' if receipt['status'] == 1 else 'FAILED'} ({tx_hash})")
        del state["inflight"][invoice_id]

def main():
    state = load_json(STATE_FILE, {"next_block": START_BLOCK or w3.eth.block_number, "inflight": {}})
    print(f"PQLeash agent {acct.address} watching registry {registry.address}")
    while True:
        try:
            settle_inflight(state)
            latest = w3.eth.block_number
            if latest >= state["next_block"]:
                logs = registry.events.InvoiceCreated.get_logs(from_block=state["next_block"], to_block=latest)
                for log in logs:
                    handle(log, state)
                state["next_block"] = latest + 1
            save_json(STATE_FILE, state)
        except Exception as e:
            print("loop error, will retry:", e)
        time.sleep(POLL_SECS)

if __name__ == "__main__":
    main()