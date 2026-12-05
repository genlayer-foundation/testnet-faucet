# GenLayer Testnet Faucet

The official faucet for the [GenLayer Testnet](https://www.genlayer.com) (chain 4221). Claim free GEN tokens to build and test on the network. GEN on this chain serves both live testnets, Bradbury Phase 3 and Clarke: they are separate consensus deployments on the same rollup and share balances.

**Live at [testnet-faucet.genlayer.foundation](https://testnet-faucet.genlayer.foundation)**

## Features

- **100 GEN per claim** — enough to get started building
- **Rate limiting** — 1 claim per wallet per 7 days, 1 claim per GitHub account per 7 days, 5 claims per IP per 24h
- **Balance threshold** — wallets with >1,000 GEN are ineligible
- **CAPTCHA protection** — Cloudflare Turnstile to prevent abuse
- **Concurrent safety** — Redis locks per wallet and per GitHub account; limits are re-read inside the locks
- **Fair counting** — rate limits only consumed after successful transaction
- **Add network** — one-click MetaMask/wallet integration for the GenLayer Testnet (chain 4221)

## Tech Stack

- [Next.js](https://nextjs.org) 16 (App Router, TypeScript)
- [Tailwind CSS](https://tailwindcss.com) v4
- [viem](https://viem.sh) for blockchain interactions
- [Upstash Redis](https://upstash.com) for rate limiting and statistics
- [Cloudflare Turnstile](https://www.cloudflare.com/products/turnstile/) for bot protection
- Deployed on [Vercel](https://vercel.com)

## Network Details

| Parameter | Value |
| --- | --- |
| Network | GenLayer Testnet (Bradbury Phase 3 and Clarke) |
| Chain ID | 4221 |
| Currency | GEN (18 decimals) |
| RPC | `https://rpc-genlayer-chain-testnet-cfn8m3xc6l.t.conduit.xyz` |
| Explorer | [explorer-genlayer-chain-testnet-cfn8m3xc6l.t.conduit.xyz](https://explorer-genlayer-chain-testnet-cfn8m3xc6l.t.conduit.xyz) |

## Getting Started

### Prerequisites

- Node.js 22.13+ (including the network configuration checks)
- An [Upstash Redis](https://upstash.com) instance
- A [Cloudflare Turnstile](https://dash.cloudflare.com/?to=/:account/turnstile) site key and secret
- A funded wallet on the GenLayer Testnet rollup (chain 4221; Bradbury Phase 3 and Clarke both run on it)

### Setup

1. Clone the repo:

```bash
git clone https://github.com/genlayer-foundation/testnet-faucet.git
cd testnet-faucet
```

2. Install dependencies:

```bash
npm install
```

3. Copy the env template and fill in your values:

```bash
cp .env.example .env.local
```

4. Configure environment variables (see below).

5. Start the dev server:

```bash
npm run dev
```

The app will be running at `http://localhost:3000`.

### Environment Variables

| Variable | Description | Required |
| --- | --- | --- |
| `FAUCET_PRIVATE_KEY` | Private key of the funded faucet wallet | Yes |
| `RPC_URL` | Server-only RPC override; defaults to `NEXT_PUBLIC_RPC_URL`. Must target the same rollup. | No |
| `NEXT_PUBLIC_RPC_URL` | Public HTTP(S) RPC used for wallet setup; no credentials | Yes |
| `NEXT_PUBLIC_CHAIN_NAME` | Network name used in the wallet, header, page and metadata | Yes |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Cloudflare Turnstile site key | Yes |
| `TURNSTILE_SECRET_KEY` | Cloudflare Turnstile secret key | Yes |
| `KV_REST_API_URL` | Upstash Redis REST URL | Yes |
| `KV_REST_API_TOKEN` | Upstash Redis REST token | Yes |
| `NEXT_PUBLIC_EXPLORER_URL` | HTTP(S) explorer base URL; trailing slashes are removed | Yes |
| `NEXT_PUBLIC_CHAIN_ID` | Positive integer chain ID (`4221` for Bradbury Phase 3 and Clarke, unchanged from Phase 2); no fallback | Yes |
| `CLAIM_AMOUNT` | GEN per claim (default: `100`) | No |
| `NEXT_PUBLIC_CLAIM_AMOUNT` | Displayed claim amount (default: `100`) | No |
| `BALANCE_THRESHOLD` | Max recipient balance (default: `1000`) | No |
| `NEXT_PUBLIC_APP_URL` | Canonical URL for metadata | No |
| `ETHEREUM_RPC_URL` | Keyed Ethereum mainnet RPC, tried first for the ETH balance check. Public endpoints are used after it | No |

For local development, Turnstile provides test keys that always pass:

```
NEXT_PUBLIC_TURNSTILE_SITE_KEY=1x00000000000000000000AA
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
```

### Deploy to Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fgenlayer-foundation%2Ftestnet-faucet&env=FAUCET_PRIVATE_KEY,NEXT_PUBLIC_RPC_URL,NEXT_PUBLIC_CHAIN_ID,NEXT_PUBLIC_CHAIN_NAME,NEXT_PUBLIC_EXPLORER_URL,NEXT_PUBLIC_TURNSTILE_SITE_KEY,TURNSTILE_SECRET_KEY,KV_REST_API_URL,KV_REST_API_TOKEN)


### Network migration

Network configuration is validated in `src/lib/chain.ts`. The wallet button,
explorer links, network labels, and metadata all use that configuration. Missing
or invalid public network settings fail validation instead of silently selecting
another chain. Native GEN with 18 decimals remains a transfer assumption.

Set these values in the intended Vercel environment **before rebuilding**:

```dotenv
NEXT_PUBLIC_CHAIN_NAME="GenLayer Testnet"
NEXT_PUBLIC_CHAIN_ID=4221
NEXT_PUBLIC_RPC_URL=https://rpc-genlayer-chain-testnet-cfn8m3xc6l.t.conduit.xyz
NEXT_PUBLIC_EXPLORER_URL=https://explorer-genlayer-chain-testnet-cfn8m3xc6l.t.conduit.xyz
RPC_URL=https://rpc-genlayer-chain-testnet-cfn8m3xc6l.t.conduit.xyz
```

`RPC_URL` is optional, but an existing Vercel override must be updated or removed;
it takes precedence on the server. Public settings are embedded at build time.
Repository changes alone do not update Vercel settings or deploy the migration.

- Keep the existing Redis credentials and keys: cooldowns, statistics and daily-cap
  usage carry over. Do not reset or namespace claim history for this migration.
- Keep `FAUCET_PRIVATE_KEY` if it derives the expected faucet address
  `0xdF1fEa8d3aB0f923Ab0B08730457861644F894Cf`. Verify the derived public address
  without displaying the key. The wallet needs native GEN on Orbit plus gas.
- Existing wallet entries using chain ID `4221` may still point at the old zkSync
  chain. Edit their RPC and explorer to the new values; accepting “Add network”
  does not prove the wallet replaced an existing endpoint. Select the updated
  network to see the new balance.
- This configuration funds one rollup. It does not independently route claims to
  Asimov. GitHub, CAPTCHA, Ethereum mainnet ETH checks, and claim amounts are unchanged.
- No consensus ABI/address, bridge integration, or WebSocket client is required.

See the [migration skill](.agents/skills/migrate-faucet-network/SKILL.md) for the
full change map, the [Phase 3 reference](.agents/skills/migrate-faucet-network/references/bradbury-phase-3.md)
for the current target (same rollup as Phase 2: only the name changes) and the
[Phase 2 reference](.agents/skills/migrate-faucet-network/references/bradbury-phase-2.md)
for chain identity and funding links.

### Checks

With the public network settings from `.env.example` configured in `.env.local`:

```bash
npm run test:network
npm run lint
npm run build
```

The network tests run offline with isolated example configuration. After an
approved rollout, verify a real claim's receipt, recipient balance increase,
explorer link and retained cooldowns. A returned transaction hash alone does not
confirm mining. Do not use production Redis for local claim tests.

## Wallet-signed claims

Deploy `contracts/FaucetClaims.sol` on the configured rollup with the **public
address** of the production faucet signer as its constructor argument. A
separate deployment wallet can pay deployment gas. With Foundry and an
encrypted deployer account, the deployment command is:

```sh
forge create contracts/FaucetClaims.sol:FaucetClaims --broadcast \
  --rpc-url "$RPC_URL" --account "$DEPLOYER_ACCOUNT" \
  --constructor-args "$FAUCET_SIGNER_ADDRESS"
```

Set `VAULT` to the address printed by `forge create`. Check
`cast call "$VAULT" 'sponsor()(address)' --rpc-url "$RPC_URL"`.
Set `NEXT_PUBLIC_CLAIM_CONTRACT` to that deployment address and rebuild the
app. With the variable unset, the existing direct-transfer flow stays active.
The faucet signer funds each reservation individually. The vault requires no
initial deposit. Run the contract suite with `forge test`. For rollout, deploy
this app version in direct mode first and drain requests from the older app
version before enabling the contract. Both modes in this version coordinate
through the same sender lock.

Eligible users select their wallet in RainbowKit. Set
`NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` before building to enable WalletConnect
QR codes and mobile wallet links. Use the project's public ID from the Reown
Dashboard and allow the deployed faucet origin. Browser wallets are available
without this setting. WalletConnect users confirm the wallet app’s RPC when using
the shared chain ID. Safe proposals can be resumed after multisig execution.
The server reserves the
weekly claim and escrows its full configured amount. Wallets below 1 GEN
receive an additional 1 GEN immediately for gas. The user's wallet submits
`claim()` with zero value and collects its credit. The success link points to
the user's confirmed transaction. A canceled wallet prompt or page reload can
resume the existing credit. Reserved credits remain redeemable onchain.

Redis applies the existing GitHub, address, IP and daily admission limits before
subsidizing gas. A reservation can retry preparation for seven days. The
enabled API returns `{ "success": true, "amount": "100" }` when funded or HTTP
202 with `pending: true` while funding is pending. Redis stores the signed
funding transaction before broadcast. Retries reuse it. After two minutes the
sponsor can raise its fee with the same nonce and calldata. Receipt recovery
checks prior hashes as well. Stats reads
also reconcile its receipt. Both faucet modes share the UTC daily admission
counter. A direct send with an ambiguous RPC outcome retains its daily slot.
Faucet stats count funded allocations. For sender-based MAU, count distinct senders of successful
`claim()` transactions that emitted `Claimed`.

## API

### `POST /api/claim`

Request a token claim.

```json
{
  "address": "0x...",
  "turnstileToken": "..."
}
```

**Direct-transfer success (200):**
```json
{
  "success": true,
  "txHash": "0x...",
  "explorerUrl": "https://explorer-genlayer-chain-testnet-cfn8m3xc6l.t.conduit.xyz/tx/0x..."
}
```

**Rate limited (429):**
```json
{
  "success": false,
  "error": "This address has already claimed GEN in the last 7 days.",
  "retryAfter": 43200
}
```

### `GET /api/stats`

Public statistics endpoint (cached for 30s).

```json
{
  "totalClaims": 1234,
  "uniqueAddresses": 567
}
```

## Security

The claim flow performs the following checks in order:

1. Input validation (valid Ethereum address format)
2. Cloudflare Turnstile CAPTCHA verification
3. IP rate limit check (5 per 24h)
4. Address rate limit check (1 per 7 days)
5. Recipient balance threshold check (<1,000 GEN)
6. Redis lock acquisition for the wallet and the GitHub account, then the wallet and GitHub limits are read again inside the locks
7. Faucet balance check (sufficient funds)
8. Transaction send
9. Rate limit and stats recorded (only on success)
10. Lock release

## License

MIT
