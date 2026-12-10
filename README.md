# Perpal

Perpal is a self-custody app for researching Solana tokens, swapping through Jupiter, trading perpetuals on Phoenix, and understanding what moved your portfolio. Trading and transfers run on Solana mainnet.

The app uses Expo SDK 57, React Native 0.86, Expo Router, and Reanimated 4. Android and iOS use the identifier `com.perpal.app`. Native integrations require an installed development or release build.

[Download the Android preview APK](https://expo.dev/artifacts/eas/TauCQ56w8_OIuu_RfTEyupp8TwSNb6SDaV4iQGaIg3A.apk)

## Try Perpal

1. On Android, tap **Connect wallet** and approve the sign-in message in your Solana wallet. Perpal opens to **Let’s go** after the wallet returns control. An unfunded wallet can complete sign-in.
2. Search by token name, symbol, or Solana mint. Open a token profile to inspect its chart, liquidity, and token checks. **Trade** opens Swap with that token selected.
3. Open **+ → Price alerts** to set a price target, or tap the analysis icon in **Portfolio** to see seven-day performance.
4. To fund a trade, use **+ → Receive** to copy or share your address. Use USDC for collateral and SOL for network fees and any account rent.

## Seeker and CoinGecko

### Solana Mobile scaffold

The Seeker branch was generated from Solana Mobile CLI 0.6.0’s official **Expo Web3.js Wallet** template, `gh:solana-mobile/templates/mobile/expo-web3js-wallet`. The original scaffold is recorded in commit `6aac72cf143a78815e0aedf52e1ff47873d05c4d`.

```sh
npx solana-mobile@latest create perpal-seeker --template expo-web3js-wallet --pm npm --skip-install --skip-git
```

Perpal retains Expo Router and `@solana/web3.js` from the template and supplies the app screens, crypto initialization, native configuration, and gateway. Android wallet connections use the official Mobile Wallet Adapter SDK directly. [Template](https://solana.com/developers/templates/expo-web3js-wallet) · [Scaffold license](licenses/solana-mobile-scaffold.txt)

### Wallet sign-in

**Connect wallet** requests a Sign In With Solana signature through Mobile Wallet Adapter. Perpal verifies the signature against the selected account, its configured origin, Solana mainnet, and a short-lived challenge. Wallets using the MWA message-signing compatibility path can show two prompts. Signing the message costs no network fee.

That same external account signs each approved swap, send, or Phoenix transaction. Google and X sign-in use a Privy embedded wallet. Each transaction requires its own approval. [Android wallet adapter](src/integrations/mwa/mobileWallet.android.ts)

### Android wallet identity

The EAS profiles set `EXPO_PUBLIC_MWA_IDENTITY_ORIGIN` to `https://wallet.perpal.xyz`. Set the same value in local `.env.mainnet`. MWA uses it for the app identity and sign-in message. `EXPO_PUBLIC_API_ORIGIN` separately configures the gateway. External-wallet users reconnect once if the wallet identity origin changes.

In Vercel, add the wallet subdomain to the landing project as a serving domain and apply the DNS record Vercel provides. Deploy `public/.well-known/assetlinks.json` and `public/perpal-icon.png` from that project. Both URLs must return HTTPS 200 directly. The asset-links statement associates `com.perpal.app` with the SHA-256 certificates of distributed APKs, including the distribution’s signing certificate if it re-signs the app. Check the identity, icon, and signed message using a fresh connection on the distributed APK. [Asset links](https://wallet.perpal.xyz/.well-known/assetlinks.json) · [App icon](https://wallet.perpal.xyz/perpal-icon.png) · [MWA identity verification](https://github.com/solana-mobile/mobile-wallet-adapter/blob/main/spec/spec.md#dapp-identity-verification) · [Vercel custom domains](https://vercel.com/docs/domains/working-with-domains/add-a-domain)

### How CoinGecko powers Perpal

| Feature | CoinGecko data |
| --- | --- |
| **Token discovery** | Solana token metadata, categories, and trending pools help users find a token by name, symbol, or mint. |
| **Token profiles** | USD prices and history, liquidity and pool age, holder concentration, mint and freeze authority, recent buys and sells in the deepest pool, and related news where available. Profiles also show available website and social links. |
| **Swap** | Token research and risk context load alongside the form. Jupiter supplies executable quotes and swap-back estimates. |
| **Portfolio Digest** | Historical USD prices for SOL, USDC, and supported tokens at the report cutoffs and around transfers, fees, and account rent. Helius supplies finalized wallet activity. Phoenix supplies trading equity, collateral history, and closed-position results. |
| **Price alerts** | Spot prices drive above- and below-target checks independently of the app. |
| **Market briefing** | Crypto news and historical prices for the Events timeline, alongside the U.S. economic calendar and feeds from CoinDesk, MarketWatch, and the Federal Reserve. |

**Portfolio Digest** is part of the Long Tail Seeker work since December 1, 2026. It shows seven-day balance change, external deposits and withdrawals, contributors to performance, and the realized result from closed Phoenix positions. It reconciles internal collateral transfers before reporting combined spot and perps performance and labels the coverage it could verify. [Digest implementation](workers/gateway/src/portfolioDigestHandler.ts)

The app credits the data sources where it uses them. The gateway calls CoinGecko with `COINGECKO_API_KEY` stored as a Cloudflare Worker secret. Keep it out of Expo, EAS, the APK, and committed files. [CoinGecko API](https://www.coingecko.com/en/api/) · [GeckoTerminal](https://www.geckoterminal.com/)

## Screens

| Screen | What you can do |
| --- | --- |
| **Onboarding and sign-in** | Connect a wallet on Android or continue with Google or X. |
| **Home** | Search across the app, open notifications, and browse Fear & Greed, market movers, news, and major U.S. events. |
| **Search and token profiles** | Search by name, symbol, or mint, inspect token details, bookmark assets, set alerts, and open Swap. |
| **Markets and market details** | Browse Phoenix markets, inspect prices, candles, depth, trades, liquidations and funding, and manage orders and positions. |
| **Portfolio and Analysis** | View wallet assets, Phoenix equity, positions, open orders, allocation, and seven-day performance. Use **History** for account activity. |
| **Profile** | Manage your profile, find support, see the app version, sign out, or recover an eligible previous account. |
| **Quick actions** | Open Swap, Send, Receive, or Price alerts from the **+** menu. |

The route files in [`app/`](app/) select screens in [`src/features/`](src/features/).

## Wallets and transaction flow

```mermaid
flowchart LR
  App["Perpal app"]
  Privy["Privy embedded wallet"]
  MWA["Android wallet via MWA"]
  Phoenix["Phoenix REST and WebSocket"]
  Gateway["Cloudflare gateway"]
  RPC["Solana RPC<br/>Helius and Alchemy"]
  Data["Jupiter, CoinGecko,<br/>news and calendar feeds"]
  Push["Expo Push Service"]
  App -->|"Social sign-in and approval"| Privy
  App -->|"Wallet sign-in and approval"| MWA
  App -->|"Market data and trader activation"| Phoenix
  App -->|"Signed API requests"| Gateway
  Gateway --> RPC
  Gateway --> Data
  Gateway -->|"Portfolio history"| Phoenix
  Gateway --> Push
```

| Credential | Role |
| --- | --- |
| **Main Solana wallet** | Holds funds and signs user-approved swaps, sends, and Phoenix transactions. This is the Privy wallet or the connected Solana account. |
| **Device gateway credential** | Signs API requests using a device key stored in SecureStore and scoped to the wallet and login provider. It cannot sign Solana transactions. |
| **Previous trading wallet** | Gives eligible existing users access to their positions, orders, and funds. Existing alerts keep their original request identity. |

Social sign-in loads the Privy wallet and its gateway credential. The app loads a saved trading identity for accounts that already linked one. Privy or the external wallet manages the main wallet key. Perpal checks transactions against the user’s intent before signing, then uses the gateway for Solana submission and confirmation. First-time Phoenix activation uses Phoenix’s registration API for the additional signature and submission.

### App start

```mermaid
flowchart TD
  Launch["Launch"] --> Config{"App configuration valid?"}
  Config -->|"No"| Error["Configuration error"]
  Config -->|"Yes"| Session{"Session ready?"}
  Session -->|"Yes"| Tabs["Home, Markets, Portfolio, Profile"]
  Session -->|"First visit"| Intro["Onboarding"]
  Session -->|"Signed out"| Access["Sign-in options"]
  Intro --> Access
  Access --> Wallet["Load the selected wallet and device credential"]
  Wallet --> Continue["Let's go"]
  Continue --> Tabs
```

The [app layout](app/_layout.tsx) loads configuration and mounts the authentication, wallet, trading, and preference providers. The [root route selector](src/navigation/rootRouteMode.ts) chooses the route group. The Phoenix lifecycle monitor reconciles balances, orders, and account activity in the background.

### Storage and transaction data

- **SecureStore** holds gateway credentials, saved previous-wallet access, and records needed to recover pending transactions and withdrawals.
- **MMKV** holds bounded state such as preferences, bookmarks, notifications, activity checkpoints, and the telemetry queue.
- Solana records trades and transfers. Balance and activity requests can include public wallet addresses, which the gateway can associate with the request’s signing credential. Phoenix accounts are tied to their signing authority.
- Telemetry is off by default.

## Funding, swaps, and trading

### Receive and transfer

**+ → Receive** shows the mainnet address with a QR code and a copy action. Portfolio reads balances through the gateway and uses Jupiter for current token valuations. Its total includes the main wallet, Phoenix equity, and balances in a restored previous wallet.

Use **Transfer** in Portfolio to move available USDC between the main wallet and the trading account. Perpal checks the destination and fees and verifies the wallet credit after a withdrawal. Use **Send** for external transfers. In **Previous trading account**, close positions or cancel orders and use **Return previous funds** to recover available funds. Pending transactions stay tied to the account that signed them.

### Swap

Select the pay and receive tokens independently. The pickers show wallet tokens and trending assets from Jupiter and Solana pools. Search by name, symbol, or mint. Perpal supports native SOL, standard SPL tokens, and Token-2022 mints with supported extensions when Jupiter can provide a verifiable route.

Quote retrieval can show expected output before the wallet has sufficient funds. Execution requires the input balance and enough SOL for fees and any account setup. The device checks both mints, the amount, the minimum received, the instructions, the 0.5% slippage limit, and the 0.002 SOL network fee cap before signing. When available, a separate Jupiter estimate shows what the quoted output could be swapped back for. CoinGecko context loads separately from the transaction and can show the 30-day move and worst seven-day period.

### Phoenix activation and orders

The first trade from a new wallet requires a Phoenix trader account. Perpal shows the network fee and rent for the 32-position account and requests approval. The main wallet pays in SOL, and Phoenix completes the registration transaction. The order draft stays available after activation. Release verification should cover both activation and order confirmation on a fresh mainnet wallet funded with SOL and USDC.

The ticket sizes a position from USDC collateral and selected leverage. Cross-margin markets share a Phoenix collateral balance. Markets that require isolated margin use an isolated subaccount when available. The ticket shows when a new order would increase, reduce, close, or reverse an existing position. Other markets remain available subject to free margin.

**Buy** and **Sell** approve the displayed order directly. Perpal uses available Phoenix collateral and can fund a shortfall from the main wallet in the same transaction when it fits Solana’s limits. It checks the live order book, position and quoted limits before signing and submits a bounded order. The main wallet pays the SOL transaction costs.

Optional take-profit and stop-loss triggers can be attached to an opening order and updated or removed from the position card. A full close verifies the selected position and submits a reduce-only order. Closing an isolated position releases collateral back to the trading balance. Open Orders tracks active orders and submissions awaiting confirmation. Market History shows position openings and closes.

### Recovery

Perpal records signed submissions and funding progress so it can check their status after an app switch or interruption. When a Solana send can be retried safely, it resends the same signed bytes. Phoenix and Solana confirmations determine the final status of orders and withdrawals.

### Market data

| Data | Source and refresh |
| --- | --- |
| **Market prices** | Phoenix market stats refresh while the screen is active. |
| **Order book and trades** | Phoenix WebSocket updates follow a REST snapshot. REST refreshes reconcile the book when needed. |
| **Candles** | Phoenix mark-price history refreshes while the chart is in use. The native chart renders SVG and uses Reanimated for transitions and the scrub readout. |
| **Account and activity** | The Phoenix lifecycle monitor reads REST in the foreground, typically every five seconds, with bounded retries after errors. |

## Gateway

[`workers/gateway`](workers/gateway/) deploys as `perpal-gateway-mainnet`. It keeps provider credentials off the device and exposes a restricted interface for RPC, swaps, research, portfolio reporting, and price alerts.

| Route | Access | Purpose |
| --- | --- | --- |
| `POST /v1/rpc` | Signed | Allowlisted Solana RPC with Helius/Alchemy failover and idempotent writes |
| `POST /v1/rpc/public` | Public | Allowlisted public Solana RPC |
| `POST /v1/swap/tokens` | Signed | Jupiter token search |
| `GET /v1/swap/trending` | Public | Cached Jupiter trending tokens and CoinGecko Solana trending pools |
| `GET /v1/swap/token-context` | Public | CoinGecko token metadata, prices, pools, and safety data |
| `GET /v1/swap/token-news` | Public | Related news for the token profile |
| `POST /v1/swap/quote` | Signed | Read-only Jupiter quote for a mint pair and amount |
| `POST /v1/swap/build` | Signed | Jupiter route and instructions for a swap |
| `POST /v1/swap/exit-quote` | Signed | Read-only estimate for the reverse swap |
| `POST /v1/portfolio/digest` | Signed | Seven-day portfolio results from Helius, CoinGecko, and Phoenix |
| `POST /v1/alerts/price` | Signed | Price targets, watchlist prices, and push device registration |
| `POST /v1/telemetry` | Signed | Client telemetry for Workers Analytics Engine |
| `GET /v1/token-prices` | Public | Jupiter USD prices for current wallet valuation |
| `GET /v1/sentiment/fear-greed` | Public | Fear & Greed index |
| `GET /v1/market-briefing` | Public | CoinGecko crypto news, RSS coverage, and the U.S. economic calendar |
| `GET /v1/goal-history` | Public | CoinGecko price history for supported reference assets and Solana mints |
| `GET /v1/markets`, `/v1/markets/history`, `/v1/markets/stream` | Public | Pyth listings, history, and price stream |
| `GET /health` | Public | Gateway health and binding status |

Signed requests include the network, nonce, public key, signature, and timestamp in `x-perpal-*` headers. Writes include an idempotency key. The gateway allows 60 seconds of clock skew, retains nonces for two minutes, and retains completed write results for six hours. Rate limiters allow 120 requests per minute per signing credential and route, with a route-wide limit of 3,000. Signed routes return 503 if required request-state or rate-limit bindings are unavailable.

### Gateway deployment

Mainnet uses CoinGecko’s Pro API. Configure `COINGECKO_API_KEY` with access to the required history, onchain, and news endpoints. The market briefing can still serve RSS coverage when CoinGecko news is unavailable. Set `HELIUS_API_KEY` with archive access for the digest, `ALCHEMY_API_KEY` for RPC failover as needed, `JUPITER_API_KEY` for swaps and live wallet pricing, and `PYTH_API_KEY` for the public market-data routes.

```sh
cd workers/gateway
npm ci
npx wrangler secret put HELIUS_API_KEY --env mainnet
npx wrangler secret put COINGECKO_API_KEY --env mainnet
npm run deploy:mainnet
npm run tail:mainnet
```

The [Wrangler configuration](workers/gateway/wrangler.toml) lists the remaining secret names, public settings, storage bindings, and cron schedule.

### Push notifications

**+ → Price alerts** sets a CoinGecko spot target for a supported asset. The Worker checks prices every minute, records crossings under `PriceAlertsState`, and queues Expo push notifications. Triggered alerts appear in the app’s bell and can reach the phone while Perpal is closed. Tapping an alert opens the asset. Any swap from there uses a fresh Jupiter quote.

1. Deploy the mainnet Worker with its alert state migration, cron schedule, and CoinGecko secret.
2. Register `com.perpal.app` in Firebase. Set `GOOGLE_SERVICES_JSON` as an EAS file variable, upload the FCM v1 service account credential to the Perpal EAS project, and rebuild Android. iOS uses the project’s APNs credential.
3. If Expo Push Security is enabled, set `EXPO_PUSH_ACCESS_TOKEN` as a Worker secret. Phone push requires permission on each installation.

[Expo Android push setup](https://docs.expo.dev/push-notifications/fcm-credentials/)

## Build from source

Use Node.js and npm with Android Studio or Xcode.

```sh
npm ci
cp .env.example .env.mainnet
```

Set the public Privy app and client IDs, the gateway origin, and the wallet identity origin in `.env.mainnet` using [`.env.example`](.env.example) as the reference. Build-time settings also cover gateway paths, Phoenix origins and program accounts, mainnet token mints, the Solana cluster, and telemetry. [App configuration](src/config/appConfig.ts) validates these settings at launch.

```sh
npm run env:mainnet
npm run android    # Use npm run ios for the iOS development client.
```

`npm run env:mainnet` copies the mainnet settings into `.env`. Installation applies the patches in [`patches/`](patches/). Use `npm start` to connect an installed development client to Metro.

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Check TypeScript |
| `npm run lint` | Run ESLint |
| `npm test` | Run unit and integration tests |
| `npm run validate` | Check TypeScript, lint, Expo dependencies, and source file sizes |
| `npm run smoke:gateway -- <url>` | Check a deployed gateway |
| `npm run clean` and its `:deep`, `:native`, and `:modules` variants | Clear caches and build output |
| `npm run doctor` | Run Expo Doctor |

### EAS profiles

| Profile | Android output |
| --- | --- |
| `development` | Internal development client APK |
| `preview` | Standalone internal APK |
| `production` | AAB with automatic build-number increments |
| `production-apk` | Internal APK using production settings |

```sh
npx eas-cli@latest build --platform android --profile preview
npx eas-cli@latest build --platform android --profile production
```

Set the public environment variables in EAS for the selected profile. To populate production from a file containing only public build settings, use `npx eas-cli@latest env:push production --path .env.mainnet`. `production-apk` uses the `production` environment. Android release builds target `arm64-v8a` with R8 and resource shrinking. EAS Update uses the native fingerprint for runtime compatibility. A native change needs a new build. [EAS settings](eas.json)

## Repository layout

```text
app/                Expo Router routes and layouts
src/
  components/       Shared UI, layout, and motion
  config/           Validated app configuration
  domain/           Exact money and portfolio calculations
  features/         Screens, hooks, and feature state
  integrations/     Wallet, Phoenix, gateway, Solana, and market-data adapters
  navigation/       Launch, route guards, and tabs
  storage/          MMKV and SecureStore adapters
  theme/            Design tokens, typography, and motion
  wallet/trading/   Wallet sessions and previous-account recovery
workers/gateway/    Cloudflare gateway and scheduled alerts
scripts/            Environment, cleanup, validation, and gateway checks
tests/              Unit and integration tests
plugins/, patches/  Native build configuration and dependency patches
```

[Engineering guide](AGENTS.md) · [Typography](TYPOGRAPHY.md)
