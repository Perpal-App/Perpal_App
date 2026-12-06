# Perpal

Perpal is a non-custodial mobile client for Phoenix Trade perpetual futures on Solana mainnet. Use the same Privy wallet to receive, swap, send, and fund new trades.

Built with Expo SDK 57, React Native 0.86, Expo Router and Reanimated 4, for Android and iOS (`com.perpal.app`). It runs in a custom dev client. Expo Go is not supported.

## Features

- Sign in with an email code, Google or X.
- Receive funds at one Solana address. Fund a new Phoenix order from that wallet in one approval when the transaction fits Solana's limits.
- Phoenix mainnet markets, with charts, order books, trades and funding by market.
- Reviewed cross-margin and isolated-margin market orders with adjustable order sizing.
- Confirm a full, reduce-only close from the position card or chart.
- Phoenix USDC deposits, direct Solana withdrawals, and USDC/SOL swaps.
- Home feed: account overview, Goal Check, Fear and Greed, market movers, news and major U.S. events.

## Screens

| Route | Screen | Contents |
| --- | --- | --- |
| `/` | Onboarding | Intro, shown until it has been seen |
| `(auth)/access` | Sign in | Email code, Google, X |
| Home tab | `HomeScreen` | Account overview, Goal Check, notifications, Fear and Greed, movers, news and events |
| Markets tab | `TradeScreen` | Search and the live market table |
| `market/[venueRef]` | `MarketDetailScreen` | Instrument header, stat tiles, chart with range switch and scrub, Positions and History, order book, trades, liquidations, funding, market info, Buy/Sell ticket |
| Portfolio tab | `PortfolioScreen` | Total balance, Receive, Return to wallet, Swap, Withdraw, assets, activity, positions and open orders |
| Profile tab | `AccountScreen` | Profile, support, sign out, version, and account recovery when needed |
| `/receive` | `ReceiveScreen` | Solana mainnet address, QR code and Copy address |

Route files in `app/` only select a screen from `src/features/`.

## Architecture

```mermaid
flowchart LR
  App["Perpal app<br/>T key in SecureStore"]
  Privy["Privy<br/>sign-in and wallet M"]
  Phoenix["Phoenix<br/>REST and WebSocket"]
  GW["Perpal gateway<br/>Cloudflare Worker"]
  RPC["Solana RPC<br/>Helius, Alchemy"]
  Jup["Jupiter<br/>prices and swap routes"]
  Feeds["News, U.S. calendar,<br/>Fear and Greed"]
  App -->|"M signatures"| Privy
  App -->|"market data and first-time onboarding"| Phoenix
  App -->|"requests signed by T"| GW
  GW --> RPC
  GW --> Jup
  GW --> Feeds
```

- **Privy** handles sign-in and holds the key for wallet M.
- **Phoenix Trade** supplies market data and the first-time onboarding co-signature. The Rise SDK builds the trading and collateral instructions locally.
- **Gateway** (`workers/gateway`) keeps provider keys off the phone. It fronts Solana RPC, Jupiter and the news feeds. The app broadcasts trading and funding transactions through it. Phoenix supplies the additional signature and broadcasts first-time account setup.

## App start

```mermaid
flowchart TD
  Launch(["Launch"]) --> Config{"Config valid?"}
  Config -->|"no"| ConfigError["Config error screen"]
  Config -->|"yes"| Session{"Signed in with Privy?"}
  Session -->|"yes"| Tabs["Tabs: Home, Markets, Portfolio, Profile"]
  Session -->|"no, intro seen"| Access["Sign in: email code, Google or X"]
  Session -->|"no, first launch"| Intro["Onboarding"]
  Intro --> Access
  Access --> Tabs
  Tabs -.->|"background"| Wallet["Create or recover wallet M"]
  Wallet -.-> Activate["Restore gateway signing and previous account access"]
```

`app/_layout.tsx` validates config, then mounts the providers (Privy, wallet provisioning, trading session, preferences) and the Phoenix account monitor. `src/navigation/rootRouteMode.ts` picks the route group.

## Wallets and keys

| | Main wallet (M) | Gateway and previous-account signer (T) |
| --- | --- | --- |
| Key | Privy embedded wallet, Privy recovery | On the device, in SecureStore |
| Created | After sign-in | Derived from M's signature of a fixed message |
| Signs | The derivation message and reviewed trades, deposits, withdrawals and swaps | Gateway requests and management of positions or funds held by the previous account |

T's seed is HKDF-SHA512 over M's signature of `DERIVATION_MESSAGE`, salted with M's address (`src/wallet/trading/derivation.ts`). Ed25519 signatures are deterministic, so the same Privy account always derives the same T. The app sets up T automatically and offers a setup or recovery action if needed.

