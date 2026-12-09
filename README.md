# Perpal

Perpal is a non-custodial mobile client for Phoenix Trade perpetual futures on Solana mainnet. Use your Solana wallet to receive, swap, send, and fund new trades.

Built with Expo SDK 57, React Native 0.86, Expo Router and Reanimated 4, for Android and iOS (`com.perpal.app`). It runs in a custom dev client. Expo Go is not supported.

## Solana Mobile scaffold

The Seeker branch starts from the official Expo Web3.js Wallet template generated with Solana Mobile CLI 0.6.0.

```sh
npx solana-mobile@latest create perpal-seeker --template expo-web3js-wallet --pm npm --skip-install --skip-git
```

The untouched scaffold is commit `6aac72cf143a78815e0aedf52e1ff47873d05c4d`. The template’s Expo Router entry loads Perpal’s existing crypto initialization. Perpal supplies the screens, MWA signing adapter, Expo SDK 57 dependencies, Android package, and mainnet gateway configuration. [License for the scaffold](licenses/solana-mobile-scaffold.txt).

## How Solana Mobile is used

On Android, **Connect wallet** opens the external wallet through Mobile Wallet Adapter and requests a Sign In With Solana message. The signature binds the selected account to Perpal’s configured origin, Solana mainnet, and a short-lived one-time challenge. After Perpal verifies the signature and the wallet returns control, Perpal shows **Let’s go**. Wallets that use MWA’s message-signing compatibility path may show two prompts. The sign-in works with an unfunded wallet and costs no network fee.

The selected wallet remains the signer for swaps, sends, and Phoenix transactions. Sign-in approval and transaction approval are separate. Google and X sign-in use Privy.

### Android wallet identity

The EAS development, preview, and production profiles set `EXPO_PUBLIC_MWA_IDENTITY_ORIGIN=https://wallet.perpal.xyz`. For local development, keep that setting in `.env.mainnet` and activate it with `npm run env:mainnet`. MWA requires this origin for the wallet identity and the Sign In With Solana message. `EXPO_PUBLIC_API_ORIGIN` routes API traffic to the gateway. Changing the wallet origin requires existing external-wallet users to reconnect once.

