import { identifyInstruction } from '@ellipsis-labs/rise';
import { base58 } from '@scure/base';
import { NATIVE_MINT } from '@solana/spl-token';

import { JUPITER_SWAP_PROGRAM_ID } from '@/integrations/solana/programIds';

export type WalletScope = 'trading' | 'main';

export type WalletAssetAmount = {
  readonly baseUnits: bigint;
  readonly decimals: 6 | 9;
  /**
   * The asset's mint, carried so the UI can resolve real artwork for it.
   *
   * It was already here at runtime and thrown away. `AssetDefinition` holds the configured mint and
   * the token deltas are built by spreading that definition, so every USDC and USDT delta arrived with
   * a mint on it — `Delta` just omitted it from the type and `magnitude` dropped it on the way out.
   * Declaring it makes the compiler supply the one that was genuinely missing, SOL's.
   *
   * It is the only key the token-metadata map accepts, and that map is the only place a logo may come
   * from: a symbol cannot be turned into a mint anywhere downstream without re-reading config, which
   * is how a hardcoded mark creeps back in.
   */
  readonly mint: string;
  readonly symbol: 'SOL' | 'USDC' | 'USDT';
};

export type SolanaWalletAction =
  | {
      readonly amount: WalletAssetAmount;
      readonly type: 'phoenix_deposit';
      readonly wallet: WalletScope;
    }
  | {
      readonly amount: WalletAssetAmount;
      readonly type: 'phoenix_withdrawal';
      readonly wallet: WalletScope;
    }
  | {
      /**
       * A main-wallet transaction through the perps venue's program: an order (which can carry its margin
       * in), a cancel, account setup, or a return of funds. Never a send or a receive. `usdc` is the
       * wallet's net USDC move in it, or null when only SOL (fees, rent) moved.
       */
      readonly type: 'perps';
      readonly marketOrder?: true;
      readonly usdc: (WalletAssetAmount & { readonly direction: 'in' | 'out' }) | null;
      readonly wallet: WalletScope;
    }
  | {
      readonly amount: WalletAssetAmount;
      /** The other wallet: where a send went, or where a receive came from; null if unreadable. */
      readonly counterparty: string | null;
      readonly type: 'receive' | 'send';
      readonly wallet: WalletScope;
    }
  | {
      readonly received: WalletAssetAmount;
      readonly spent: WalletAssetAmount;
      readonly type: 'swap';
      readonly wallet: WalletScope;
    }
  | {
      readonly amount: WalletAssetAmount;
      readonly from: WalletScope;
      readonly fromAddress: string;
      readonly to: WalletScope;
      readonly toAddress: string;
      readonly type: 'transfer';
    };

type TokenBalance = {
  readonly accountIndex?: unknown;
  readonly mint?: unknown;
  readonly owner?: unknown;
  readonly uiTokenAmount?: {
    readonly amount?: unknown;
    readonly decimals?: unknown;
  };
};

type ParsedInstruction = {
  readonly data?: unknown;
  readonly parsed?: {
    readonly info?: Record<string, unknown>;
    readonly type?: unknown;
  };
  readonly program?: unknown;
  readonly programId?: unknown;
};

export type ParsedWalletTransaction = {
  readonly meta?: {
    readonly err?: unknown;
    readonly fee?: unknown;
    readonly innerInstructions?: readonly {
      readonly instructions?: readonly ParsedInstruction[];
    }[] | null;
    readonly postBalances?: readonly unknown[];
    readonly postTokenBalances?: readonly TokenBalance[] | null;
    readonly preBalances?: readonly unknown[];
    readonly preTokenBalances?: readonly TokenBalance[] | null;
  } | null;
  readonly transaction?: {
    readonly message?: {
      readonly accountKeys?: readonly unknown[];
      readonly instructions?: readonly ParsedInstruction[];
    };
  };
};

type AssetDefinition = {
  readonly decimals: 6;
  readonly mint: string;
  readonly symbol: 'USDC' | 'USDT';
};

type Delta = Omit<WalletAssetAmount, 'baseUnits'> & { readonly delta: bigint };

