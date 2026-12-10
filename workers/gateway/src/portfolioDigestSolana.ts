import { base58 } from '@scure/base';
import type { ProviderEndpoint } from './providerRouter';
import { readJsonBody } from './http';
import { DIGEST_HOUR_MS } from '../../../src/integrations/solana/portfolioDigestProtocol';
import { isSwapMint } from '../../../src/integrations/solana/swapExitQuoteProtocol';
import { isReadOnlyLighthouseAssertion, JUPITER_SWAP_PROGRAM_ID, LIGHTHOUSE_PROGRAM_ID } from '../../../src/integrations/solana/programIds';

const SYSTEM = '11111111111111111111111111111111';
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const ACCOUNT_MAINTENANCE = new Set([SYSTEM, TOKEN, TOKEN_2022, ATA,
  'ComputeBudget111111111111111111111111111111', 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr']);
const DIGEST_PAGE_SIZE = 80;
const MAX_HISTORY_PAGES = 8;

export const NATIVE_SOL_MINT = 'So11111111111111111111111111111111111111112';
const TOKEN_2022_NATIVE_MINT = '9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP';

const ARCHIVE_FAILURES = new Set([
  'Invalid provider data.', 'Invalid provider list.', 'Invalid provider integer.', 'Invalid provider amount.',
  'Invalid provider mint.', 'Invalid token decimals.', 'Inconsistent token decimals.', 'Invalid portfolio provider response.',
  'Unexpected token account.', 'Wallet snapshot is behind the report.', 'Invalid transaction signature.',
  'Unknown wallet balance source.', 'Invalid wallet history cursor.', 'Wallet history exceeded the report window budget.',
  'Wallet history cannot be reconciled.', 'Wallet balance deltas do not reconcile.', 'Incomplete transaction balances.',
  'Missing transaction token account.', 'Missing transaction token owner.', 'Token account ownership changed.',
  'Missing token program.',
]);

class PortfolioProviderHttpError extends Error {
  constructor(readonly status: number, readonly retryAfterMs: number | null) {
    super('Portfolio provider request failed.');
  }
}

class ArchiveRpcError extends Error {
  constructor(readonly method: string, readonly status: number | null, readonly rpcCode: number | null) {
    super('Wallet archive is unavailable.');
  }
}

export function digestArchiveFailure(cause: unknown): Record<string, unknown> {
  if (cause instanceof ArchiveRpcError) return { method: cause.method, status: cause.status, rpcCode: cause.rpcCode };
  const known = cause instanceof Error && ARCHIVE_FAILURES.has(cause.message);
  return { reason: known ? cause.message : cause instanceof Error && cause.name === 'TimeoutError' ? 'timeout' : 'archive_failed' };
}

export type DigestQuantity = { readonly units: bigint; readonly decimals: number };
export type DigestHoldings = Map<string, DigestQuantity>;
type Snapshot = { readonly slot: number; readonly holdings: DigestHoldings };
type WalletSnapshots = ReadonlyMap<string, ReadonlyMap<string, Snapshot>>;
type Wire = Record<string, unknown>;
type DigestTokenAccount = { readonly owner: string; readonly mint: string; readonly decimals: number };
type MutableLedger = {
  readonly holdings: DigestHoldings;
  readonly buckets: { readonly owner: string; readonly program: string; readonly holdings: DigestHoldings }[];
};

export type DigestLedgerEntry = {
  readonly atMs: number;
  readonly effects: DigestHoldings;
  readonly external: DigestHoldings;
  readonly kind: 'transfer' | 'swap' | 'phoenix' | 'unknown';
  readonly fee: bigint;
  readonly rent: bigint;
};

export type DigestLedger = {
  readonly startAtMs?: number;
  readonly start: DigestHoldings;
  readonly end: DigestHoldings;
  readonly entries: readonly DigestLedgerEntry[];
  readonly swapTimes?: readonly number[];
};

export function record(value: unknown): Wire {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid provider data.');
  return value as Wire;
}

function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error('Invalid provider list.');
  return value;
}

function integer(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid provider integer.');
  return value;
}

function magnitude(value: unknown): bigint {
  if (typeof value === 'number') return BigInt(integer(value));
  if (typeof value !== 'string' || !/^\d{1,20}$/u.test(value)) throw new Error('Invalid provider amount.');
  return BigInt(value);
}

function mintOf(value: unknown): string {
  if (!isSwapMint(value)) throw new Error('Invalid provider mint.');
  return value === TOKEN_2022_NATIVE_MINT ? NATIVE_SOL_MINT : value;
}

function add(holdings: DigestHoldings, mint: string, units: bigint, decimals: number): void {
  if (decimals > 255) throw new Error('Invalid token decimals.');
  const previous = holdings.get(mint);
  if (previous !== undefined && previous.decimals !== decimals) throw new Error('Inconsistent token decimals.');
  const total = (previous?.units ?? 0n) + units;
  if (total === 0n) holdings.delete(mint);
  else holdings.set(mint, { units: total, decimals });
}

export async function fetchDigestJson(
  url: string | URL,
  signal: AbortSignal,
  options: Pick<RequestInit, 'method' | 'headers' | 'body'> = {},
  maxBytes = 768 * 1024,
): Promise<unknown> {
  const response = await fetch(url, {
    ...options, redirect: 'manual', signal: AbortSignal.any([signal, AbortSignal.timeout(6_000)]),
  });
  if (!response.ok) {
    const header = response.headers.get('retry-after');
    const delay = header === null ? NaN : /^\d+$/u.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
    await response.body?.cancel().catch(() => undefined);
    throw new PortfolioProviderHttpError(response.status, Number.isFinite(delay) && delay >= 0 ? delay : null);
  }
  const body = await readJsonBody(response, maxBytes);
  if (!body.ok) throw new Error('Invalid portfolio provider response.');
  return body.payload;
}

/** Bound retries so one upstream cannot consume the report's entire budget. */
export async function retryDigestProviderRead<T>(read: () => Promise<T>, signal: AbortSignal): Promise<T> {
  try {
    return await read();
  } catch (cause) {
    if (signal.aborted || !(cause instanceof PortfolioProviderHttpError) ||
        ![429, 502, 503, 504].includes(cause.status) ||
        (cause.retryAfterMs !== null && cause.retryAfterMs > 2_000)) throw cause;
    await scheduler.wait((cause.retryAfterMs ?? 650) + Math.floor(Math.random() * 250), { signal });
    return read();
  }
}

function digestArchiveRpc(provider: ProviderEndpoint, signal: AbortSignal) {
  return async (method: string, params: readonly unknown[]) => {
    const request = () => fetchDigestJson(provider.url, signal, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }, 4 * 1024 * 1024);
    const response = await retryDigestProviderRead(request, signal).catch((cause: unknown) => {
      if (cause instanceof PortfolioProviderHttpError) throw new ArchiveRpcError(method, cause.status, null);
      throw cause;
    });
    const data = record(response);
    if (data.error !== undefined || data.result === undefined) {
      const code = (data.error as { code?: unknown } | null | undefined)?.code;
      throw new ArchiveRpcError(method, null, typeof code === 'number' && Number.isSafeInteger(code) ? code : null);
    }
    return data.result;
  };
}