```mermaid
sequenceDiagram
  participant App
  participant Store as SecureStore
  participant M as Privy wallet M
  App->>Store: Read saved T for M
  alt T saved
    Store-->>App: T
    App->>Store: Check the identity record
    App->>App: Restore the saved signing identity
  else Nothing saved
    App->>M: Sign the fixed derivation message
    M-->>App: Signature
    App->>App: Verify it, derive T with HKDF-SHA512
    App->>Store: Check the identity record, then save T
  end
  Note over App: ready if the identity matches, otherwise recovery-required
```

## Funding

Balances are read through the gateway, and USD values come from Jupiter prices. The portfolio total includes both signers’ holdings and Phoenix equity.

### Goal Check

Set one dated goal and an optional upcoming expense on Home. Goal Check uses live mainnet wallet USDC to show what the plan covers, what is still needed, and how much is flexible. The plan is stored on the device and funds stay spendable. A dated CoinGecko SOL comparison shows how the goal amount would have changed over the previous 30 days. Funding reviews show the effect of the amount coming from the main wallet. Orders and collateral moves using funds already in trading keep the wallet plan unchanged.

### Receive

Open **+ → Receive** to copy or scan the Solana mainnet address. Receive USDC for trades and SOL for network fees and any account rent.

### Funding a trade

The order review shows any USDC shortfall drawn from the main wallet. With Flight configured, a first trade creates the Phoenix account, funds collateral, and places the order in one transaction. The user reviews the costs and signs once with their main wallet. The gateway co-signs the Flight instruction with Perpal's onboarding key. The main wallet pays the SOL network fee and account rent. Perpal simulates the combined transaction before review and again before submission.

### Withdrawals

Use **Return to wallet** in Portfolio to withdraw free Phoenix collateral to the main wallet. The review shows the USDC credit, Phoenix withdrawal fee, maximum network fee, and any token account rent. Perpal checks the live fee and available collateral again before signing, then verifies the credited USDC. Queued releases can be retried when immediate withdrawals resume. Use Send for external transfers.

Older positions and open orders remain in Portfolio under **Previous trading account**. Close or cancel them there and use **Return previous funds** to recover the released collateral or funds left in the old wallet. Pending transactions remain tied to the account that signed them.

### Swaps

Open **+ → Swap** and select the pay and receive tokens independently. Each picker shows wallet tokens and the 24-hour Jupiter and Solana trending feeds. Search by name, symbol, or mint. The main wallet can swap native SOL, standard SPL tokens, and Token-2022 tokens with supported metadata and grouping extensions when Jupiter provides a verifiable route. The device checks the mints, the amount, the 0.5% slippage limit, the instructions and a 0.002 SOL network fee cap before signing.

CoinGecko context loads for both selected tokens before an amount is entered. Buy & Exit Check shows the receive token's worst seven-day move over the past 30 days when history is available. Enter an amount for a Jupiter estimate of swapping back, then review the exact minimum received, fee, and effect on a saved goal for USDC buys. The advisory loads independently of signing.

### Interruptions

Funding steps and orders save their progress to SecureStore before each send, and resume from the last confirmed stage after a crash or app switch. A lost Solana send is retried with the same signed bytes. Order and withdrawal recovery use the saved Solana signature. Phoenix History supplies the final fill state.

## Trading

The ticket sizes an order for an active Phoenix market from a USDC amount and the selected sizing leverage. Isolated-only markets use isolated margin automatically. Perpal moves collateral from the trading balance, creates an isolated account when needed, and places the order in one transaction. The review shows the collateral, risk, slippage, fees, and any first-use SOL rent. The device checks the live quote and simulates the exact transaction before broadcasting. Users pay network fees and account rent with SOL at their Receive address.

The ticket submits bounded market orders. Take-profit and stop-loss controls are unavailable in this integration. A full close uses a reduce-only order after confirming the exact position. Closing an isolated position returns released collateral to the trading balance in the same transaction.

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
| `POST /v1/phoenix/flight` and `/v1/phoenix/flight/sign` | Signed | Flight configuration and onboarding-only co-signature |
| `POST /v1/telemetry` | Signed | Client telemetry into Workers Analytics Engine |
| `/v1/token-prices` | Public | Jupiter USD prices |
| `/v1/sentiment/fear-greed` | Public | Fear and Greed index |
| `/v1/market-briefing` | Public | CoinGecko crypto news, supplemented by CoinDesk, MarketWatch and Fed feeds, plus the U.S. economic calendar |
| `GET /v1/goal-history` | Public | Cached 30-day CoinGecko SOL/USD history, or history for an explicit Solana token mint |
| `GET /health` | Public | Health check |
| `/v1/markets` (and `/history`, `/stream`), `/v1/rpc/public` | Public | Pyth markets and public RPC. Not used by the app |