export function parseSolanaWalletAction(input: {
  readonly tradingAddress: string;
  readonly mainAddress: string;
  readonly phoenixProgramId: string;
  readonly transaction: ParsedWalletTransaction;
  readonly usdcMint: string;
  readonly usdtMint: string;
}): SolanaWalletAction | null {
  const meta = input.transaction.meta;
  const message = input.transaction.transaction?.message;

  if (meta == null || meta.err != null || message === undefined) return null;

  const definitions: readonly AssetDefinition[] = [
    { decimals: 6, mint: input.usdcMint, symbol: 'USDC' },
    { decimals: 6, mint: input.usdtMint, symbol: 'USDT' },
  ];
  const mainDeltas = walletDeltas(
    input.mainAddress,
    message.accountKeys,
    meta,
    definitions,
  );
  const tradingDeltas = input.tradingAddress === input.mainAddress
    ? []
    : walletDeltas(input.tradingAddress, message.accountKeys, meta, definitions);
  const transfer = matchingTransfer(mainDeltas, tradingDeltas, input.mainAddress, input.tradingAddress);

  if (transfer !== null) return transfer;

  const instructions = [
    ...(message.instructions ?? []),
    ...(meta.innerInstructions ?? []).flatMap((group) => group.instructions ?? []),
  ];
  const programs = new Set(instructions.map((instruction) => instruction.programId));
  const candidates: readonly {
    readonly address: string;
    readonly deltas: readonly Delta[];
    readonly wallet: WalletScope;
  }[] = input.tradingAddress === input.mainAddress
    ? [{ address: input.mainAddress, deltas: mainDeltas, wallet: 'main' }]
    : [
        { address: input.mainAddress, deltas: mainDeltas, wallet: 'main' },
        { address: input.tradingAddress, deltas: tradingDeltas, wallet: 'trading' },
      ];

  for (const candidate of candidates) {
    const tokenDeltas = candidate.deltas.filter((delta) => delta.symbol !== 'SOL');
    const usdc = tokenDeltas.find((delta) => delta.symbol === 'USDC');

    // The main wallet trades on the venue itself: anything through its program is perps activity.
    if (candidate.wallet === 'main' && programs.has(input.phoenixProgramId)) {
      return {
        type: 'perps',
        ...(hasPhoenixMarketOrder(input.phoenixProgramId, instructions)
          ? { marketOrder: true as const } : {}),
        usdc: usdc === undefined || usdc.delta === 0n
          ? null
          : { ...magnitude(usdc), direction: usdc.delta < 0n ? 'out' : 'in' },
        wallet: candidate.wallet,
      };
    }
    if (
      candidate.wallet === 'trading'
      && programs.has(input.phoenixProgramId)
      && usdc !== undefined
    ) {
      return {
        amount: magnitude(usdc),
        type: usdc.delta < 0n ? 'phoenix_deposit' : 'phoenix_withdrawal',
        wallet: candidate.wallet,
      };
    }

    if (programs.has(JUPITER_SWAP_PROGRAM_ID)) {
      const spent = candidate.deltas.find((delta) => delta.delta < 0n);
      const received = candidate.deltas.find((delta) => delta.delta > 0n);

      if (spent !== undefined && received !== undefined) {
        return {
          received: magnitude(received),
          spent: magnitude(spent),
          type: 'swap',
          wallet: candidate.wallet,
        };
      }
    }

    const tokenDelta = tokenDeltas.find((delta) => delta.delta !== 0n);
    if (tokenDelta !== undefined) {
      return movement(candidate.wallet, tokenDelta, tokenCounterparty(meta, candidate.address, tokenDelta));
    }

    const solDelta = candidate.deltas.find((delta) => delta.symbol === 'SOL');
    if (
      solDelta !== undefined
      && hasSystemTransfer(candidate.address, message.instructions, meta.innerInstructions)
    ) {
      return movement(
        candidate.wallet,
        solDelta,
        systemCounterparty(candidate.address, message.instructions, meta.innerInstructions),
      );
    }
  }

  return null;
}

function movement(wallet: WalletScope, delta: Delta, counterparty: string | null): SolanaWalletAction {
  return {
    amount: magnitude(delta),
    counterparty,
    type: delta.delta > 0n ? 'receive' : 'send',
    wallet,
  };
}

/**
 * The owner on the other side of a token movement: the account of the same mint whose balance moved
 * the opposite way, by the largest amount. Read from the token balances, which name owners, rather
 * than the instruction, which names token accounts.
 */
function tokenCounterparty(
  meta: NonNullable<ParsedWalletTransaction['meta']>,
  address: string,
  delta: Delta,
): string | null {
  const totals = new Map<string, bigint>();
  const add = (balances: readonly TokenBalance[] | null | undefined, sign: bigint) => {
    for (const balance of balances ?? []) {
      const amount = balance.uiTokenAmount?.amount;
      if (
        typeof balance.owner !== 'string'
        || balance.owner === address
        || balance.mint !== delta.mint
        || typeof amount !== 'string'
        || !/^\d+$/u.test(amount)
      ) continue;
      totals.set(balance.owner, (totals.get(balance.owner) ?? 0n) + sign * BigInt(amount));
    }
  };
  add(meta.preTokenBalances, -1n);
  add(meta.postTokenBalances, 1n);
  let best: { readonly owner: string; readonly size: bigint } | null = null;
  for (const [owner, change] of totals) {
    const opposite = delta.delta < 0n ? change > 0n : change < 0n;
    const size = change < 0n ? -change : change;
    if (opposite && (best === null || size > best.size)) best = { owner, size };
  }
  return best?.owner ?? null;
}