/** The first successful appearance in finalized history, with no reporting-window filter. */
export async function readDigestTraderFirstActivity(
  provider: ProviderEndpoint,
  trader: string,
  signal: AbortSignal,
): Promise<number | null> {
  const result = record(await digestArchiveRpc(provider, signal)('getTransactionsForAddress', [trader, {
    transactionDetails: 'signatures', commitment: 'finalized', sortOrder: 'asc', limit: 1,
    filters: { status: 'succeeded' },
  }]));
  const rows = array(result.data);
  return rows.length === 1 ? integer(record(rows[0]).blockTime) * 1000 : null;
}

export async function readDigestLedger(input: {
  readonly startAtMs: number;
  readonly endAtMs: number;
  readonly owners: readonly string[];
  readonly provider: ProviderEndpoint;
  readonly phoenixProgram: string;
  readonly emberProgram: string;
  readonly collateralMint: string;
  readonly signal: AbortSignal;
}): Promise<DigestLedger> {
  const { provider, owners, signal, startAtMs, endAtMs } = input;
  const rpc = digestArchiveRpc(provider, signal);
  const snapshots: WalletSnapshots = new Map(await Promise.all(owners.map(async (owner) => {
    const groups = await Promise.all([SYSTEM, TOKEN, TOKEN_2022].map(async (program) => {
      const response = record(program === SYSTEM
        ? await rpc('getBalance', [owner, { commitment: 'finalized' }])
        : await rpc('getTokenAccountsByOwner', [owner, { programId: program }, {
          commitment: 'finalized', encoding: 'jsonParsed',
        }]));
      const holdings: DigestHoldings = new Map();
      if (program === SYSTEM) add(holdings, NATIVE_SOL_MINT, magnitude(response.value), 9);
      else for (const raw of array(response.value)) {
        const account = record(record(raw).account);
        const info = record(record(record(account.data).parsed).info);
        if (account.owner !== program || info.owner !== owner) throw new Error('Unexpected token account.');
        const balance = record(info.tokenAmount);
        add(holdings, mintOf(info.mint), magnitude(balance.amount), integer(balance.decimals));
      }
      return [program, { slot: integer(record(response.context).slot), holdings }] as const;
    }));
    return [owner, new Map(groups)] as const;
  })));
  const slots = [...snapshots.values()].flatMap((wallet) => [...wallet.values()].map(({ slot }) => slot));
  const oldest = Math.min(...slots);
  const newest = Math.max(...slots);
  if (integer(await rpc('getBlockTime', [oldest])) * 1000 < endAtMs) throw new Error('Wallet snapshot is behind the report.');

  const seen = new Set<string>();
  const start = combineSnapshots(snapshots);
  const end = new Map(start);
  const entries: DigestLedgerEntry[] = [];
  const swapTimes: number[] = [];
  const verifiedStarts = await Promise.all(owners.map(async (owner) => {
    let cursor: string | undefined;
    let oldestAtMs: number | undefined;
    for (let page = 0; page < MAX_HISTORY_PAGES; page += 1) {
      const result = record(await rpc('getTransactionsForAddress', [owner, {
        transactionDetails: 'full', encoding: 'jsonParsed', maxSupportedTransactionVersion: 1,
        commitment: 'finalized', limit: DIGEST_PAGE_SIZE, sortOrder: 'desc',
        filters: { status: 'any', tokenAccounts: 'balanceChanged', blockTime: { gte: startAtMs / 1000 }, slot: { lte: newest } },
        ...(cursor === undefined ? {} : { paginationToken: cursor }),
      }]));
      for (const value of array(result.data)) {
        const tx = record(value);
        const signature = array(record(tx.transaction).signatures)[0];
        if (typeof signature !== 'string' || signature.length > 88) throw new Error('Invalid transaction signature.');
        const atMs = integer(tx.blockTime) * 1000;
        oldestAtMs = Math.min(oldestAtMs ?? atMs, atMs);
        if (seen.has(signature)) continue;
        seen.add(signature);
        const slot = integer(tx.slot);
        if (atMs < startAtMs) continue;
        const decoded = decodeTransaction(tx, snapshots, input);
        // These transactions are already finalized. Snapshot slots bound balance reconstruction only.
        if (decoded.entry.kind === 'swap') swapTimes.push(atMs);
        for (const bucket of decoded.buckets) {
          const snapshot = snapshots.get(bucket.owner)?.get(bucket.program);
          if (snapshot === undefined) throw new Error('Unknown wallet balance source.');
          if (slot > snapshot.slot) continue;
          for (const [mint, amount] of bucket.holdings) {
            add(start, mint, -amount.units, amount.decimals);
            if (atMs >= endAtMs) add(end, mint, -amount.units, amount.decimals);
          }
        }
        if (atMs < endAtMs) entries.push(decoded.entry);
      }
      const next = result.paginationToken;
      if (next === null || next === undefined) return startAtMs;
      if (typeof next !== 'string' || next === cursor || next.length > 128) throw new Error('Invalid wallet history cursor.');
      cursor = next;
    }
    if (oldestAtMs === undefined) throw new Error('Wallet history exceeded the report window budget.');
    return Math.max(startAtMs, (Math.floor(oldestAtMs / DIGEST_HOUR_MS) + 1) * DIGEST_HOUR_MS);
  }));

  const verifiedStart = Math.max(...verifiedStarts);
  if (verifiedStart >= endAtMs) throw new Error('Wallet history exceeded the report window budget.');
  // The partial page can end mid-slot. Move the opening balance past that hour for every wallet.
  for (const entry of entries) if (entry.atMs < verifiedStart) {
    for (const [mint, amount] of entry.effects) add(start, mint, amount.units, amount.decimals);
  }
  const verifiedEntries = entries.filter((entry) => entry.atMs >= verifiedStart);
  if ([...start.values(), ...end.values()].some(({ units }) => units < 0n)) throw new Error('Wallet history cannot be reconciled.');
  // Compare reconstructed cutoffs against the independent sum of all in-window transaction effects.
  const reconciled = new Map(start);
  for (const entry of verifiedEntries) for (const [mint, amount] of entry.effects) add(reconciled, mint, amount.units, amount.decimals);
  if (reconciled.size !== end.size || [...reconciled].some(([mint, amount]) =>
    end.get(mint)?.units !== amount.units || end.get(mint)?.decimals !== amount.decimals)) {
    throw new Error('Wallet balance deltas do not reconcile.');
  }
  return { start, end, entries: verifiedEntries, startAtMs: verifiedStart, swapTimes };
}

