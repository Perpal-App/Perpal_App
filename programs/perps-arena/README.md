# Perps Arena

The app discovers the Arena network through signed lobby status. The gateway checks every mutation against `PERPS_ARENA_NETWORK` and keeps a separate Durable Object for each profile. PerPal's trading cluster is independent. Funded play is enabled only on devnet with [Circle test USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses). No real Phoenix orders are placed.

## Round lifecycle

New rounds use BTC-PERP. The private board sets a common start 30 seconds ahead. Players have 25 seconds to save margin and leverage. The gateway freezes each player's last accepted settings for the final five seconds. Tapping Long or Short signs that player's opening order once. PER admits these orders only in those five seconds and locks the first accepted pick. The signed start flag (bit 5) binds the pick to the first live mark. A missed pick leaves the player flat for the entire round with zero PnL.

At zero the 30-second scoring clock runs even if both phones are offline. Both accepted picks fill together on the first eligible Phoenix observation at or after the start. A missing first second stays empty. The phones reveal the live price line at zero and show opening status until PER confirms the entry price. Warm-up prices never fill orders. Each client receives both signed paper PnLs from the same board state. Opponent order details stay private, though changes in PnL can reveal exposure.

1. Pair players at an equal stake of at least 1 test USDC. Custom rooms allow revised terms. A revision discards outstanding approvals. Both devices reconstruct, simulate and partially sign the same short-lived transaction. Until both signatures arrive, neither player is charged.
2. Solana locks both stakes in a match-specific SPL vault and delegates the separate game board in that transaction. The host advances rent and fees, capped at 0.015 devnet SOL. The guest reimburses half on success. Each device authorizes its play key only for this board. The recorder cannot withdraw from either wallet.
3. The [private rollup](https://docs.magicblock.gg/pages/private-ephemeral-rollups-pers/how-to-guide/quickstart) enforces price order, clock bounds and one signed Long or Short pick per player. Each player starts with $1,000 in paper equity. The play key signs the chosen isolated paper margin in microdollars and integer leverage from 1× to 50×. Losses stop at that margin. The position stays locked until liquidation or the final mark. Manual closing, reversing and re-entry are disabled. At 30 seconds the higher signed PnL wins, including the smaller loss when both lose. A flat player scores zero. Equal PnL draws.
4. The PER commits and undelegates the board. A Durable Object alarm drives settlement even with both phones offline. Settle now or two rematch votes end the 15-second wait early. Each rematch uses a new board, pot and approvals after both players see the prior payment. Only the TEE session and device keys are reused.
5. A single-use base-layer payout sends the pot to the winner or refunds both players for a tie or void. The Worker checks the program event, pot closure and token balance changes. Each player's available balances must be read at or after the receipt slot before the result is marked paid. Reported cost is the shared advance less returned reserves, before any separate rent rebate.

## Recovery

- A disconnect preserves the position. Only a signed forfeit awards the opponent an early win. Both the gateway and PER reject legacy trade packets, including next-mark orders. The Worker attests the first eligible mark per second and can see inputs. The program cannot independently authenticate Phoenix or guarantee timely relay delivery.
- Missing seconds remain empty. The board permits a jump over up to six missing marks and gives the next expected mark nine seconds for delivery. The closing mark must be observed at or after second 30. A game that cannot open within 30 seconds or continue within these bounds is void and the stakes are refunded.
- A committed result takes precedence. With no committed result after 180 seconds from funding, a permissionless refund can win a race with a late commit. Board rent can remain delegated in this case. A delayed payout alone cannot reverse a returned result.
- Anyone can submit the prescribed payout after the result window. A successful settlement reimburses 5,000 lamports to its payer. Failures can still cost the recorder SOL. Restore a closed destination token account at the original associated address before retrying. Never redirect payments.
- The original digest journal remains for old objects. Funded matches use the private board as the score source. Refresh the recorder's attested token before expiry. Keep its fee balance isolated from the upgrade authority.

## Deployment

1. Select the intended profile in `profiles.json`. The mainnet program is deliberately unset. Set its public ID only for a separately approved deployment. Keep the deployer, program and recorder keys in a network-specific private directory outside the checkout. Use fresh identities for each network.
2. Install this directory's pinned deployment dependencies with `npm ci --ignore-scripts`. Run `node build.mjs devnet "$ARENA_DIR/artifacts"` from this directory. Select a [v3-capable Solana compiler](https://solana.com/upgrades/sbpfv3-programs) through `CARGO_BUILD_SBF`. The executable must use the same program ID as the deployment key.
3. Publish `perps_arena.so` with the selected profile's RPC, `program.json` and `deployer.json`. Verify the executable, upgrade authority and bytes on the selected cluster before provisioning. Never send the deployer or upgrade authority to Cloudflare.
4. Run `node provision.mjs devnet "$ARENA_DIR"` for the selected profile. This verifies TEE integrity, authenticates the separate recorder, checks genesis and initializes a delegated private PDA if needed. Run the same command before token expiry with the same recorder to refresh access. Keep the resulting `binding.json` private.
5. In the existing gateway environment, use Worker secret storage for the matching `PERPS_ARENA_DEVNET_SESSION` or `PERPS_ARENA_MAINNET_SESSION`. This file contains the recorder key and a TEE token. Do not publish it in application config or logs. A new recorder needs a new session and a reconciled checkpoint.
6. The Worker uses the gateway's existing Helius or Alchemy bindings with the [Helius devnet](https://www.helius.dev/docs/api-reference/endpoints) and [Alchemy devnet](https://www.alchemy.com/rpc/solana-devnet) endpoints in the devnet profile. The app independently verifies the cluster and simulation with its public devnet RPC. No provider key is embedded in the app.
7. Drain games before switching networks. Keep old bindings for unfinished records. The shared gateway environment and `SOLANA_CLUSTER` stay unchanged. Mainnet stake support requires provisioning, explicit client and Worker enablement, independent program review and revalidation of fees, privacy and recovery.

## Release checks

Verify two-device play with current Phoenix marks, offline settlement, stale feed handling, explicit forfeit, ties, fresh rematch IDs, late commits and closed payout accounts. Check that an unauthorized wallet cannot read the private session. A network switch alone cannot enable mainnet stakes.
