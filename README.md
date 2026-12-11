# PQLeash

**Let an AI agent pay your bills without handing it your wallet.**

PQLeash is a smart wallet on QDay’s Aevum Testnet. An agent pays invoices in tUSD8, only to merchants you allow and only within limits enforced on-chain. Anything else needs your approval with two signatures: ECDSA and post-quantum ML-DSA-44. You can cut the agent off in one transaction.

- **Live demo:** https://pq-leash.vercel.app/
- **Demo video:** https://youtu.be/l6gUp137L7A
- **Network:** Aevum Testnet (chain 44005)

> Testnet research project. The contracts are not audited. So Do not use it with real funds for now.

![Agent cut off the leash](assets/leash-cut.png)

## The problem

An agent that pays bills needs spending power. Give it your private key and one bug or leak can drain everything. Approve every payment yourself and the agent is pointless. PQLeash sits in between: small, expected payments are automatic, and everything riskier comes back to you.

There is a second problem. A large enough quantum computer could forge today’s ECDSA wallet signatures. In PQLeash, any action that moves your money on your authority, or gives away more power, also needs an ML-DSA signature.

## How it works

```mermaid
flowchart TD
    M[Merchant issues an invoice] --> R{Active session, allowed payee,<br/>within both limits?}
    R -- yes --> A[Agent pays alone<br/>agent key only]
    R -- no --> O[Needs the owner]
    O --> H[Owner approves<br/>ECDSA + ML-DSA-44]
    A --> S[(AgentWallet pays through InvoiceRegistry)]
    H --> S
    K[Owner cuts the leash<br/>ECDSA only] -.-> R
```

The agent only chooses an invoice id. The payee and amount are read from the on-chain invoice.

**Tightening is easy, loosening is hard:**

| Action | Who can do it |
|---|---|
| Pay an invoice within the limits | Agent key |
| Revoke the agent, remove a merchant | Owner ECDSA |
| Authorise an agent, allow a merchant | Owner ECDSA **and** ML-DSA |
| Approve a payment, withdraw, any other call | Owner ECDSA **and** ML-DSA |

Both owner signatures cover the same digest, which includes the chain id, the wallet address and a shared nonce.

## What you can do in the app

- **Leash:** create a wallet, authorise an agent, set limits, fund, withdraw, see the worst-case loss if the agent key leaks
- **Invoices:** see what needs you, what the agent will pay and what is paid
- **Desk:** issue test invoices and run the agent in the browser tab
- **Ledger:** read the wallet’s history from the chain and export it as JSON
- **Lab:** try attacks as free simulations

The demo agent is a simple rule-following program, not a language model. The wallet’s limits apply to whatever program holds the agent key.

![Agent decisions](assets/agent-feed.png)
![Invoice board](assets/invoices.png)
![Ledger](assets/ledger.png)

## Safety: what stops what

| Threat | What limits it |
|---|---|
| Agent key stolen | Per-payment cap, daily cap, expiry, merchant allowlist, one-transaction revoke |
| Agent tricked into overpaying | The contract rejects anything above the caps |
| Owner’s ECDSA signature forged | Moving funds or loosening limits still needs ML-DSA |
| Old approval replayed | Chain id, wallet address and nonce are inside the signed digest |
| Same invoice paid twice | The registry marks it paid |
| Public-key blob swapped | Size and code hash are checked on every hybrid call |

The Lab simulates seven of these: a stranger posing as your agent, cutting your agent off or granting themselves a budget; a forged wallet signature; a replayed approval; the agent pushed past its limits; and a double payment.

## Proof on Aevum

### Contracts

