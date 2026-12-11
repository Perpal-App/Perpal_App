# Perpal

Perpal is a self-custody finance app for managing your savings, learning about markets, and trading. The Android app supports Solana Mobile Seeker.

**Live on Solana mainnet** · [Perpal system status](https://status.perpal.xyz/)

**Source version** `0.1.2` · **App ID** `com.perpal.app`

## What you can do

| Feature | What it does |
| --- | --- |
| **Home and search** | Follow market news and economic events. Search for tokens by name, symbol, or mint. |
| **Token profiles** | Open a social-style profile with a price chart cover, token logo, bio, social links, and a copyable mint address. Check price, liquidity, pool age, holder concentration, and recent trading activity where data is available. |
| **Swaps** | Swap supported Solana tokens through Jupiter. Review the output, minimum received, and network costs before approving. |
| **Perps** | Browse Phoenix markets and review an order with its collateral, leverage, and risk. Manage open orders, positions, and take-profit or stop-loss triggers. |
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
- **Portfolio and transfers.** Added a reconciled weekly digest for holdings, wallet activity, and realized perps results. Phoenix withdrawals verify the wallet credit on-chain, and confirmed transfers, swaps, and trades trigger Portfolio refreshes.
- **App design and interactions.** Refreshed Home, Markets, Portfolio, and Profile with a light theme, cat avatars, 3D icons, and quick-action cards. Improved layout on smaller phones and used a loader during order preparation so Buy and Sell labels stay stable.
- **Transaction reliability and performance.** Batched swap and withdrawal preparation reads, added a fallback RPC for stalled unsigned swap simulations, and added gateway request deadlines, replay protection, and idempotent submissions. The app revalidates quotes and transactions before signing.

## How CoinGecko API is used

- **Token research and swap details** use CoinGecko market and profile data and GeckoTerminal on-chain data for Solana discovery, liquidity pools, recent trades, and holder data where coverage is available. [Token catalog and context](workers/gateway/src/swapTokenCatalogHandler.ts)
- **Price alerts and charts** use CoinGecko spot prices to evaluate target crossings and historical prices for charts. The weekly Portfolio Digest uses historical USD prices to value wallet activity. [Alert prices](workers/gateway/src/priceAlertQuotes.ts) · [Chart history](workers/gateway/src/goalHistoryHandler.ts) · [Digest prices](workers/gateway/src/portfolioDigestPrices.ts)
- **Market Briefing** includes CoinGecko crypto news alongside publisher feeds and the economic calendar. [Market Briefing handler](workers/gateway/src/marketBriefingHandler.ts)

The mobile app requests data through Perpal’s Cloudflare Worker gateway. On mainnet, the Worker calls CoinGecko Pro with the `x-cg-pro-api-key` header, using the `COINGECKO_API_KEY` Worker secret. The Expo build receives only the gateway URL and returned data. The gateway caches eligible discovery, history, and briefing responses and applies deadlines to upstream requests. [Worker bindings](workers/gateway/wrangler.toml) · [API configuration](workers/gateway/src/env.ts) · [CoinGecko authentication](https://docs.coingecko.com/reference/authentication)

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
  State["Durable Objects for request state and alerts"]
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
  Gateway -->|"Perps history for the digest"| Phoenix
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
plugins/, patches/  Native build configuration and dependency patches
tests/              App and gateway tests
```

[Engineering guide](AGENTS.md)