Add `wallet.perpal.xyz` as a serving domain on the Perpal landing project and apply the DNS record Vercel shows for it. Deploy the landing project with `public/.well-known/assetlinks.json`. Confirm that [the verification URL](https://wallet.perpal.xyz/.well-known/assetlinks.json) returns HTTP 200 and `Content-Type: application/json` directly over HTTPS, without a redirect. The statement must associate `com.perpal.app` with the SHA-256 signing certificate of the distributed APK. Use the certificate from the installed distribution if it re-signs the app, and include each trusted release certificate that users actually install. Verify the connection prompt and signed sign-in on a fresh wallet connection. [Vercel custom domains](https://vercel.com/docs/domains/working-with-domains/add-a-domain) · [MWA identity verification](https://github.com/solana-mobile/mobile-wallet-adapter/blob/main/spec/spec.md#dapp-identity-verification) · [Android Digital Asset Links](https://developer.android.com/training/app-links/configure-assetlinks)

## Features

- Connect an existing Solana wallet on Android, or sign in with Google or X to use a Privy wallet.
- Receive funds at one Solana address. Fund a new Phoenix order from that wallet in one approval when the transaction fits Solana's limits.
- Phoenix mainnet markets, with charts, order books, trades and funding by market.
- One position per Phoenix market, with cross margin where supported and optional take-profit and stop-loss.
- Confirm a full, reduce-only close from the position card or chart.
- Phoenix USDC deposits, direct Solana withdrawals, and USDC/SOL swaps.
- Home feed: account overview, Fear and Greed, market movers, news and major U.S. events.

## Screens

| Route | Screen | Contents |
| --- | --- | --- |
| `/` | Onboarding | Intro, shown until it has been seen |
| `(auth)/access` | Sign in | Connect wallet on Android, Google and X |
| Home tab | `HomeScreen` | Account overview, notifications, Fear and Greed, movers, news and events |
| Markets tab | `TradeScreen` | Search and the live market table |
| `market/[venueRef]` | `MarketDetailScreen` | Instrument header, stat tiles, chart with range switch and scrub, Positions and History, order book, trades, liquidations, funding, market info, Buy/Sell ticket |
| Portfolio tab | `PortfolioScreen` | Total balance, Receive, Swap, Send, assets, positions and open orders |
| Profile tab | `AccountScreen` | Profile, support, sign out, version, and account recovery when needed |
| `/receive` | `ReceiveScreen` | Solana mainnet address, QR code and Copy address |

Route files in `app/` only select a screen from `src/features/`.

## Architecture

```mermaid
flowchart LR
  App["Perpal app"]
  Privy["Privy embedded wallet<br/>Google or X sign-in"]
  MWA["Connected Solana wallet<br/>Mobile Wallet Adapter"]
  Credential["Device gateway credential<br/>SecureStore"]
  Phoenix["Phoenix<br/>REST and WebSocket"]
  GW["Perpal gateway<br/>Cloudflare Worker"]
  RPC["Solana RPC<br/>Helius, Alchemy"]
  Jup["Jupiter<br/>prices and swap routes"]
  Feeds["News, U.S. calendar,<br/>Fear and Greed"]
  App -->|"Approve transactions"| Privy
  App -->|"Approve transactions"| MWA
  App -->|"market data and first-time onboarding"| Phoenix
  App -->|"Authenticate API requests"| Credential
  Credential -->|"Signed requests"| GW
  GW --> RPC
  GW --> Jup
  GW --> Feeds
```

- **Privy and Mobile Wallet Adapter** provide two sign-in routes. Social sign-in uses the Privy embedded wallet. Connect Wallet uses the account selected in the external wallet app.
- **Phoenix Trade** supplies market data and the first-time onboarding co-signature. The Rise SDK builds the trading and collateral instructions locally.
- **Gateway** (`workers/gateway`) keeps provider keys off the phone. It fronts Solana RPC, Jupiter and the news feeds. The app broadcasts trading and funding transactions through it. Phoenix supplies the additional signature and broadcasts first-time account setup.

## App start

```mermaid
flowchart TD
  Launch(["Launch"]) --> Config{"Config valid?"}
  Config -->|"no"| ConfigError["Config error screen"]
  Config -->|"yes"| Session{"Signed in?"}
  Session -->|"yes"| Tabs["Tabs: Home, Markets, Portfolio, Profile"]
  Session -->|"no, intro seen"| Access["Connect wallet on Android, or sign in with Google or X"]
  Session -->|"no, first launch"| Intro["Onboarding"]
  Intro --> Access
  Access --> Tabs
  Tabs -.->|"Social sign-in"| Wallet["Load the Privy wallet"]
  Tabs -.->|"Connect wallet"| External["Use the selected Solana wallet"]
  Wallet --> Device["Load device gateway credential"]
  External --> Device
```

`app/_layout.tsx` validates config, then mounts the providers (Privy, wallet provisioning, trading session, preferences) and the Phoenix account monitor. `src/navigation/rootRouteMode.ts` picks the route group.

## Wallets and keys

| Credential | What it does |
| --- | --- |
| Main Solana wallet | Holds funds and signs approved swaps, sends, and Phoenix transactions. This is either the Privy wallet or the externally connected wallet. |
| Device gateway credential | Authenticates API requests with a key scoped to the wallet and login provider. Its device secret lives in SecureStore and can only sign gateway messages through the app. |
| Previous trading wallet | Retained for users who already have one. It can manage its existing funds, orders, and positions. Existing price alerts continue to use their original request identity. |

Social sign-in loads the embedded wallet and the device credential. Signing a message to derive a previous wallet happens only when a user explicitly restores a saved trading identity through **Profile → Restore previous wallet** or reviews an account recovery. Phoenix activation is separate and still requires approval when needed.

## Funding

Balances are read through the gateway, and USD values come from Jupiter prices. The portfolio total includes the main wallet, Phoenix equity, and any holdings in a restored previous wallet.

### Receive

Open **+ → Receive** to copy or scan the Solana mainnet address. Receive USDC for trades and SOL for network fees and any account rent.

### Funding a trade

The order review shows any USDC shortfall drawn from the main wallet. Perpal can fund collateral and place the order together after Phoenix activation. The main wallet pays the SOL network fee and any account rent. Perpal simulates the combined transaction before review and again before submission.

### Withdrawals

Choose **Close and return** when closing the last Phoenix position to return free USDC to the main wallet after the close confirms. The close review shows the withdrawal fee and maximum network fee for the return. If USDC stays on Phoenix, tap the USDC row in Portfolio to review the amount, fees, and destination. Perpal verifies the wallet credit after a withdrawal. Use Send for external transfers.

Older positions and open orders remain in Portfolio under **Previous trading account**. Close or cancel them there and use **Return previous funds** to recover the released collateral or funds left in the old wallet. Pending transactions remain tied to the account that signed them.

### Swaps

Open **+ → Swap** and select the pay and receive tokens independently. Each picker shows wallet tokens and the 24-hour Jupiter and Solana trending feeds. Search by name, symbol, or mint. The main wallet can swap native SOL, standard SPL tokens, and Token-2022 tokens with supported metadata and grouping extensions when Jupiter provides a verifiable route. The device checks the mints, the amount, the 0.5% slippage limit, the instructions and a 0.002 SOL network fee cap before signing.

CoinGecko context loads for both selected tokens before an amount is entered. Buy & Exit Check shows the receive token's worst seven-day move over the past 30 days when history is available. Enter an amount for a Jupiter estimate of swapping back, then review the exact minimum received and fee. The advisory loads independently of signing.

### Interruptions

Funding steps and orders save their progress to SecureStore before each send, and resume from the last confirmed stage after a crash or app switch. A lost Solana send is retried with the same signed bytes. Order and withdrawal recovery use the saved Solana signature. Phoenix History supplies the final fill state.

## Trading

The ticket sizes an order for an active Phoenix market from a USDC amount and selected leverage. Cross-margin markets share one Phoenix collateral balance. Phoenix markets that require isolated margin use a reusable subaccount when one is available. The ticket shows whether an order increases, reduces, closes, or reverses an existing position. Buy or Sell approves the displayed order directly. Other markets remain tradable subject to the account's available margin.

Perpal uses free Phoenix collateral and draws any shortfall from the main wallet. The main wallet signs and pays the network fee and any account rent in SOL. The device checks the reviewed position and live quote, then simulates the transaction before broadcasting.

The ticket submits bounded market orders. Optional take-profit and stop-loss triggers are attached in the opening transaction and can be updated or removed from the position card. A full close uses a reduce-only order after confirming the exact position. Closing an isolated position returns released collateral to the trading balance in the same transaction.

## Market data

| Data | Source | Updates |
| --- | --- | --- |
| Prices | Phoenix market stats | Refreshed every 4 s while in use |
| Order book, trades | Phoenix REST snapshot and WebSocket updates | Live updates with periodic REST refresh |
| Candles | Phoenix mark candles | Refreshed while the chart is open |
| Account, activity | Phoenix REST, through `PhoenixAccountLifecycleMonitor` | Every 5 s in the foreground, 30 s after errors |

The chart is native (`src/features/trade/components/chart/`): a static SVG line per range from Phoenix mark candles, animated with Reanimated (transform and opacity only), with the scrub readout set on the UI thread.

## Gateway

`workers/gateway` deploys as the Worker `perpal-gateway-mainnet`.

| Route | Access | Purpose |
| --- | --- | --- |
| `POST /v1/rpc` | Signed | Solana RPC with Helius/Alchemy failover, a method allowlist and idempotent writes |
| `POST /v1/swap/tokens` | Signed | Jupiter token search |
| `GET /v1/swap/trending` | Public | Cached Jupiter trending tokens and tokens from CoinGecko Solana trending pools |
| `GET /v1/swap/token-context` | Public | Cached CoinGecko token metadata and USD price by Solana mint |
| `POST /v1/swap/quote` | Signed | Jupiter quote for the selected mint pair |
| `POST /v1/swap/build` | Signed | Jupiter swap route |
| `POST /v1/swap/exit-quote` | Signed | Read-only Jupiter estimate for selling the reviewed SOL amount back to USDC |
| `POST /v1/portfolio/digest` | Signed | Seven-day performance from Helius archive, CoinGecko USD prices, and Phoenix equity and collateral history |
| `POST /v1/telemetry` | Signed | Client telemetry into Workers Analytics Engine |
| `/v1/token-prices` | Public | Jupiter USD prices |
| `/v1/sentiment/fear-greed` | Public | Fear and Greed index |
| `/v1/market-briefing` | Public | CoinGecko crypto news, supplemented by CoinDesk, MarketWatch and Fed feeds, plus the U.S. economic calendar |
| `GET /v1/goal-history` | Public | Cached 30-day CoinGecko SOL/USD history, or history for an explicit Solana token mint |
| `GET /health` | Public | Health check |
| `/v1/markets` (and `/history`, `/stream`), `/v1/rpc/public` | Public | Pyth markets and public RPC. Not used by the app |

Signed requests carry `x-perpal-network`, `-nonce`, `-public-key`, `-signature` and `-timestamp`, plus `-idempotency-key` on writes. The Worker rejects timestamps outside 60 s and rate-limits each signing credential to 120 requests a minute per route (3000 a minute per route overall). A Cloudflare Durable Object scoped to the network and credential keeps nonces for 120 s and completed write results for six hours. The Worker returns 503 when request state or the limiters are unavailable.

Worker secrets include `HELIUS_API_KEY`, `ALCHEMY_API_KEY`, `JUPITER_API_KEY`, and `PYTH_API_KEY` (for the public Pyth routes). Vars and Durable Object bindings are in `wrangler.toml`.

Perpal uses CoinGecko for token research, market news, the Events chart, price alerts, and spot valuation in Portfolio Analysis. The mobile app reads these through the gateway and links to the data sources. [CoinGecko API](https://www.coingecko.com/en/api/) · [GeckoTerminal](https://www.geckoterminal.com/)

Set `COINGECKO_API_KEY` only as a Cloudflare Worker secret. Keep it out of Expo and EAS variables, app config, and committed files. Mainnet uses `https://pro-api.coingecko.com`. Crypto news requires an Analyst plan or higher. The briefing keeps the RSS feeds available if CoinGecko news cannot be loaded.

```sh
cd workers/gateway
npm install
npx wrangler secret put HELIUS_API_KEY --env mainnet   # repeat for each secret
npx wrangler secret put COINGECKO_API_KEY --env mainnet
npm run deploy:mainnet
npm run tail:mainnet                                   # live logs
```

### First Phoenix trade

The trade ticket quotes the Solana network fee and rent for a 32-slot Phoenix trader account. The main wallet pays and signs after the user approves. Phoenix completes and submits activation through its public registration API. After activation, the ticket keeps the draft until the user taps Review order. Previously activated wallets go straight to the order.

Activation uses the configured Phoenix API origin and the existing gateway for Solana reads. Check both confirmations on a fresh mainnet wallet with SOL and USDC before releasing the mobile build.

## Configuration

`src/config/appConfig.ts` validates the `EXPO_PUBLIC_*` variables in `.env.example` at launch and shows the config error screen if any is missing or malformed. They cover the Privy app and client IDs, the gateway origin and paths, Phoenix origins and program accounts, the USDC and USDT mints, the cluster (`mainnet`), and telemetry (off unless `EXPO_PUBLIC_TELEMETRY_ENABLED=true`). Provider keys are Worker secrets and never go in these variables.

Local storage:

- **MMKV**: preferences, notifications, bookmarks, the account monitor checkpoint and the telemetry queue.
- **SecureStore** stores device gateway credentials, saved previous-wallet access, and pending transaction and withdrawal records.

## Getting started

You need Node.js, and Android Studio or Xcode.

```sh
npm install                      # also applies patches/ through patch-package
cp .env.example .env.mainnet     # fill in the Privy IDs and EXPO_PUBLIC_API_ORIGIN
npm run env:mainnet              # writes .env from .env.mainnet
npm run android                  # or npm run ios: builds and installs the dev client
npm start                        # Metro, once the dev client is installed
```

| Command | What it does |
| --- | --- |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm test` | Jest (`tests/unit`, `tests/integrations`) |
| `npm run validate` | Typecheck, lint, Expo dependency check and the 500-line file limit |
| `npm run smoke:gateway -- <url>` | Smoke-test a deployed gateway |
| `npm run clean` (`:deep`, `:native`, `:modules`) | Clear caches and build output |
| `npm run doctor` | Run `expo-doctor` |

## Builds (EAS)

| Profile | Output |
| --- | --- |
| `development` | Dev client APK, internal |
| `preview` | APK, internal |
| `production` | AAB, build number auto-incremented |
| `production-apk` | APK with production settings |

```sh
npx eas-cli@latest env:push production --path .env.mainnet   # once per environment
npx eas-cli@latest build -p android --profile production
```

Each profile reads the EAS environment of the same name, except `production-apk`, which reads `production`. Android builds target arm64-v8a with R8 and resource shrinking. The runtime version comes from the native fingerprint, so a native change needs a new build, not an OTA update.

### Price alerts

Open **+ → Price alerts** to set a CoinGecko spot target. The mainnet gateway runs checks every minute, records fresh crossings, and queues phone notifications independently of the app. Perpal also shows triggered alerts in the notification bell. The alert screen links to the asset and any swap uses a fresh Jupiter quote.

- Deploy the mainnet Worker to enable the `PriceAlertsState` migration and cron trigger. Its existing CoinGecko secret supplies the spot prices.
- For Android push, register `com.perpal.app` with Firebase, set the build-only `GOOGLE_SERVICES_JSON` file variable to the Android config, and add the FCM v1 service account credential to the Perpal EAS project. Rebuild Android after configuring it. iOS push uses the project's APNs credential.
- If Expo Push Security is enabled, set `EXPO_PUSH_ACCESS_TOKEN` as a Worker secret. Phone push is opt-in per installation.

## Project layout

```text
app/                 Expo Router routes (thin, each selects a screen)
src/
  components/        shared UI, layout (AppScreen), motion
  config/            typed, validated EXPO_PUBLIC_* config
  domain/            money and portfolio maths in bigint
  features/          onboarding, auth, home, trade, portfolio, account, diagnostics
  integrations/      Privy, Phoenix, Solana, gateway client, market data, telemetry
  navigation/        route gate and tabs
  storage/           MMKV and SecureStore adapters
  theme/             design tokens, fonts, motion
  wallet/trading/    wallet session and previous-account recovery
workers/gateway/     Cloudflare Worker
scripts/             env switch, clean, chart generator, smoke test, file-size check
tests/               unit and integration tests
plugins/, patches/   Android release tuning plugin, patch-package patch
```

Engineering rules (file size, money maths, safe areas, signing) are in [AGENTS.md](AGENTS.md).
Font choices and usage are in [Perpal typography](TYPOGRAPHY.md).

## Wallet accounts and transaction data

Main wallet trades and transfers are recorded on Solana. Perpal preserves a previous account's identity so its positions, orders, and funds stay accessible.

- Privy manages the embedded wallet used for social sign-in. An external wallet manages the key for Connect Wallet.
- Gateway requests can include public wallet addresses for balance and activity lookups. The gateway can associate those requests with the signing credential.
- Phoenix accounts are tied to their authority. The main wallet authorizes new trades.
- Telemetry is off by default.
