# Bradbury Phase 3 target

Written 2026-11-25. Repository files (`.env.example`, `README.md`) name this deployment.
Vercel settings have not been changed and no production rollout or live claim has been
performed: the live site still said "Bradbury Phase 2" when this was written.

## What Phase 3 is, for the faucet

Bradbury Phase 3 is a new **consensus deployment** (release `v0.6.0`, deployed 2026-11-24) on
the **same rollup** as Phase 2: the Arbitrum Orbit chain with chain ID `4221`, the same RPC,
explorer and bridge, and native GEN with 18 decimals. Deployments on this rollup are told
apart only by contract address.

The faucet sends native GEN and reads native balances. It calls no consensus contract, so the
only thing that changes is the **network name**:

```dotenv
NEXT_PUBLIC_CHAIN_NAME="GenLayer Bradbury Phase 3"
```

Everything else stays as it is: `NEXT_PUBLIC_CHAIN_ID`, `NEXT_PUBLIC_RPC_URL`, `RPC_URL`,
`NEXT_PUBLIC_EXPLORER_URL`, `FAUCET_PRIVATE_KEY`, the Redis credentials and keys (claim history
carries over, as decided on 2026-10-18), claim amounts and eligibility. `NEXT_PUBLIC_*` values
are embedded at build time, so the name change needs a redeploy.

Checked with `git grep` on 2026-11-25: no source file under `src/`, `public/` or `tests/`
names a phase or holds a consensus address. The only addresses in the repository are the
expected faucet wallet and, in the Phase 2 reference, the Phase 2 Staking address and the L1
GEN token.

## Chain identity (unchanged)

Observed on 2026-11-25 at 14:44 UTC, block 706183. Both hosts are the same chain:

| RPC | Chain ID | Genesis hash |
| --- | --- | --- |
| `https://rpc-genlayer-chain-testnet-cfn8m3xc6l.t.conduit.xyz` | `4221` | `0x17d89764d4f4f963158fc4c5e8f2cb670c2837740b35f37081c12860c3df97e4` |
| `https://rpc.testnet-chain.genlayer.com` | `4221` | `0x17d89764d4f4f963158fc4c5e8f2cb670c2837740b35f37081c12860c3df97e4` |

Because the rollup is the same, wallets need no RPC or explorer edit for this migration, and
balances are the same balances. The address derived from
Vercel Production's `FAUCET_PRIVATE_KEY` is `0xdF1fEa8d3aB0f923Ab0B08730457861644F894Cf`
(checked 2026-11-26; it held 19,988,400 GEN, the same figure `/api/stats` reports as
`faucetBalance`). `0x08E9F4723CF5A27866bB11eD2C41162e05206777`, named here before as the
expected faucet wallet, is not the key the deployment uses.

## Deployment facts

- Source of truth: `genlayerlabs/genlayer-networks`, folder `bradbury-phase-3/` (`README.md`,
  `testnet_deployments.json`, `abi/`), read through authenticated `gh api`.
- Staking: `0xcE16862EAf10B97A0619BeBb662991fb4a52e346`. Not a faucet dependency; for
  optional operational reads only:

```bash
cast call 0xcE16862EAf10B97A0619BeBb662991fb4a52e346 'epoch()(uint256)' \
  --rpc-url https://rpc.testnet-chain.genlayer.com
```

  At block 706183 `epoch()` was `2` and `validatorMinStake()` was 42,000 GEN. Epochs after
  epoch 0 last 1 day. These are observations: read again for current status.

## Validator stake and the faucet

Joining Phase 3 as a validator needs 42,000 GEN. A claim is 100 GEN per wallet and per GitHub
account every 7 days, and a wallet holding more than 1,000 GEN cannot claim, so the faucet
cannot fund a validator. The validator grant was removed on 2026-11-25. How validators get
their stake is a decision outside this repository; do not change amounts or add a grant here
unless requested.

## Clarke (2026-11-26): one name for both

Clarke (consensus `v0.6.1`, genesis block `713692`) is a further consensus deployment on the
same rollup, running **alongside** Phase 3. GEN balances on chain `4221` serve both, so the
faucet now names the chain, not a deployment:

```dotenv
NEXT_PUBLIC_CHAIN_NAME="GenLayer Testnet"
```

The value is also the `chainName` sent to `wallet_addEthereumChain` and the "Add … to Wallet"
button, so it stays short; the README says which deployments it serves. Set on Vercel
Production and redeployed on 2026-11-26; the live page shows "GenLayer Testnet".

The page names the deployments the chain serves from `src/lib/networks.ts` (subtitle,
metadata and the "One GEN balance, both testnets" card with network pages, explorers and
setup docs). Edit that list when a deployment on the chain starts or retires. Claim limits
are per wallet, GitHub account and IP and know nothing of deployments, so Clarke needs no
limit, marker or wallet change: one claim funds a wallet on both.

Each deployment's GenLayer explorer (`explorer` in `src/lib/networks.ts`) is linked from that
card: `https://scan.bradbury.genlayer.com` and `https://scan.clarke.genlayer.com` (same app,
same `/tx/<hash>` and `/address/<addr>` routes; Clarke's added 2026-12-11). Claim success
links stay on the chain explorer (`NEXT_PUBLIC_EXPLORER_URL`), because a faucet payout is a
rollup transfer, not a GenLayer transaction.
