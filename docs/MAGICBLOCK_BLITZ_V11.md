# Perps Arena

**Perpal’s submission for MagicBlock Solana Blitz v11**

Perps Arena is a **one-minute PvP duel game** built around live Bitcoin prices. You and your opponent each get one trade at the same entry price. The higher PnL wins both stakes.

- **First 25 seconds** — Set your margin and leverage.
- **Next 5 seconds** — Lock in Long or Short.
- **Final 30 seconds** — Watch both scores change as Bitcoin’s price moves in real time.

[Try a match](#try-a-match) · [Blitz changes](https://github.com/Perpal-App/Perpal_App/pull/3) · [Program source](../programs/perps-arena/src/lib.rs) · [Solana Explorer](https://explorer.solana.com/address/4WPJdo2NoEQhctQarzJkN5cz1pXoP3pzNKZTTQVCjskH?cluster=devnet)

**Devnet program ID** `4WPJdo2NoEQhctQarzJkN5cz1pXoP3pzNKZTTQVCjskH`

**MagicBlock integration proof on Solscan** · [Devnet transaction 1](https://solscan.io/tx/KqZdCK1yWbJKSDgQWt8h4SgjxPvnGVKgMbxNKSdtqF5VZ1S3pG4ydoBURDP2EGmNm5fKi9JqAm3znmHTjuUTnc2?cluster=devnet) · [Devnet transaction 2](https://solscan.io/tx/3N7j8XNZ3WThr4Zws7kNWc3yVgEBEKif5nKR482R37sW2ZsrZb5ootkCuAW8Gq7of476xhjWwxSCWFsKcMM1gKZh?cluster=devnet)

## Screenshots

<!--
Upload each screenshot by dragging it into the GitHub Markdown editor.
Copy only the attachment URL from the generated text, then delete that text.
In the matching numbered cell below, replace URL_01, URL_02, etc. with the URL.
Remove the comment markers around that cell’s image line to display it.
Keep the same portrait crop for all 16 images. The width is set to 144 px.
-->

<table align="center">
  <tr>
    <td align="center" width="25%">
      <img width="144" alt="Perps Arena lobby with match options" src="https://github.com/user-attachments/assets/a9d19446-370e-48da-9b2b-55a0b528789d" /><br> -->
      01 · Arena lobby
    </td>
    <td align="center" width="25%">
       <img width="144" alt="Quick match pools by USDC stake" src="https://github.com/user-attachments/assets/76e0aade-65c3-45e6-aa35-15c161731e2b" /><br> -->
      02 · Quick match
    </td>
    <td align="center" width="25%">
    <img width="144" alt="Private room with a custom stake" src="https://github.com/user-attachments/assets/2a34d547-b674-4761-9714-e9e80ab4b7cd" /><br> -->
      03 · Create room
    </td>
    <td align="center" width="25%">
      <img width="144" alt="Entering an eight-character room code" src="https://github.com/user-attachments/assets/b343690b-19f6-4b3e-bd87-8d53f6bfb1a2" /><br> -->
      04 · Join room
    </td>
  </tr>
  <tr>
    <td align="center" width="25%">
      <img width="144" alt="Matched players and the prize pool" src="https://github.com/user-attachments/assets/940c0be9-a9d5-4557-8f79-9dbbd6bd0ed3" /><br> -->
      05 · Matched
    </td>
    <td align="center" width="25%">
      <img width="144" alt="Confirming the agreed USDC stake" src="https://github.com/user-attachments/assets/c3bb91eb-0b9c-41c2-9aed-624babd17aa4" /><br> -->
      06 · Trade Setup
    </td>
    <td align="center" width="25%">
      <img width="144" alt="Choosing a virtual margin amount" src="https://github.com/user-attachments/assets/8a8f6004-0fff-4cd0-a001-c8ea354ecff6" /><br> -->
      07 · Margin
    </td>
    <td align="center" width="25%">
      <img width="144" alt="Setting leverage for the BTC trade" src="https://github.com/user-attachments/assets/2f1f4a2f-eb5f-4e2b-9057-0d6edf770e3d" /><br> -->
      08 · Leverage
    </td>
  </tr>
  <tr>
    <td align="center" width="25%">
      <img width="144" alt="Choosing a direction in the five-second window" src="https://github.com/user-attachments/assets/d8035619-2b8f-4ca5-842b-c00e196b3c82" /><br> -->
      09 · Long or Short
    </td>
    <td align="center" width="25%">
       <img width="144" alt="Live BTC chart and both players’ PnL" src="https://github.com/user-attachments/assets/4053fe2a-c52c-4ebf-9789-2e9d11ad8b2b" /><br> -->
      10 · Live PnL
    </td>
  </tr>
  <tr>
    <td align="center" width="25%">
      <<img width="144" alt="Winning score and USDC payout" src="https://github.com/user-attachments/assets/724d88d3-2b97-4fd8-8238-fb50660cb1d6" /><br> -->
      11 · Win
    </td>
    <td align="center" width="25%">
      <img width="144" alt="Losing score and opponent’s final PnL" src="https://github.com/user-attachments/assets/c2614c59-4e31-477c-94f2-23c4b3e9dc4e" /><br> -->
      12 · Loss
    </td>
    <td align="center" width="25%">
       <img width="144" alt="Rematch and settlement options" src="https://github.com/user-attachments/assets/0925f9a6-8339-4725-afbb-c0441f8a8548" /><br> -->
      13 · Devnet Settings 
    </td>
    <td align="center" width="25%">
      <img width="144" alt="Confirmed Arena stake and payout in Portfolio history" src="https://github.com/user-attachments/assets/22414fbe-5bb5-4a85-bf91-a7b886b6fa98" /><br> -->
      14 · History 
    </td>
  </tr>
</table>

## What we built for Blitz

For the Play the Market theme, we used live Bitcoin prices from Phoenix to turn a question between friends into a one-minute game.

**If we both think Bitcoin will rise, does it matter how much we risk?**

- **Same starting point.** In the devnet demo, each player gets $1,000 in virtual funds, the same clock, and the same opening BTC price.
- **Different strategies.** Players choose their own position size, leverage, and direction. Each pick stays hidden from the opponent during setup.
- **A clear score.** Both players watch their profit and loss (PnL) change with each BTC price update. The higher final PnL wins.
- **A prize in the wallet.** Both players approve equal stakes in test USDC. Solana escrow pays the winner or refunds the players. Each transfer has a receipt.

**Devnet today.** Trades are simulated. Stakes and payouts use test USDC, and your mainnet funds stay untouched.

**Planned for mainnet.** Each player will use their own funds as margin and choose how much to commit and what leverage to use.

## One minute of play

The clock starts after both stakes are locked and the private board is ready. Matchmaking and settlement happen outside the minute.

```mermaid
flowchart LR
    Setup["25 seconds<br/>Set margin and leverage"] --> Pick["5 seconds<br/>Lock Long or Short"]
    Pick --> Live["30 seconds<br/>Watch BTC and both scores"]
    Live --> Result{"Final PnL"}
    Result -->|"Higher score"| Win["Winner gets both stakes"]
    Result -->|"Equal scores"| Tie["Both stakes returned"]
```

- **Setup.** Choose how much of the virtual balance to use and select 1× to 50× leverage. The last accepted settings lock when five seconds remain.
- **Pick.** A Long gains when BTC rises. A Short gains when it falls. The first accepted pick is final. Missing the window leaves that player at zero PnL.
- **Live round.** The chart appears at zero. Both accepted picks open on the first eligible Phoenix price at or after the start. The position stays locked until liquidation or the final price. A paper loss is capped at the selected margin.

### Same direction, different result

Suppose both players stake **1 test USDC** and choose Long. Bitcoin falls **0.1%** during the round.

| | Player A | Player B |
| --- | ---: | ---: |
| Virtual margin | $200 | $200 |
| Leverage | 5× | 2× |
| Position size | $1,000 | $400 |
| Final PnL | −$1.00 | −$0.40 |
| Payout | 0 test USDC | **2 test USDC** |

Player B wins by losing less. With 2× leverage, the same 0.1% drop costs B just 40 cents on paper. The payout includes B’s original stake, so B gains **1 test USDC** before separate SOL costs.

## How MagicBlock runs the match

Perpal delegates the lobby and each match board to a [MagicBlock Private Ephemeral Rollup (PER)](https://docs.magicblock.gg/pages/private-ephemeral-rollups-pers/how-to-guide/quickstart). The lobby matches players. The board holds the clock, picks, prices, and scores. The USDC vault stays on Solana devnet.

```mermaid
sequenceDiagram
    participant P as Both phones
    participant G as Perpal gateway
    participant S as Solana devnet
    participant M as MagicBlock PER
    participant F as Phoenix
    P->>G: Pick a stake or enter a room code
    G->>M: Match players in the private lobby
    M-->>G: Confirm the pair and stake
    G-->>P: Present the same stake terms
    P->>G: Return both wallet approvals
    G->>S: Lock both stakes and delegate the board
    G->>M: Open the round and set the start time
    P->>G: Sign one pick per player
    G->>M: Relay picks before the deadline
    loop Live round
        F-->>G: Stream BTC marks
        G->>M: Relay the eligible mark for each second
        M-->>G: Update both scores
        G-->>P: Show price and PnL
    end
    G->>M: Request settlement
    M->>S: Return the board and trigger a Magic Action
    S-->>G: Confirm payout or refunds
    G-->>P: Show the receipt and refreshed balances
```

### The Arena program

The [Rust and Anchor program](../programs/perps-arena/src/lib.rs) uses the [MagicBlock SDK](../programs/perps-arena/Cargo.toml). Each round has its own board, stake record, and token vault.

| Stage | Instructions | What the program enforces |
| --- | --- | --- |
| [Private lobby](../programs/perps-arena/src/lobby.rs) | `matchmake` | Pairs the oldest compatible search first. Private rooms use an invite code. A player can hold only one active seat. |
| [Funding](../programs/perps-arena/src/escrow.rs) | `lock_stakes`, `delegate_game` | Both wallets sign the same transaction. It locks equal amounts and delegates the board together. |
| [Trade selection](../programs/perps-arena/src/score.rs) | `open_round`, `place` | Sets a shared start time and accepts one signed pick per player during the five-second window. |
| [Scoring](../programs/perps-arena/src/score.rs) | `tick`, `expire_round` | Checks price order and timing, applies each accepted price to both players, and voids rounds that exceed the feed deadline. |
| [Settlement](../programs/perps-arena/src/actions.rs) | `commit_payout`, `payout_action` | Returns the result to Solana and schedules a [Magic Action](https://docs.magicblock.gg/pages/ephemeral-rollups-ers/magic-actions/implementation) to distribute the vault to the original accounts. |

### What the phone and gateway do

- **Phone.** The wallet approves the stake. A [device play key](../src/integrations/perps-arena/playKey.ts) signs the chosen move for that board, so the five-second pick needs no second wallet prompt.
- **Gateway.** The [Cloudflare Worker](../workers/gateway/src/perpsArenaState.ts) can see signed picks. It relays [Phoenix BTC marks](../workers/gateway/src/arenaPhoenix.ts) and tracks settlement if either phone disconnects. The program relies on the gateway for the price source and delivery.
- **Privacy.** Opponents see live PnL and may infer exposure from score changes. The rollup has no authority to spend the stakes.

## When a round ends

- **Normal finish.** Choose **Settle now** or request a **Rematch**. After 15 seconds, settlement starts automatically. A rematch needs fresh approval after the previous payout or refund confirms.
- **Disconnect.** A locked position continues. Only a signed forfeit gives the opponent an early win.
- **Tie or void.** Each player gets their stake back. Network fees and account rent are separate from the USDC refund.
- **Delayed payout.** The [gateway checks for an existing receipt](../workers/gateway/src/arenaPayout.ts) before retrying. The Magic Action and fallback `payout` consume the same stake record, so only one can pay. [Timeout and recovery rules](../programs/perps-arena/README.md#recovery)

## Try a match

1. Use the **Perpal 0.1.3 Android preview** on two devices with different wallets. [Build from source](../README.md#build-from-source) · [Android build profiles](../README.md#app-versions-and-updates)
2. For a 1 USDC match, give each wallet at least 1 [Circle test USDC](https://faucet.circle.com/) and 0.015 [devnet SOL](https://faucet.solana.com/) to cover either player’s setup reserve. Choose **Solana Devnet** in Circle’s faucet.
3. Turn on **Profile → Account → Show devnet balances** to check **Portfolio → Assets**. This only changes what you see. Regular transfers, swaps, and perps still use mainnet funds.
4. Open **Home → Perps Arena** or **+ → Perps Arena**. Create a **Private room** on one device and join with the eight-character code on the other. **Quick match** also offers 1, 2, 5, and 10 test USDC pools.
5. Approve the same stake on both devices. Pick opposite sides with equal margin and leverage to see how the same BTC move changes both scores.
6. Open **Portfolio → History** and select **View on Solscan** on the bet and final result. Check the devnet transfers against the payout shown in Arena.

[Perpal](https://perpal.xyz/) · [Source repository](https://github.com/Perpal-App/Perpal_App) · [Program setup and recovery](../programs/perps-arena/README.md)
