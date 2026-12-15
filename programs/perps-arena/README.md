# Perps Arena

The app discovers the Arena network through signed lobby status. The gateway checks every mutation against `PERPS_ARENA_NETWORK` and keeps a separate Durable Object for each profile. PerPal's trading cluster is independent. Both profiles support paper games only.

The Worker accepts actions, samples Phoenix and computes both scores. It stores private snapshots in a durable queue and sends a salted, ordered digest to a reusable [MagicBlock private session](https://docs.magicblock.gg/pages/private-ephemeral-rollups-pers/how-to-guide/quickstart). A result shows confirmation only after the Worker reads back the expected sequence and digest. A failed write remains pending and a retry uses the same sequence and digest. The program authenticates the recorder and enforces ordering. It cannot independently validate the marks, replay a match, control tokens or pay out a stake. An operator with Worker access can see the game inputs.

## Deployment

1. Select the intended profile in `profiles.json`. The mainnet program is deliberately unset. Set its public ID only for a separately approved deployment. Keep the deployer, program and recorder keys in a network-specific private directory outside the checkout. Use fresh identities for each network.
2. Install this directory's pinned deployment dependencies with `npm ci --ignore-scripts`. Run `node build.mjs devnet "$ARENA_DIR/artifacts"` from this directory. Select a [v3-capable Solana compiler](https://solana.com/upgrades/sbpfv3-programs) through `CARGO_BUILD_SBF`. The executable must use the same program ID as the deployment key.
3. Publish `perps_arena.so` with the selected profile's RPC, `program.json` and `deployer.json`. Verify the executable, upgrade authority and bytes on the selected cluster before provisioning. Never send the deployer or upgrade authority to Cloudflare.
4. Run `node provision.mjs devnet "$ARENA_DIR"` for the selected profile. This verifies TEE integrity, authenticates the separate recorder, checks genesis and initializes a delegated private PDA if needed. Run the same command before token expiry with the same recorder to refresh access. Keep the resulting `binding.json` private.
5. In the existing gateway environment, use Worker secret storage for the matching `PERPS_ARENA_DEVNET_SESSION` or `PERPS_ARENA_MAINNET_SESSION`. This file contains the recorder key and a TEE token. Do not publish it in application config or logs. A new recorder needs a new session and a reconciled checkpoint.
6. Drain current games before switching `PERPS_ARENA_NETWORK` in the gateway and redeploying. Retain the previous session for pending records. The gateway environment name and `SOLANA_CLUSTER` stay unchanged. Switching back resumes the original network's isolated storage.

## Release checks

Verify two-device play with current Phoenix marks, stale feed handling, recovery after both clients leave, explicit forfeit, ties, fresh rematch IDs and a confirmed PER digest. Check that an unauthorised wallet cannot read the session. A network switch alone never enables escrow, wallet charges or payouts.
