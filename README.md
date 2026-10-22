# Perpal

Perpal is a non-custodial mobile client for Pacifica perpetual futures on Solana. You sign in with Privy, trade from a second wallet whose key stays on the phone, and fund it publicly or privately through Umbra.

Built with Expo SDK 57, React Native 0.86, Expo Router and Reanimated 4, for Android and iOS (`com.perpal.app`). It runs in a custom dev client. Expo Go is not supported.

## Features

- Sign in with an email code, Google or X.
- Two wallets: **Public** (M, a Privy embedded wallet) and **Private** (T, derived and kept on the device).
- Live Pacifica markets: chart with your position lines, order book, trades, liquidations and funding.
- Market orders with leverage and optional take profit and stop loss.
- Close a position in one tap from its card, or from the chart's × after a confirmation.
- Fast or private (Umbra) deposits, direct or private withdrawals, and USDC/SOL swaps.
- Home feed: account overview, Fear and Greed, market movers, news and major U.S. events.

## Screens

| Route | Screen | Contents |
| --- | --- | --- |
| `/` | Onboarding | Intro, shown until it has been seen |
| `(auth)/access` | Sign in | Email code, Google, X |
| Home tab | `HomeScreen` | Account overview, notifications, Fear and Greed, movers, news and events |
| Markets tab | `TradeScreen` | Search and the live market table |
| `market/[venueRef]` | `MarketDetailScreen` | Price header, chart, Positions and History, order book, trades, liquidations, funding, market info, Buy/Sell ticket |
| `market-chart/[venueRef]` | `MarketChartScreen` | Full-screen chart with a landscape toggle |
| Portfolio tab | `PortfolioScreen` | Public and private balances, Deposit, Swap, Withdraw, Assets, live unrealized PnL, Activity and Positions, open orders |
| Profile tab | `AccountScreen` | Wallets (rotate, retry, recovery), support, log out, version |

Route files in `app/` only select a screen from `src/features/`.

## Architecture

```mermaid
flowchart LR
  App["Perpal app<br/>T key in SecureStore"]
  Privy["Privy<br/>sign-in and wallet M"]
  Pacifica["Pacifica<br/>REST and WebSocket"]
  Umbra["Umbra<br/>indexer, relayer, proving files"]
  GW["Perpal gateway<br/>Cloudflare Worker"]
  RPC["Solana RPC<br/>Helius, Alchemy"]
  Jup["Jupiter<br/>prices and swap routes"]
  Feeds["News, U.S. calendar,<br/>Fear and Greed"]
  App -->|"M signatures"| Privy
  App -->|"market data, orders signed by T"| Pacifica
  App -->|"private deposits and exits"| Umbra
  App -->|"requests signed by T"| GW
  GW --> RPC
  GW --> Jup
  GW --> Feeds
```

- **Privy** handles sign-in and holds the key for wallet M.
- **Pacifica** is the venue. The app reads market data over REST and WebSocket and sends T-signed operations to its REST API.
- **Umbra** provides the private deposit and exit routes. Proofs are generated on the device.
- **Gateway** (`workers/gateway`) keeps provider keys off the phone. It fronts Solana RPC, Jupiter and the news feeds. The app sends every Solana transaction through it, including Pacifica deposits.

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
  Wallet -.-> Activate["Restore or activate wallet T"]
```

`app/_layout.tsx` validates config, then mounts the providers (Privy, wallet provisioning, trading session, private funding, private exit, preferences) and the Pacifica account monitor. `src/navigation/rootRouteMode.ts` picks the route group.

## Wallets and keys

| | Wallet M ("Public") | Wallet T ("Private") |
| --- | --- | --- |
| Key | Privy embedded wallet, Privy recovery | On the device, in SecureStore |
| Created | After sign-in | Derived from M's signature of a fixed message |
| Signs | The derivation message, deposits from M, public withdrawals, swaps in M | Pacifica operations and deposits, gateway requests, Umbra exits, transfers and swaps from T |
| Shown as | Public funds | Private funds: T's tokens plus Pacifica equity |

T's seed is HKDF-SHA512 over M's signature of `DERIVATION_MESSAGE`, salted with M's address (`src/wallet/trading/derivation.ts`). Ed25519 signatures are deterministic, so the same Privy account always derives the same T. The app activates T automatically the first time. Until that succeeds, Home and Portfolio show **Activate private trading**.

```mermaid
sequenceDiagram
  participant App
  participant Store as SecureStore
  participant M as Privy wallet M
  App->>Store: Read saved T for M
  alt T saved
    Store-->>App: T
    App->>Store: Check the identity record
    App->>App: Select the current rotation generation
  else Nothing saved
    App->>M: Sign the fixed derivation message
    M-->>App: Signature
    App->>App: Verify it, derive T with HKDF-SHA512
    App->>Store: Check the identity record, then save T
  end
  Note over App: ready if the identity matches, otherwise recovery-required