function combineSnapshots(snapshots: WalletSnapshots): DigestHoldings {
  const result: DigestHoldings = new Map();
  for (const wallet of snapshots.values()) for (const { holdings } of wallet.values()) {
    for (const [mint, amount] of holdings) add(result, mint, amount.units, amount.decimals);
  }
  return result;
}

function decodeTransaction(
  tx: Wire,
  snapshots: WalletSnapshots,
  { phoenixProgram, emberProgram, collateralMint }: {
    readonly phoenixProgram: string;
    readonly emberProgram: string;
    readonly collateralMint: string;
  },
): { readonly entry: DigestLedgerEntry; readonly buckets: MutableLedger['buckets'] } {
  const meta = record(tx.meta);
  const message = record(record(tx.transaction).message);
  const accounts = array(message.accountKeys).map((entry) => record(entry).pubkey);
  const pre = array(meta.preBalances);
  const post = array(meta.postBalances);
  if (pre.length !== accounts.length || post.length !== accounts.length) throw new Error('Incomplete transaction balances.');
  const ledger: MutableLedger = { holdings: new Map(), buckets: [] };
  for (const [index, owner] of accounts.entries()) {
    if (typeof owner !== 'string' || !snapshots.has(owner)) continue;
    append(ledger, owner, SYSTEM, NATIVE_SOL_MINT, magnitude(post[index]) - magnitude(pre[index]), 9);
  }
  const tokenAccounts = new Map<string, DigestTokenAccount>();
  const tokenRows = [[array(meta.preTokenBalances), -1n], [array(meta.postTokenBalances), 1n]] as const;
  for (const [rows, direction] of tokenRows) for (const value of rows) {
    const row = record(value);
    const owner = row.owner;
    const tokenAccount = accounts[integer(row.accountIndex)];
    if (typeof tokenAccount !== 'string') throw new Error('Missing transaction token account.');
    if (typeof owner !== 'string') throw new Error('Missing transaction token owner.');
    const earlier = tokenAccounts.get(tokenAccount);
    if (earlier !== undefined && earlier.owner !== owner && (snapshots.has(owner) || snapshots.has(earlier.owner))) {
      throw new Error('Token account ownership changed.');
    }
    const amount = record(row.uiTokenAmount);
    const mint = mintOf(row.mint);
    const decimals = integer(amount.decimals);
    tokenAccounts.set(tokenAccount, { owner, mint, decimals });
    if (!snapshots.has(owner)) continue;
    const program = row.programId;
    if (program !== TOKEN && program !== TOKEN_2022) throw new Error('Missing token program.');
    append(ledger, owner, program, mint, magnitude(amount.amount) * direction, decimals);
  }

  const fee = typeof accounts[0] === 'string' && snapshots.has(accounts[0]) ? magnitude(meta.fee) : 0n;
  const instructions = array(message.instructions).map(record).filter((ix) => !isLighthouseGuard(ix));
  const inner = array(meta.innerInstructions ?? []).flatMap((row) => array(record(row).instructions).map(record));
  const economic = new Map(ledger.holdings);
  add(economic, NATIVE_SOL_MINT, fee, 9);
  const external: DigestHoldings = new Map();
  let kind: DigestLedgerEntry['kind'] = 'unknown';
  let rent = 0n;
  if (economic.size === 0) kind = 'transfer';
  else if (meta.err === null) {
    const allInstructions = [...instructions, ...inner];
    addTemporaryWrappedSolAccounts(allInstructions, snapshots, tokenAccounts);
    const programs = instructions.map(({ programId }) => programId);
    const maintenance = (program: unknown) => typeof program === 'string' && ACCOUNT_MAINTENANCE.has(program);
    // A batched instruction that cannot access any wallet asset cannot change its transfer accounting.
    const unrelated = (ix: Wire) => Array.isArray(ix.accounts) && ix.accounts.every((key) =>
      typeof key === 'string' && !snapshots.has(key) && !snapshots.has(tokenAccounts.get(key)?.owner ?? ''));
    const ordinaryTransfers = programs.every(maintenance);
    if (ordinaryTransfers || instructions.every((ix) => maintenance(ix.programId) || unrelated(ix))) {
      const effects = classifyPlainTransfers(allInstructions, snapshots, tokenAccounts);
      if (effects !== null) {
        for (const [mint, amount] of effects.transfers) add(external, mint, amount.units, amount.decimals);
        const residual = new Map(economic);
        for (const [mint, amount] of external) add(residual, mint, -amount.units, amount.decimals);
        if (residual.size === 0 || (ordinaryTransfers && effects.accountMaintenance &&
            residual.size === 1 && residual.has(NATIVE_SOL_MINT))) {
          rent = residual.get(NATIVE_SOL_MINT)?.units ?? 0n;
          kind = 'transfer';
        }
      }
    } else if (programs.includes(phoenixProgram) &&
        programs.every((program) => maintenance(program) || program === phoenixProgram || program === emberProgram) &&
        [...economic.keys()].every((mint) => mint === collateralMint || mint === NATIVE_SOL_MINT)) {
      const collateral = economic.get(collateralMint);
      const sol = economic.get(NATIVE_SOL_MINT);
      const direct = classifyPlainTransfers(instructions.filter(({ programId }) => maintenance(programId)), snapshots, tokenAccounts);
      if (direct !== null && direct.transfers.size === 0 &&
          (sol === undefined || allInstructions.some(isAccountMaintenance) ||
            sol.units === -phoenixRegistrationRent(inner, snapshots, phoenixProgram))) {
        if (collateral !== undefined) external.set(collateralMint, collateral);
        rent = sol?.units ?? 0n;
        kind = 'phoenix';
      }
    } else if (programs.includes(JUPITER_SWAP_PROGRAM_ID) &&
        programs.every((program) => maintenance(program) || program === JUPITER_SWAP_PROGRAM_ID) &&
        [...economic.values()].some(({ units }) => units < 0n) &&
        [...economic.values()].some(({ units }) => units > 0n)) {
      const direct = classifyPlainTransfers(instructions.filter(({ programId }) => programId !== JUPITER_SWAP_PROGRAM_ID), snapshots, tokenAccounts);
      if (direct !== null && direct.transfers.size === 0) kind = 'swap';
    }
  }
  return { entry: { atMs: integer(tx.blockTime) * 1000, effects: ledger.holdings, external, kind, fee, rent }, buckets: ledger.buckets };
}