/** The other side of a native SOL transfer, from the system program's parsed instruction. */
function systemCounterparty(
  address: string,
  instructions: readonly ParsedInstruction[] | undefined,
  inner: NonNullable<ParsedWalletTransaction['meta']>['innerInstructions'],
): string | null {
  for (const instruction of [
    ...(instructions ?? []),
    ...(inner ?? []).flatMap((group) => group.instructions ?? []),
  ]) {
    const info = instruction.parsed?.info;
    if (instruction.program !== 'system' || info === undefined) continue;
    if (info.source === address && typeof info.destination === 'string') return info.destination;
    if (info.destination === address && typeof info.source === 'string') return info.source;
  }
  return null;
}

function matchingTransfer(
  mainDeltas: readonly Delta[],
  tradingDeltas: readonly Delta[],
  mainAddress: string,
  tradingAddress: string,
): SolanaWalletAction | null {
  for (const outgoing of [...mainDeltas, ...tradingDeltas]) {
    if (outgoing.delta >= 0n) continue;
    const source = mainDeltas.includes(outgoing) ? 'main' : 'trading';
    const destination = source === 'main' ? tradingDeltas : mainDeltas;
    const incoming = destination.find((candidate) => (
      candidate.symbol === outgoing.symbol && candidate.delta === -outgoing.delta
    ));

    if (incoming !== undefined) {
      return {
        amount: magnitude(outgoing),
        from: source,
        fromAddress: source === 'main' ? mainAddress : tradingAddress,
        to: source === 'main' ? 'trading' : 'main',
        toAddress: source === 'main' ? tradingAddress : mainAddress,
        type: 'transfer',
      };
    }
  }

  return null;
}

function walletDeltas(
  address: string,
  accountKeys: readonly unknown[] | undefined,
  meta: NonNullable<ParsedWalletTransaction['meta']>,
  definitions: readonly AssetDefinition[],
): readonly Delta[] {
  const tokenDeltas = definitions.flatMap((definition) => {
    const before = tokenTotal(meta.preTokenBalances, address, definition);
    const after = tokenTotal(meta.postTokenBalances, address, definition);
    const delta = after - before;
    return delta === 0n ? [] : [{ ...definition, delta }];
  });
  const index = accountKeys?.findIndex((key) => accountKey(key) === address) ?? -1;

  if (index < 0) return tokenDeltas;

  const before = safeLamports(meta.preBalances?.[index]);
  const after = safeLamports(meta.postBalances?.[index]);
  const fee = index === 0 ? safeLamports(meta.fee) : 0n;

  if (before === null || after === null || fee === null) return tokenDeltas;

  const delta = after - before + fee;
  return delta === 0n
    ? tokenDeltas
    // The one delta with no configured mint behind it. Native SOL's is a protocol constant, taken from
    // the SPL helper the rest of the app already uses for it rather than written out as a literal.
    : [...tokenDeltas, { decimals: 9, delta, mint: NATIVE_MINT.toBase58(), symbol: 'SOL' }];
}

function tokenTotal(
  balances: readonly TokenBalance[] | null | undefined,
  address: string,
  definition: AssetDefinition,
): bigint {
  let total = 0n;

  for (const balance of balances ?? []) {
    const amount = balance.uiTokenAmount?.amount;
    if (
      balance.owner !== address
      || balance.mint !== definition.mint
      || balance.uiTokenAmount?.decimals !== definition.decimals
      || typeof amount !== 'string'
      || !/^\d+$/u.test(amount)
    ) continue;
    total += BigInt(amount);
  }

  return total;
}

function accountKey(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const pubkey = (value as { readonly pubkey?: unknown }).pubkey;
  return typeof pubkey === 'string' ? pubkey : null;
}

function safeLamports(value: unknown): bigint | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? BigInt(value)
    : null;
}

function magnitude(delta: Delta): WalletAssetAmount {
  return {
    baseUnits: delta.delta < 0n ? -delta.delta : delta.delta,
    decimals: delta.decimals,
    mint: delta.mint,
    symbol: delta.symbol,
  };
}

function hasPhoenixMarketOrder(programId: string, instructions: readonly ParsedInstruction[]): boolean {
  return instructions.some((instruction) => {
    if (instruction.programId !== programId || typeof instruction.data !== 'string' || instruction.data.length > 2_048) return false;
    try {
      const programAddress = programId as Parameters<typeof identifyInstruction>[0]['programAddress'];
      return identifyInstruction({ programAddress, data: base58.decode(instruction.data) }).instructionName === 'PlaceMarketOrder';
    } catch {
      return false;
    }
  });
}

function hasSystemTransfer(
  address: string,
  instructions: readonly ParsedInstruction[] | undefined,
  inner: NonNullable<ParsedWalletTransaction['meta']>['innerInstructions'],
): boolean {
  return [
    ...(instructions ?? []),
    ...(inner ?? []).flatMap((group) => group.instructions ?? []),
  ].some((instruction) => {
    const info = instruction.parsed?.info;
    return instruction.program === 'system'
      && (instruction.parsed?.type === 'transfer'
        || instruction.parsed?.type === 'transferWithSeed')
      && (info?.source === address || info?.destination === address);
  });
}
