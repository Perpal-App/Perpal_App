# Perpal

**[Perps Arena](docs/MAGICBLOCK_BLITZ_V11.md)** is our submission for **MagicBlock’s Solana Blitz v11**. Two players compete in a one-minute BTC trading game on Solana devnet.

Perpal is a self-custody finance app for managing your savings, learning about markets, and trading. The Android app supports Solana Mobile Seeker.

**Live on Solana mainnet** · **Perps Arena on Solana devnet** · [Perpal system status](https://status.perpal.xyz/)

**Source version** `0.1.3` · **App ID** `com.perpal.app`

## What you can do

| Feature | What it does |
| --- | --- |
| **Home and search** | Follow market news and economic events. Search for tokens by name, symbol, or mint. |
| **Token profiles** | Open a social-style profile with a price chart cover, token logo, bio, social links, and a copyable mint address. Check price, liquidity, pool age, holder concentration, and recent trading activity where data is available. |
| **Swaps** | Swap supported Solana tokens through Jupiter. Review the output, minimum received, and network costs before approving. |
| **Perps** | Browse Phoenix markets and review an order with its collateral, leverage, and risk. Manage open orders, positions, and take-profit or stop-loss triggers. |
| **Perps Arena** | Challenge another player to a one-minute BTC duel. Both players stake test USDC on devnet and trade with virtual funds. The higher PnL wins both stakes. |
| **Portfolio** | See wallet assets, Phoenix positions, and account activity. The weekly digest shows balance changes, money in and out, and realized perps results for the data it can verify. |
| **Price alerts** | Set a target above or below the current price. The gateway checks for crossings and can send a push notification when permission is enabled. |

On Android, use **Connect wallet** and approve the sign-in message in your Solana wallet. Google and X sign-in create or restore a Privy embedded wallet. Use **+ → Receive** to find your address. Perps use USDC as collateral and SOL for network fees and account setup.

## Screenshots

<p align="center">
  <img width="160" alt="Token profile with CoinGecko market data" src="https://github.com/user-attachments/assets/24e7aaf4-33c1-4849-acfa-3f52ab7e98bb" />
  <img width="160" alt="Global search for tokens and markets" src="https://github.com/user-attachments/assets/f703f630-6410-4bc1-ae8f-3b205c0db13f" />
  <img width="160" alt="Swap preview with CoinGecko token insights" src="https://github.com/user-attachments/assets/af0e2b85-b58f-4c86-bb7b-7b0033b3f8fd" />
  <img width="160" alt="Price alerts and push notifications" src="https://github.com/user-attachments/assets/b8031474-461e-4638-8923-4d582e2ccff5" />
</p>

<p align="center">
  <img width="160" alt="Weekly Portfolio Digest" src="https://github.com/user-attachments/assets/f5f47742-e6bb-45ae-8002-41faf1f8406b" />
  <img width="160" alt="Home with market news, events, and perps" src="https://github.com/user-attachments/assets/fd955492-b193-41bd-b0b2-f8df73a75a72" />
  <img width="160" alt="Phoenix perps trading and leverage controls" src="https://github.com/user-attachments/assets/29d9a0ab-dbf9-46e7-9abb-f88983e095f4" />
</p>

## What we built since 1 December 2026

Perpal was an existing app before December. This update brought the following changes.

- **Token research and discovery.** Added social-style token profiles, global search, trending Solana tokens, and token research inside the swap flow. Expanded Market Briefing with CoinGecko news and economic events. Added watchlists and push price alerts driven by timestamped CoinGecko prices.
- **Solana Mobile and wallet flows.** Moved Android onto the official Solana Mobile Expo Web3.js Wallet scaffold and added Sign In With Solana through Mobile Wallet Adapter. Simplified onboarding and wallet actions around one main wallet and removed legacy Umbra flows.
- **Phoenix trading on mainnet.** Added live markets and order book depth, order and position history, and editable take-profit and stop-loss triggers. Improved price recovery on slow connections and kept the trade draft intact while the ticket refreshes its quote.
- **Perps Arena for Solana Blitz v11.** Added quick matches, private rooms, and head-to-head BTC rounds using live Phoenix prices. MagicBlock handles private picks and scoring. Solana devnet handles stakes, payouts, and refunds.
- **Portfolio and transfers.** Added a reconciled weekly digest for holdings, wallet activity, and realized perps results. Phoenix withdrawals verify the wallet credit on-chain, and confirmed transfers, swaps, and trades trigger Portfolio refreshes.
- **App design and interactions.** Refreshed Home, Markets, Portfolio, and Profile with a light theme, cat avatars, 3D icons, and quick-action cards. Improved layout on smaller phones and used a loader during order preparation so Buy and Sell labels stay stable.
- **Transaction reliability and performance.** Batched swap and withdrawal preparation reads, added a fallback RPC for stalled unsigned swap simulations, and added gateway request deadlines, replay protection, and idempotent submissions. The app revalidates quotes and transactions before signing.

## How MagicBlock is used in Perps Arena

**[Solana Blitz v11 submission](docs/MAGICBLOCK_BLITZ_V11.md)** · Match walkthrough, scoring example, MagicBlock integration, and devnet program

Open **Perps Arena** from the Home banner or **+ → Perps Arena**. Use the same wallet you use in Perpal. You’ll need Circle test USDC for the stake and devnet SOL for fees and account setup. Arena trades are simulated. Your mainnet wallet balance and Phoenix positions stay separate. [Arena screen](src/features/perps-arena/screens/PerpsArenaScreen.tsx) · [Program and deployment guide](programs/perps-arena/README.md)

### Quick match and private rooms

Choose **Quick match** for 1, 2, 5, or 10 test USDC. The private lobby pairs you with the longest-waiting player at the same stake. To play a friend, create a **Private room** with a custom stake of at least 1 test USDC and share the eight-character code. Both players approve the same amount before Solana locks their stakes in escrow. Changing the amount resets both approvals. [Match picker](src/features/perps-arena/components/MatchPicker.tsx) · [Private lobby](programs/perps-arena/src/lobby.rs)

### One-minute BTC duel

| Time | What happens |
| --- | --- |
| First 25 seconds | Each player starts with $1,000 in virtual funds and chooses a margin amount and leverage from 1× to 50×. |
| Next 5 seconds | Lock in **Long** or **Short** once. Your opponent can’t see your pick during setup. A missed pick scores zero. |
| Final 30 seconds | The chart appears at zero. Both accepted picks open at the same first eligible Phoenix BTC price. Watch both players’ live profit and loss (PnL) until time runs out. |

The gateway relays Phoenix prices to MagicBlock’s Private Ephemeral Rollup (PER). The program enforces the clock, locks each pick, and calculates both scores. A position stays open until liquidation or the end of the round. [Round rules](src/integrations/perps-arena/game.ts) · [Phoenix feed](workers/gateway/src/arenaPhoenix.ts) · [Scoring program](programs/perps-arena/src/score.rs)

```mermaid
flowchart LR
  Players["Both wallets"] -->|"Equal stakes"| Escrow["Solana devnet escrow"]
  Players -->|"Signed picks"| Gateway["Perpal Worker"]
  Phoenix["Phoenix BTC prices"] --> Gateway
  Gateway -->|"Picks and live prices"| PER["MagicBlock PER"]
  PER -->|"Final result via Magic Action"| Escrow
  Escrow -->|"Payout or refunds"| Players
```

### Results, rematches, and balances

The higher PnL wins both stakes. If both players finish in the red, a loss of `$3` beats a loss of `$8`. Ties and void rounds return each player’s stake. Choose **Settle now** or request a **Rematch**. Settlement starts automatically after 15 seconds if nobody responds. The previous round settles before either player approves a new stake. [Settlement controls](src/features/perps-arena/components/Settlement.tsx) · [Escrow program](programs/perps-arena/src/escrow.rs)

Open **Portfolio → History** or a notification to view a confirmed bet, payout, or refund on Solscan. To see test funds, turn on **Profile → Account → Show devnet balances**. **Portfolio → Assets** then shows devnet SOL and USDC separately. The setting is off by default and saved per wallet on this device. Test funds stay out of your portfolio total. [Arena history](src/integrations/perps-arena/history.ts) · [Devnet balances](src/features/portfolio/components/DevnetBalancesCard.tsx)

## How CoinGecko API is used

Perpal uses CoinGecko Pro for market data, price history and news, plus the API’s GeckoTerminal-powered on-chain data for Solana tokens and pools. The Expo app calls Perpal’s mainnet Cloudflare Worker. The Worker keeps `COINGECKO_API_KEY` in a secret binding, sends it in the `x-cg-pro-api-key` header, and validates the responses before returning data to the app. Shared reads use the Workers Cache API where appropriate, with deadlines on upstream requests. [Worker bindings](workers/gateway/wrangler.toml) · [API configuration](workers/gateway/src/env.ts) · [CoinGecko authentication](https://docs.coingecko.com/reference/authentication)

### Token profiles and charts

Open a social-style profile from a Solana mint to see its chart, bio, social links, copyable mint address, market snapshot, liquidity pools, and recent trade activity. The Worker looks up on-chain token and pool data by mint, uses historical prices for the chart, and enriches listed tokens with CoinGecko profile metadata. Holder count, concentration, and other fields appear when the data is available. [Profile screen](src/features/home/screens/TokenDetailsScreen.tsx) · [Token profile data](workers/gateway/src/swapTokenProfile.ts) · [Chart history](workers/gateway/src/goalHistoryHandler.ts)

```mermaid
flowchart LR
  Onchain["GeckoTerminal tokens, pools and trades"] --> Worker["Perpal Worker"]
  CoinGecko["CoinGecko metadata and prices"] --> Worker
  Worker --> Profile["Token profile and chart"]
```

### Global search and memecoin discovery

Search by token name, ticker, or mint. CoinGecko’s Solana meme category and GeckoTerminal’s trending pools supply candidates for the Memecoins tab. The Worker matches those candidates to Jupiter token entries by mint and screens them before returning the list. General token lookup and the default Trending and Top traded lists use Jupiter. Phoenix supplies the perps results displayed in the same search screen. [Search screen](src/features/home/screens/SearchScreen.tsx) · [Discovery pipeline](workers/gateway/src/swapTokenCatalogHandler.ts)

```mermaid
flowchart LR
  CoinGecko["CoinGecko categories and trending pools"] --> Worker["Perpal Worker"]
  Jupiter["Jupiter token lookup"] --> Worker
  Worker --> Search["Token search and Memecoins"]
```

### Swap insights

Open **Details** on a swap to see the token’s 30-day move, worst week, pool liquidity, and holder concentration where available. CoinGecko historical prices power the performance figures, while GeckoTerminal supplies pool and holder data. The same panel shows Jupiter’s quote, minimum received, and swap-back estimate. Perpal uses Solana RPC to verify mint and freeze authority when available. [Swap details](src/features/portfolio/components/BuyExitCheck.tsx) · [Token checks](src/features/portfolio/hooks/useSwapTokenChecks.ts)

```mermaid
flowchart LR
  CoinGecko["CoinGecko prices and GeckoTerminal data"] --> Details["Swap details"]
  Jupiter["Jupiter quote"] --> Details
  Solana["Solana RPC mint checks"] --> Details
```

### Spot watchlist

Bookmark tokens in search and check their latest USD price and 24-hour move on Home. Perpal stores the bookmark list on the device with MMKV. The app makes a signed request to the Worker for recent quotes. The Worker serves fresh samples from its price-alert state or fetches CoinGecko prices by coin ID or Solana mint. [Watchlist screen](src/features/price-alerts/SpotBookmarks.tsx) · [Bookmark storage](src/storage/marketBookmarks.ts) · [Spot price lookup](workers/gateway/src/priceAlertQuotes.ts)

```mermaid
flowchart LR
  Bookmarks["MMKV bookmarks"] --> Watchlist["Spot watchlist"]
  CoinGecko["CoinGecko spot prices"] --> Worker["Perpal Worker"]
  Worker --> Watchlist
```

### Price alerts and Android push

Set a USD target above or below the current token price. A Cloudflare Cron Trigger runs every minute. The Worker batches CoinGecko price reads and uses a SQLite-backed Durable Object to store targets, reject stale samples, and queue a notification when a fresh sample crosses a target. On Android, `expo-notifications` obtains the Expo push token after the user grants permission. The Worker sends through Expo Push Service, which hands delivery to Firebase Cloud Messaging (FCM). The Worker tracks push receipts and retires invalid device tokens. [Alert state and delivery](workers/gateway/src/priceAlertsState.ts) · [App push registration](src/integrations/price-alerts/push.ts) · [Expo and FCM](https://docs.expo.dev/push-notifications/overview/)

```mermaid
flowchart TD
  App["Perpal app"] -->|"Target and push registration"| Alerts["Scheduled Worker and Durable Object"]
  CoinGecko["CoinGecko timestamped prices"] --> Alerts
  Alerts -->|"Target crossed"| Expo["Expo Push Service"]
  Expo --> FCM["Firebase Cloud Messaging"]
  FCM --> App
```

### Market Briefing and token news

Market Briefing combines CoinGecko Pro crypto news with publisher feeds from CoinDesk, MarketWatch, and the Federal Reserve. The Worker adds available market data for coins mentioned in stories. Token profiles request a separate news feed scoped to the token’s CoinGecko coin ID. Perpal keeps the publisher name and article link so readers can open the original story. [Briefing aggregation](workers/gateway/src/marketBriefingHandler.ts) · [News market data](workers/gateway/src/newsTokenMarkets.ts) · [Token news](src/features/home/components/TokenProfileNews.tsx)

```mermaid
flowchart LR
  CoinGecko["CoinGecko news and coin data"] --> Worker["Perpal Worker"]
  Publishers["Publisher feeds"] --> Worker
  Worker --> News["Market Briefing and token news"]
```

### Economic events and the Bitcoin chart

The Events view shows upcoming and past U.S. releases beside Bitcoin’s historical price. The Worker gets release times and figures from FXMacroData and Bitcoin price history from CoinGecko. The app puts event markers on the price timeline to show what happened around each release. [Economic calendar](workers/gateway/src/marketBriefingHandler.ts) · [Events view](src/features/home/components/EventsPanel.tsx)

```mermaid
flowchart LR
  Calendar["FXMacroData releases"] --> Worker["Perpal Worker"]
  CoinGecko["CoinGecko Bitcoin history"] --> Worker
  Worker --> Events["Events timeline and price chart"]
```

### Weekly Portfolio Digest

The digest explains the past week’s wallet value changes, transfers, and realized Phoenix results where history is available. The Worker combines finalized wallet activity from Solana RPC with Phoenix trading records. It uses CoinGecko market history for listed assets and GeckoTerminal candles for other covered Solana mints, choosing a recent USD price at or before each valuation time. If prices or ledger data are missing, the report marks its coverage as partial and leaves unverifiable totals blank. [Digest handler](workers/gateway/src/portfolioDigestHandler.ts) · [Historical valuations](workers/gateway/src/portfolioDigestPrices.ts) · [Reconciliation](workers/gateway/src/portfolioDigestReport.ts)

```mermaid
flowchart LR
  History["Solana wallet and Phoenix activity"] --> Worker["Perpal Worker reconciles the week"]
  CoinGecko["CoinGecko historical USD prices"] --> Worker
  Worker --> Digest["Weekly Portfolio Digest"]
```

[Powered by CoinGecko API](https://www.coingecko.com/en/api/) · [On-chain data provided by GeckoTerminal](https://www.geckoterminal.com/)

## How Solana Mobile is used

On Android, Perpal uses Mobile Wallet Adapter for Sign In With Solana and transaction approval in a compatible wallet, including Seed Vault Wallet on Seeker. [Mobile Wallet Adapter](https://docs.solanamobile.com/developers/mobile-wallet-adapter) · [Android wallet adapter](src/integrations/mwa/mobileWallet.android.ts)

Perpal’s Android project started from Solana Mobile CLI 0.6.0 and its official **Expo Web3.js Wallet** template, `gh:solana-mobile/templates/mobile/expo-web3js-wallet`. The original scaffold is recorded in commit `6aac72cf143a78815e0aedf52e1ff47873d05c4d`. Perpal retains Expo Router and `@solana/web3.js` and adds its own screens, wallet integration, and gateway. [Solana Mobile templates](https://github.com/solana-mobile/templates) · [Scaffold license](licenses/solana-mobile-scaffold.txt)

The scaffold command below pins the CLI to the recorded version.

```sh
npx solana-mobile@0.6.0 create perpal-seeker --template expo-web3js-wallet --pm npm --skip-install --skip-git
```

The current stack uses Expo SDK 57, React Native 0.86, TypeScript, and a Cloudflare Worker. [App dependencies](package.json) · [Gateway dependencies](workers/gateway/package.json)

## Attributions

| Used for | Source |
| --- | --- |
| Token research, prices, pools, and crypto news | [CoinGecko API](https://www.coingecko.com/en/api/) · [GeckoTerminal](https://www.geckoterminal.com/) |
| Perps markets, mark prices, trading accounts, and orders | [Phoenix Trade](https://docs.phoenix.trade/) · [Ellipsis Labs Rise SDK](https://github.com/Ellipsis-Labs/rise-public) |
| Arena matchmaking, private trade selections, scoring, and settlement | [MagicBlock Private Ephemeral Rollups](https://docs.magicblock.gg/pages/private-ephemeral-rollups-pers/how-to-guide/quickstart) · [Magic Actions](https://docs.magicblock.gg/pages/ephemeral-rollups-ers/magic-actions/implementation) · [Circle test USDC](https://developers.circle.com/stablecoins/usdc-contract-addresses) |
| Swap routing and quotes, token lookup, and current wallet valuations | [Jupiter](https://developers.jup.ag/) |
| Solana RPC and finalized wallet activity for the digest | [Helius](https://www.helius.dev/docs) · [Alchemy](https://www.alchemy.com/solana) for RPC |
| Gateway market-price feeds and historical benchmarks | [Pyth](https://docs.pyth.network/api-reference) |
| Crypto market sentiment | [Alternative.me Fear & Greed Index](https://alternative.me/crypto/fear-and-greed-index/) |
| Publisher feeds and the U.S. economic calendar | [CoinDesk](https://www.coindesk.com/) · [MarketWatch](https://www.marketwatch.com/) · [Federal Reserve](https://www.federalreserve.gov/newsevents/pressreleases/monetary.htm) · [FXMacroData](https://fxmacrodata.com/documentation/quickstart) |
| Mobile scaffold, Android wallet handoff, and Solana transactions | [Solana Mobile](https://docs.solanamobile.com/) · [Solana Web3.js](https://solana-foundation.github.io/solana-web3.js/) |
| Embedded wallet sign-in through Google or X | [Privy](https://docs.privy.io/) |
| App framework, navigation, and Android push delivery | [React Native](https://reactnative.dev/) · [Expo and EAS](https://docs.expo.dev/) · [Expo Router](https://docs.expo.dev/router/introduction/) · [Expo Push Service and FCM](https://docs.expo.dev/push-notifications/fcm-credentials/) |
| Data gateway, scheduled alerts, and request state | [Cloudflare Workers](https://developers.cloudflare.com/workers/) · [Durable Objects](https://developers.cloudflare.com/durable-objects/) |

The app bundles [Poppins](assets/fonts/poppins/OFL.txt) and [Inter](assets/fonts/inter/OFL.txt) under the SIL Open Font License. Fallback liquidity-pool marks are sourced from Raydium, Stonk.fun, and DexScreener as listed in the [gateway configuration](workers/gateway/wrangler.toml).

## Architecture

```mermaid
flowchart LR
  subgraph Device["Perpal mobile app"]
    Screens["Expo Router and feature screens"]
  Protocol["Wallet and transaction adapters"]
  Research["Token research, news, alerts, Portfolio Digest"]
    Storage["SecureStore and MMKV"]
    Screens --> Protocol
  Screens --> Research
    Protocol --> Storage
  end

  Wallet["Connected Solana wallet or Privy"]
  Gateway["Cloudflare Worker gateway"]
  State["Durable Objects for requests, alerts, and Arena recovery"]
  Phoenix["Phoenix REST and WebSocket"]
  Solana["Solana RPC via Helius and Alchemy"]
  Jupiter["Jupiter swap routes and valuations"]
  CoinGecko["CoinGecko Pro and GeckoTerminal data"]
  News["Publisher feeds and economic calendar"]
  Push["Expo Push Service"]

  Protocol <-->|"Wallet approval and signing"| Wallet
  Protocol <-->|"Live prices and trading account"| Phoenix
  Protocol <-->|"Signed API requests"| Gateway
  Research -->|"Feature data requests"| Gateway
  Gateway --> State
  Gateway --> Solana
  Gateway --> Jupiter
  Gateway -->|"Server-side Pro API key"| CoinGecko
  Gateway --> News
  Gateway <-->|"Perps history and Arena BTC feed"| Phoenix
  Gateway <-->|"Lobby, picks, and scores"| Arena["MagicBlock PER"]
  Arena -->|"Magic Action"| Escrow["Arena escrow on Solana devnet"]
  State -->|"Triggered price alerts"| Push
  Push --> Screens
```

The wallet signs Solana transactions. A separate device credential signs requests to the gateway. The Worker supplies research data and stores price-alert state, while Phoenix supplies the live mark price for the trade ticket. SecureStore holds device credentials and pending transaction records. MMKV holds small app state such as preferences, bookmarks, and notification history. [App entry point](app/_layout.tsx) · [Gateway entry point](workers/gateway/src/index.ts)

### From review to confirmation

```mermaid
sequenceDiagram
  actor User
  participant App as Perpal
  participant Wallet as Wallet signer
  participant Gateway as Gateway
  participant RPC as Solana RPC

  App->>Gateway: Fetch transaction data and preview checks
  User->>App: Review and approve the action
  App->>App: Validate the transaction against the approved action
  App->>Wallet: Request a signature
  Wallet-->>App: Return the signed transaction
  App->>App: Save the pending submission
  App->>Gateway: Submit with an idempotency key
  Gateway->>RPC: Broadcast the same signed bytes
  RPC-->>Gateway: Return the transaction signature
  App->>Gateway: Check the transaction status
  Gateway->>RPC: Read confirmation
  RPC-->>Gateway: Return the result
  Gateway-->>App: Return confirmation or failure
  App->>App: Reconcile balances, positions, and activity
```

The gateway limits RPC methods, checks signed requests for replay, and stores the result of each new write against its idempotency key. If a submission is interrupted, the app can resume checking the same transaction. Gateway responses provide a trace ID and a `Server-Timing` header for diagnosing delays. [RPC routing](workers/gateway/src/rpcDispatch.ts) · [Request authentication](workers/gateway/src/requestAuth.ts)

## Build from source

Use Node.js and npm with Android Studio for Android or Xcode for iOS. Wallet and push integrations require a native development or release build.

```sh
npm ci
cp .env.example .env.mainnet
```

Set the public Privy app and client IDs and `EXPO_PUBLIC_API_ORIGIN` in `.env.mainnet`. For Android wallet sign-in, set `EXPO_PUBLIC_MWA_IDENTITY_ORIGIN` to the HTTPS origin that serves the app’s Digital Asset Links statement. The production EAS profiles already set this origin to `https://wallet.perpal.xyz`. Keep provider credentials in Worker secrets. [Environment template](.env.example) · [App configuration](src/config/appConfig.ts)

```sh
npm run env:mainnet
npm run android
```

Use `npm run ios` for the iOS development build. Run `npm run typecheck` and `npm test` to check the app.

## Gateway deployment

The gateway deploys to Cloudflare as `perpal-gateway-mainnet`. Configure the mainnet bindings and the provider secrets for Helius, Alchemy, Jupiter, CoinGecko, and Pyth as needed. The Worker also runs a scheduled price-alert check. Android push delivery needs Firebase credentials in EAS and notification permission on the device. [Worker configuration](workers/gateway/wrangler.toml) · [Expo Android push setup](https://docs.expo.dev/push-notifications/fcm-credentials/)

Arena uses `PERPS_ARENA_NETWORK=devnet` independently of the app’s mainnet cluster. Provision the private lobby and recorder session before enabling funded matches. Keep `PERPS_ARENA_DEVNET_SESSION` in Worker secrets. [Arena deployment](programs/perps-arena/README.md#deployment)

```sh
npm --prefix workers/gateway ci
npm --prefix workers/gateway run typecheck
npm --prefix workers/gateway run deploy:mainnet
```

Check `GET /health` after deploying. Use `npm run smoke:gateway -- <https-rpc-url>` with the full signed RPC URL ending in `/v1/rpc`. Use `npm --prefix workers/gateway run tail:mainnet` to inspect request timing during a live check.

| Routes | Purpose |
| --- | --- |
| `/v1/rpc`, `/v1/rpc/public` | Signed Solana RPC and a separate public read allowlist |
| `/v1/swap/*` | Token search and research, quotes, and unsigned swap builds |
| `/v1/portfolio/digest` | Weekly wallet and Phoenix results |
| `/v1/perps-arena/lobby` | Signed matchmaking, stake approvals, match actions, and settlement status |
| `/v1/alerts/price` | Price targets, watchlist prices, and push device registration |
| `/v1/token-prices`, `/v1/market-briefing`, `/v1/goal-history` | Wallet valuation, news, economic events, and historical prices |
| `/v1/sentiment/fear-greed`, `/v1/markets*` | Market sentiment and Pyth market-data routes |

## App versions and updates

The user-facing version is set in app.config.ts and mirrored in package.json. Profile shows the version of the installed app. [App version](app.config.ts) · [Package version](package.json) · [Profile screen](src/features/account/screens/AccountScreen.tsx)

1. For a store release, bump the user-facing version in both files and keep the root package lock in sync.
2. Build with the appropriate EAS profile. EAS manages the Android `versionCode` remotely. The production profiles auto-increment it, so check the artifact has a higher code than the last published release. [EAS profiles](eas.json) · [Expo version management](https://docs.expo.dev/build-reference/app-versions/)
3. For a Seeker release, use the signed `production-apk` artifact. Keep package ID `com.perpal.app` and the existing release signing key. Upload the APK under **Releases → New Version** in the Solana Mobile Publisher Portal and fill out **What’s New**. [Solana Mobile update guide](https://docs.solanamobile.com/dapp-store/submit-an-update)

| EAS profile | Android artifact |
| --- | --- |
| `development` | Development client APK |
| `preview` | Standalone internal APK |
| `production` | Android App Bundle |
| `production-apk` | Release APK with production settings |

```sh
npx eas-cli@latest build --platform android --profile production-apk
```

Set the public environment variables for the selected EAS profile before building. EAS Update can deliver JavaScript and assets to builds with a matching runtime fingerprint. Native changes require a new build. Deploy the gateway separately from app releases. [Expo runtime versions](https://docs.expo.dev/eas-update/runtime-versions/)

Android preview builds read `GOOGLE_SERVICES_JSON` as a secret file in the EAS `preview` environment. The `GOOGLE_SERVICES_FILE` entry in the preview profile tells EAS CLI that the builder supplies this file. Keep the matching local `google-services.json` ignored by Git and excluded from the source upload. [Expo file variables](https://docs.expo.dev/eas/environment-variables/manage/#secrets-and-file-variables)

### Android wallet release checks

- Verify the signing certificate of the APK users install against the public [Digital Asset Links statement](https://wallet.perpal.xyz/.well-known/assetlinks.json). Use the release certificate for Solana Mobile and the Play app signing certificate for Play Store installs. Keep local debug certificates out of the production statement. [Phantom app identity guidance](https://docs.phantom.com/developer-powertools/domain-and-transaction-warnings#app-identity-verification-warning)
- Check a fresh install with Phantom and Solflare, then repeat with both apps already open. Cover approval, rejection, Back before approval, an expired review, and slow connectivity. Verify that one press creates one wallet request and that any failed or expired review returns control without a submission.
- For a persistent transaction simulation warning on a certificate-matched build, record the wallet version, operation, and redacted simulation result. Use Phantom’s official review channel if a locally verified transaction still triggers the warning. [Phantom transaction warning guidance](https://docs.phantom.com/developer-powertools/domain-and-transaction-warnings#transaction-simulation-warning)

## Repository layout

```text
app/                Expo Router routes and layouts
src/
  features/         Screens, hooks, and feature state
  integrations/     Wallet, Solana, Phoenix, and gateway clients
  domain/           Token amounts and portfolio calculations
  wallet/trading/   Wallet session and signing adapters
  storage/          SecureStore and MMKV adapters
  components/       Shared UI and motion
  theme/            Colors, typography, and motion tokens
workers/gateway/    Cloudflare Worker and scheduled alerts
programs/
  perps-arena/      Solana program for the private lobby, scoring, and devnet escrow
plugins/, patches/  Native build configuration and dependency patches
tests/              App and gateway tests
```

[Engineering guide](AGENTS.md)