function isLighthouseGuard(ix: Wire): boolean {
  if (ix.programId !== LIGHTHOUSE_PROGRAM_ID || !Array.isArray(ix.accounts) || ix.accounts.length !== 1 ||
      typeof ix.data !== 'string' || ix.data.length > 1_700) return false;
  try {
    return isReadOnlyLighthouseAssertion(base58.decode(ix.data));
  } catch {
    return false;
  }
}

function append(ledger: MutableLedger, owner: string, program: string, mint: string, units: bigint, decimals: number): void {
  if (units === 0n) return;
  let bucket = ledger.buckets.find((item) => item.owner === owner && item.program === program);
  if (bucket === undefined) {
    bucket = { owner, program, holdings: new Map() };
    ledger.buckets.push(bucket);
  }
  add(bucket.holdings, mint, units, decimals);
  add(ledger.holdings, mint, units, decimals);
}

function isAccountMaintenance(instruction: Wire): boolean {
  const parsed = instruction.parsed as Wire | undefined;
  return ((instruction.programId === SYSTEM || instruction.programId === ATA) &&
    ['create', 'createIdempotent', 'createAccount', 'createAccountWithSeed'].includes(String(parsed?.type))) ||
    ((instruction.programId === TOKEN || instruction.programId === TOKEN_2022) && parsed?.type === 'closeAccount');
}