```

**Rotate wallet** (Profile) derives the next generation of T, moves T's tokens and SOL to it, and switches only once the old wallet is empty. An interrupted rotation can be resumed from Profile.

## Funding

Balances are read through the gateway, and USD values come from Jupiter prices.

### Deposits

```mermaid
flowchart TD
  subgraph Fast["Fast: one public transaction"]
    F1["Create T's USDC account if needed, move USDC from M to T, deposit to Pacifica"]
    F2["Signed by M through Privy and by T"]
    F3["Poll Pacifica for the credit, every 1.5 s for up to 90 s"]
    F1 --> F2 --> F3
  end
  subgraph Private["Private: through Umbra"]
    P1["Register with Umbra if needed, check proving files"]
    P2["M deposits a USDC note and a SOL fee-reserve note, proofs made on device"]
    P3["Indexer finds the notes, app proves the claims"]
    P4["Relayer claims both notes to T"]
    P5["T deposits the USDC to Pacifica"]
    P1 --> P2 --> P3 --> P4 --> P5
  end
  Pick{"Deposit route"}
  Pick -->|"Fast"| F1
  Pick -->|"Private"| P1
```

- **Fast** is quick but public: the transaction links M and T on chain.
- **Private** costs about 0.35% of each note plus a relayer fee in SOL. Proofs use Rapidsnark with an Arkworks fallback and are verified on the device before they are sent. Proving files come from the Umbra manifest and are size-checked.
- If Pacifica has never been funded, the trade ticket turns into a first-deposit form (minimum 10 USDC).

### Withdrawals

```mermaid
flowchart TD
  From{"Withdraw from"}
  From -->|"Public funds"| Pub["M sends to an external address, signed through Privy"]
  From -->|"Private funds"| Enough{"Enough USDC in T?"}
  Enough -->|"no"| Release["Withdraw from Pacifica to T first"]
  Enough -->|"yes"| Route{"Route"}
  Release --> Route
  Route -->|"Direct"| Direct["T sends to M or an external address"]
  Route -->|"Private"| Exit["Umbra exit: T deposits a note, relayer claims it to the destination"]
```

A Pacifica withdrawal pays the venue fee (`EXPO_PUBLIC_PACIFICA_WITHDRAWAL_FEE_USDC`) and is confirmed over WebSocket, with balance polling as a fallback.

### Swaps

USDC and SOL, in either wallet. The gateway fetches a Jupiter route (`/v1/swap/build`). Before signing, the device checks the mints, the amount, a 0.5% slippage limit, the instructions and a fee cap of 0.002 SOL.

### Interruptions

Funding steps and orders save their progress to SecureStore before each send, and resume from the last confirmed stage after a crash or app switch. A lost Solana send is retried with the same signed bytes. A lost order reply is matched by its client order id.

## Trading

The ticket places **market orders** only: side, USDC margin, leverage up to the market maximum, and optional take profit and stop loss. Margin is isolated on isolated-only markets and cross otherwise. Limit and stop orders exist in the order builder, but no screen sends them.

```mermaid
sequenceDiagram
  actor User
  participant App
  participant Solana
  participant Pacifica
  User->>App: Side, margin, leverage, optional TP and SL
  User->>App: Review
  alt Cached data fresh
    App->>App: Build the plan on device
  else Data stale
    App->>Pacifica: Read market, account and settings
    App->>App: Build the plan
  end
  opt Pacifica margin short
    User->>App: Confirm deposit
    App->>Solana: T deposits USDC to Pacifica
  end
  User->>App: Confirm order
  App->>App: Plan under 5 s old, save pending command
  opt Margin mode or leverage differs
    App->>Pacifica: update_margin_mode and update_leverage
  end
  App->>App: Live price within 0.5 percent slippage
  App->>Pacifica: create_market_order with TP and SL, signed by T
  Pacifica-->>App: Order id
```

- **Review** is instant when the portfolio is under 10 s old, the account settings under 60 s old, and there is no margin shortfall or pending recovery.
- **Margin short**: the app offers a deposit from T's USDC. If T is short too, **Add funds** opens the Portfolio deposit flow.
- **Plan age**: a plan is valid for 5 s. After that the ticket offers a refresh instead of sending.
- **Signing**: Pacifica operations are canonical JSON (`data`, `expiry_window`, `timestamp`, `type`) signed by T. Timestamps follow Pacifica's clock (from its `Date` header), with a 15 s expiry and one retry if the venue reports an expired signature.

## Closing positions

```mermaid
flowchart TD
  Card["Close on a position card"] --> Read["Read market and account afresh"]
  Chart["× on the chart line"] --> Dialog{"Confirm dialog"}
  Dialog -->|"Close"| Read
  Dialog -->|"Cancel"| Cancel(["Nothing sent"])
  Read --> Open{"Position still open?"}
  Open -->|"no"| Closed(["Toast: already closed"])
  Open -->|"yes"| Same{"Same side and size as shown?"}
  Same -->|"no"| Changed(["Toast: changed, nothing sent"])
  Same -->|"yes"| Send["Reduce-only market order for the full size, signed by T"]
  Send --> Notify(["Notification and portfolio refresh"])