Signed requests carry `x-perpal-network`, `-nonce`, `-public-key` (T), `-signature` and `-timestamp`, plus `-idempotency-key` on writes. The Worker rejects timestamps outside 60 s and rate-limits each wallet to 120 requests a minute per route (3000 a minute per route overall). A Cloudflare Durable Object scoped to the network and wallet keeps nonces for 120 s and completed write results for six hours. The Worker returns 503 when request state or the limiters are unavailable.

Worker secrets include `HELIUS_API_KEY`, `ALCHEMY_API_KEY`, `JUPITER_API_KEY`, and `PYTH_API_KEY` (for the public Pyth routes). Vars and Durable Object bindings are in `wrangler.toml`.

Set `COINGECKO_API_KEY` as a Worker secret for Goal Check history and Market News. Mainnet uses `https://pro-api.coingecko.com`. Crypto news requires an Analyst plan or higher. The briefing keeps the RSS feeds available if CoinGecko news cannot be loaded. The mobile app uses its existing gateway origin.

```sh
cd workers/gateway
npm install
npx wrangler secret put HELIUS_API_KEY --env mainnet   # repeat for each secret
npx wrangler secret put COINGECKO_API_KEY --env mainnet
npm run deploy:mainnet
npm run tail:mainnet                                   # live logs
```

### Enable Phoenix Flight

1. Register the Perpal builder in [Phoenix Flight](https://flight.phoenix.trade/). Set its onboarding public key and verify that the dashboard shows remaining onboardings.
2. Set `PHOENIX_FLIGHT_BUILDER_AUTHORITY` to the builder's public wallet address under `[env.mainnet.vars]` in `workers/gateway/wrangler.toml` so redeployments retain it. Upload the 64-byte Solana CLI JSON file for the dedicated signer whose public key is registered with the builder. Keep the builder's admin signing key offline.

   ```sh
   cd workers/gateway
   npx wrangler secret put PHOENIX_FLIGHT_ONBOARDER_KEYPAIR --env mainnet < /secure/path/to/onboarder.json
   npm run deploy:mainnet
   ```

3. Verify a first trade from a fresh wallet with SOL and USDC. For markets that need transaction compression, set `PHOENIX_FLIGHT_LOOKUP_TABLES` to a comma-separated list of up to four active mainnet lookup table addresses containing shared deposit and order accounts. A trade that exceeds Solana's limits stops before approval.

If the app reports `phoenix_flight_unconfigured`, compare the active mainnet Worker's bindings with the names above and check the Worker logs for the same trace ID.

The Worker uses the existing gateway URL. The mobile app needs no Flight secret or builder address in its build environment.

## Configuration

`src/config/appConfig.ts` validates the `EXPO_PUBLIC_*` variables in `.env.example` at launch and shows the config error screen if any is missing or malformed. They cover the Privy app and client IDs, the gateway origin and paths, Phoenix origins and program accounts, the USDC and USDT mints, the cluster (`mainnet`), and telemetry (off unless `EXPO_PUBLIC_TELEMETRY_ENABLED=true`). Provider keys are Worker secrets and never go in these variables.

Local storage:

- **MMKV**: preferences, notifications, bookmarks, the account monitor checkpoint and the telemetry queue.
- **SecureStore**: T's seed and identity, pending orders and trade actions, withdrawal records, and the Goal Check plan.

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
  wallet/trading/    wallet T derivation, session and recovery
workers/gateway/     Cloudflare Worker
scripts/             env switch, clean, chart generator, smoke test, file-size check
tests/               unit and integration tests
plugins/, patches/   Android release tuning plugin, patch-package patch
```

Engineering rules (file size, money maths, safe areas, signing) are in [AGENTS.md](AGENTS.md).
Font choices and usage are in [Perpal typography](TYPOGRAPHY.md).

## Wallet accounts and transaction data

Main wallet trades and transfers are recorded on Solana. Perpal preserves a previous account's identity so its positions, orders, and funds stay accessible.

- Privy holds M's key. If Privy can see the derivation signature, it could derive T (noted in `derivation.ts`).
- The app signs gateway RPC requests with T, including balance reads for M, so the gateway operator can link the two.
- Phoenix accounts are tied to their authority. New trades use M.
- Telemetry is off by default.