/** Phoenix can fund, allocate, and assign a trader account in separate System instructions. */
function phoenixRegistrationRent(instructions: readonly Wire[], snapshots: WalletSnapshots, phoenixProgram: string): bigint {
  const allocations = new Set<string>();
  const assigned = new Set<string>();
  const transfers: { readonly destination: string; readonly lamports: bigint }[] = [];
  for (const { programId, parsed } of instructions) {
    if (programId !== SYSTEM) continue;
    const instruction = parsed as { type?: unknown; info?: Wire } | undefined;
    const info = instruction?.info;
    if (typeof info?.account === 'string') {
      if (instruction?.type === 'allocate' && typeof info.space === 'number' && info.space > 0) allocations.add(info.account);
      if (instruction?.type === 'assign' && info.owner === phoenixProgram && allocations.has(info.account)) {
        assigned.add(info.account);
      }
    }
    if (instruction?.type === 'transfer' && typeof info?.source === 'string' && snapshots.has(info.source) &&
        typeof info.destination === 'string' && !snapshots.has(info.destination)) {
      transfers.push({ destination: info.destination, lamports: magnitude(info.lamports) });
    }
  }
  return transfers.reduce((sum, transfer) => sum + (assigned.has(transfer.destination) ? transfer.lamports : 0n), 0n);
}