```

The card's Close is one tap, because the card already shows the side and size and the app refuses to send if either changed. The chart × asks first. Both use one shared closer, so only one close runs at a time.

## Market data

| Data | Source | Updates |
| --- | --- | --- |
| Prices | Pacifica REST, then the WebSocket `prices` channel | At most every 250 ms, kept 20 s after leaving a screen |
| Order book, trades | Pacifica REST snapshot, then WebSocket | Live |
| Candles | Pacifica REST | Every 30 s |
| Account, activity | Pacifica REST, through `PacificaAccountLifecycleMonitor` | Every 5 s in the foreground, 30 s after errors |

The chart is Lightweight Charts 5.2 in a WebView. Its HTML is generated from `scripts/chart/` into `src/features/trade/generated/` by `npm run generate:chart`.

## Gateway

`workers/gateway` deploys as the Worker `perpal-gateway-mainnet`.

| Route | Access | Purpose |
| --- | --- | --- |
| `POST /v1/rpc` | Signed | Solana RPC with Helius/Alchemy failover, a method allowlist and idempotent writes |
| `POST /v1/swap/build` | Signed | Jupiter swap route |
| `POST /v1/telemetry` | Signed | Client telemetry into Workers Analytics Engine |
| `/v1/token-prices` | Public | Jupiter USD prices |
| `/v1/sentiment/fear-greed` | Public | Fear and Greed index |
| `/v1/market-briefing` | Public | CoinDesk, MarketWatch and Fed feeds plus the U.S. economic calendar |
| `GET /health` | Public | Health check |
| `/v1/markets` (and `/history`, `/stream`), `/v1/rpc/public` | Public | Pyth markets and public RPC. Not used by the app |

Signed requests carry `x-perpal-network`, `-nonce`, `-public-key` (T), `-signature` and `-timestamp`, plus `-idempotency-key` on writes. The Worker rejects timestamps outside 60 s, keeps nonces in Upstash Redis for 120 s, and rate-limits each wallet to 120 requests a minute per route (3000 a minute per route overall). It returns 503 when Redis or the limiters are unavailable.

Secrets: `HELIUS_API_KEY`, `ALCHEMY_API_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `JUPITER_API_KEY`, and `PYTH_API_KEY` (only for the unused Pyth routes). Other settings are vars in `wrangler.toml`.

```sh
cd workers/gateway
npm install
npx wrangler secret put HELIUS_API_KEY --env mainnet   # repeat for each secret
npm run deploy:mainnet
npm run tail:mainnet                                   # live logs
```

## Configuration

`src/config/appConfig.ts` validates the 26 `EXPO_PUBLIC_*` variables in `.env.example` at launch and shows the config error screen if any is missing or malformed. They cover the Privy app and client IDs, the gateway origin and paths, Pacifica origins, program accounts and withdrawal fee, the USDC and USDT mints, the cluster (`mainnet`), the Umbra URLs, and telemetry (off unless `EXPO_PUBLIC_TELEMETRY_ENABLED=true`). Provider keys are Worker secrets and never go in these variables.

Local storage:

- **MMKV**: preferences, notifications, bookmarks, the account monitor checkpoint and the telemetry queue.
- **SecureStore**: T's seed and identity, rotation state, pending orders and trade actions, withdrawal records, and the Umbra seed and funding records.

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
| `npm run generate:chart` | Rebuild the chart HTML |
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
  integrations/      Privy, Pacifica, Umbra, Solana, gateway client, market data, telemetry
  navigation/        route gate and tabs
  storage/           MMKV and SecureStore adapters
  theme/             design tokens, fonts, motion
  wallet/trading/    wallet T derivation, session and rotation
workers/gateway/     Cloudflare Worker
scripts/             env switch, clean, chart generator, smoke test, file-size check
tests/               unit and integration tests
plugins/, patches/   Android release tuning plugin, patch-package patch
```

Engineering rules (file size, money maths, safe areas, signing) are in [AGENTS.md](AGENTS.md).

## Privacy limits

Perpal keeps your trading wallet separate from your login wallet. It does not make you anonymous.

- Privy holds M's key. If Privy can see the derivation signature, it could derive T (noted in `derivation.ts`).
- A Fast deposit moves funds from M to T in one public transaction, which links them.
- A Private deposit has no direct M-to-T transfer, but amounts and timing can still be matched.
- The app signs gateway RPC requests with T, including balance reads for M, so the gateway operator can link the two.
- Rotation moves funds directly from the old T to the new T on chain.
- Pacifica sees every order and position of T.
- Telemetry is off by default.