| Contract | Address |
|---|---|
| MLDSA44Verifier | [`0xd9659B1A426E64956E9C57eB438918033f7A6c8D`](https://explorer-test.qday.info/address/0xd9659B1A426E64956E9C57eB438918033f7A6c8D) |
| Keccak helper | [`0xebecF85D794106928707373b36384f1B47Acf6aa`](https://explorer-test.qday.info/address/0xebecF85D794106928707373b36384f1B47Acf6aa) |
| InvoiceRegistry | [`0xbEc9D4feB62510c0b8a3c67bC5eBf60Ee0ff339C`](https://explorer-test.qday.info/address/0xbEc9D4feB62510c0b8a3c67bC5eBf60Ee0ff339C) |
| AgentWallet (demo run) | [`0xe949072287326873587CC7996a56ed2C1e42f460`](https://explorer-test.qday.info/address/0xe949072287326873587CC7996a56ed2C1e42f460) |
| tUSD8 (provided by QDay) | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |

Explorer source verification is currently unavailable on Aevum, so check the source in this repository. `verify()` was tested live with valid and invalid signatures: 16 of 16 checks behaved as expected.

### One full run (10 December 2026)

| Step | Transaction |
|---|---|
| Agent authorised (1 per payment, 2 per day) | [`0x183cba32…3edb`](https://explorer-test.qday.info/tx/0x183cba3238fda1e0b9b1240babcfb60ce5df311700449b8a0e37634e94c03edb) |
| Vault funded with 4 tUSD8 | [`0xb9e97505…4f00`](https://explorer-test.qday.info/tx/0xb9e97505c565487362f97fdb039f413c5b63479e65613fbfc9c2484f4e504f00) |
| Merchant allowed | [`0xe5635793…f32b`](https://explorer-test.qday.info/tx/0xe5635793224851e8d9fa67cbe789f6faa91890882639cef9b131fd2eb1dbf32b) |
| Invoice #1 issued (0.5) | [`0x1cf7dbbf…0b7b`](https://explorer-test.qday.info/tx/0x1cf7dbbfa99a012eef84fd0f5ba5125a22f2fc1701272d7d623d08e5d83b0b7b) |
| **Agent paid #1 alone** | [`0xdbf1e853…799c`](https://explorer-test.qday.info/tx/0xdbf1e8530a83bce4a8f6186a98365ca51c28bb87be2564cbab86cade35e1799c) |
| Invoice #2 issued (1.5, over the limit) | [`0x544c7fcb…c93a`](https://explorer-test.qday.info/tx/0x544c7fcb2bdd146b92b9ecb03441d0f5cd089dc3e27df45a419fc6fa0158c93a) |
| **Owner approved #2 with both keys** | [`0x103a0bcd…a71e`](https://explorer-test.qday.info/tx/0x103a0bcd731e7ecd6300ad3ed754878d8cd1c1e3d36a3bc1bd6b405e4d6fa71e) |
| **Leash cut** | [`0xfb99de47…ccb0`](https://explorer-test.qday.info/tx/0xfb99de471dc51f9a73fce229904c15922092203ff1c6785a9d91bd070992ccb0) |
| Invoice #3 issued (0.3), left unpaid | [`0x18e298ed…90be`](https://explorer-test.qday.info/tx/0x18e298ed702814e9a99e60aa70b36709a89e2b462e84105b37dacbd6c34f90be) |
| 1 tUSD8 withdrawn | [`0xf80f8523…3d27`](https://explorer-test.qday.info/tx/0xf80f85238b39dfa6372b214476660ab10246ce10063da5ab53b94d308c513d27) |

The full export is in [`proof/aevum-run.json`](proof/aevum-run.json).

### Gas

| Action | Gas |
|---|---|
| `verify()` alone | 1,292,714 |
| Authorise an agent | 1,379,062 |
| Approve a payment | 1,372,749 |
| Withdraw | 1,340,086 |
| Allow a merchant | 1,331,468 |
| Agent pays an invoice | about 140,000 |
| Revoke an agent | 31,400 |

The agent’s everyday payments never pay for post-quantum verification.

## Run it yourself

Needs Foundry, Node.js and a browser wallet.

```bash
git clone --recursive https://github.com/Abhaykumarsahu1/PQLeash.git
cd PQLeash
forge test            # 43 tests
cd web
npm install
cp .env.example .env  # Aevum settings, public addresses only
npm run dev
```

You need tQDAY for gas and tUSD8 to fund the vault, both from the QDay faucet. Unit tests use a mock ML-DSA verifier; the real verifier is checked on-chain.

To try it: create a wallet and **write down the 24 words**, generate and authorise an agent, send it a little tQDAY, deposit tUSD8, allow a merchant, then issue invoices from the Desk.

An optional always-on agent is in `agent/payment_agent.py` (needs `web3`, and `RPC`, `WALLET`, `AGENT_PK` set; run `forge build` first).

## Keys

The ML-DSA key comes from a random 32-byte seed made in your browser, not from your wallet. It is shown once as 24 words and stored encrypted (PBKDF2, 600,000 rounds, and AES-GCM). The agent key is also stored encrypted.

## The verifier and Aevum

ML-DSA verification uses [fireblocks-labs/evm-ml-dsa-verifier](https://github.com/fireblocks-labs/evm-ml-dsa-verifier) (MIT, research code), changed to run on Aevum’s Shanghai EVM:

- three `MCOPY` uses replaced with Shanghai-safe copies
- the pinned helper code hash replaced with the value Aevum reports. `EXTCODEHASH` of contracts on Aevum is not `keccak256(code)`, so this value is specific to the chain and relies on the chain’s own hash

The change is in [`patches/verifier-shanghai-aevum.patch`](patches/verifier-shanghai-aevum.patch), which applies to upstream commit `cca262b`.

## Built during the challenge, and reused

**New for this challenge:** `AgentWallet.sol` (agent sessions, limits, allowlist, approvals), `InvoiceRegistry.sol`, the web app including in-browser ML-DSA signing, the agent, the Aevum port of the verifier, and a TypeScript port of the verifier’s public-key preparation (byte-identical output on 16 test keys).

## Known limits

- Keys stored in a browser are exposed to malicious scripts and extensions.
- A stolen agent key can still pay **allowed** merchants up to the caps. Anyone can issue an invoice that names an allowed merchant as payee, so the allowlist protects where money goes, not whether a bill is genuine.
- The daily cap resets at midnight UTC, so up to twice the cap can be spent around that moment.
- Revoking uses ECDSA only. A forged ECDSA signature could cut off your agent or remove a merchant, but could not move funds.
- The agent key and ordinary transaction signing on the chain are still ECDSA. This protects the wallet’s owner approvals, not the whole chain.
- The browser agent runs only while the tab is open.
- The Ledger looks back over recent blocks only.
- The contract supports key rotation, but the app has no screen for it yet.
- ERC-8004 and x402 are not implemented as it is primarily made for aveum hackathon

## Roadmap

Keep keys in hardware or an enclave, add a key rotation screen, per-merchant limits, merchant-signed invoices, and get the contracts and verifier audited.

## Licence

MIT