/** An account created and closed in one swap can be absent from both token balance snapshots. */
function addTemporaryWrappedSolAccounts(
  instructions: readonly Wire[],
  snapshots: WalletSnapshots,
  tokenAccounts: Map<string, DigestTokenAccount>,
): void {
  const wrapped = new Map<string, DigestTokenAccount>();
  const closeDestinations = new Map<string, string>();
  for (const { programId, parsed } of instructions) {
    if (programId !== TOKEN && programId !== TOKEN_2022) continue;
    const instruction = parsed as { type?: unknown; info?: Wire } | undefined;
    const info = instruction?.info;
    if (typeof info?.account !== 'string' || tokenAccounts.has(info.account)) continue;
    if (instruction?.type === 'closeAccount' && typeof info.destination === 'string') {
      closeDestinations.set(info.account, info.destination);
    }
    const nativeMint = programId === TOKEN ? NATIVE_SOL_MINT : TOKEN_2022_NATIVE_MINT;
    if (['initializeAccount', 'initializeAccount2', 'initializeAccount3'].includes(String(instruction?.type)) &&
        info.mint === nativeMint && typeof info.owner === 'string' && snapshots.has(info.owner)) {
      wrapped.set(info.account, { owner: info.owner, mint: NATIVE_SOL_MINT, decimals: 9 });
    }
  }
  for (const [address, account] of wrapped) {
    const destination = closeDestinations.get(address);
    if (destination !== undefined && snapshots.has(destination)) tokenAccounts.set(address, account);
  }
}

function classifyPlainTransfers(
  instructions: readonly Wire[], snapshots: WalletSnapshots,
  tokenAccounts: ReadonlyMap<string, DigestTokenAccount>,
): { readonly transfers: DigestHoldings; readonly accountMaintenance: boolean } | null {
  const transfers: DigestHoldings = new Map();
  let accountMaintenance = false;
  for (const ix of instructions) {
    accountMaintenance ||= isAccountMaintenance(ix);
    if (ix.programId !== SYSTEM && ix.programId !== TOKEN && ix.programId !== TOKEN_2022) continue;
    const parsed = ix.parsed as Wire | undefined;
    if (parsed === undefined) return null;
    if (!['transfer', 'transferWithSeed', 'transferChecked', 'transferCheckedWithFee'].includes(String(parsed.type))) continue;
    const info = record(parsed.info);
    const { source, destination } = info;
    if (typeof source !== 'string' || typeof destination !== 'string') return null;
    // The outer SOL transfer into an owned wrapped-SOL account is internal to the holdings.
    const sourceAccount = tokenAccounts.get(source);
    const destinationAccount = tokenAccounts.get(destination);
    const from = snapshots.has(source) || snapshots.has(sourceAccount?.owner ?? '');
    const to = snapshots.has(destination) || snapshots.has(destinationAccount?.owner ?? '');
    if (from === to) continue;
    const direction = to ? 1n : -1n;
    if (ix.programId === SYSTEM) add(transfers, NATIVE_SOL_MINT, direction * magnitude(info.lamports), 9);
    else {
      const token = sourceAccount ?? destinationAccount;
      if (token === undefined || (info.mint !== undefined && mintOf(info.mint) !== token.mint)) return null;
      const checked = info.tokenAmount as Wire | undefined;
      add(transfers, token.mint, direction * magnitude(checked?.amount ?? info.amount), token.decimals);
    }
  }
  return { transfers, accountMaintenance };
}
