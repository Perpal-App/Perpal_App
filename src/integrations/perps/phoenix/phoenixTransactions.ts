import { EMBER_PROGRAM_ADDRESS } from '@ellipsis-labs/rise';
import { base64 } from '@scure/base';
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { ComputeBudgetProgram, PublicKey, SystemProgram, Transaction, TransactionInstruction } from '@solana/web3.js';
import { Buffer } from 'buffer';

import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { readAppConfig } from '@/config/appConfig';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import {
  createSolanaSimulationDiagnostic, signedSolanaRpc, signedSolanaRpcBatch, type SignedRpcBatchResult,
} from '@/integrations/api/signedSolanaRpc';

import { phoenixClient } from './phoenixClient';
import { PhoenixInsufficientSolError } from './phoenixOrderValidation';

// Perpal's approval ceiling for these two-signature transactions. Solana quotes the actual fee.
export const PHOENIX_NETWORK_FEE_CAP_LAMPORTS = 10_000n;
export const PHOENIX_NETWORK_FEE_CAP_TEXT =
  `${formatAmount(amountFromBaseUnits(PHOENIX_NETWORK_FEE_CAP_LAMPORTS, 9))} SOL`;
export const PHOENIX_MAX_COMPUTE_UNITS = 1_400_000;

const inFlight = new Set<string>();

export async function withPhoenixAction<T>(owner: string, operation: () => Promise<T>): Promise<T> {
  if (inFlight.has(owner)) throw new Error('A Phoenix action is already in progress.');
  inFlight.add(owner);
  try {
    return await operation();
  } finally {
    inFlight.delete(owner);
  }
}

export function isPhoenixActionInProgress(owner: string): boolean {
  return inFlight.has(owner);
}

export type PhoenixRpc = {
  readonly rpcUrl: string;
  readonly signer: GatewayRequestSigner;
  readonly signal?: AbortSignal;
  readonly traceId?: string;
};

type RiseInstruction = {
  readonly programAddress: string;
  readonly accounts: readonly { readonly address: string; readonly role: number }[];
  readonly data: ArrayLike<number>;
};

export function phoenixInstruction(ix: RiseInstruction): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(ix.programAddress),
    keys: ix.accounts.map(({ address, role }) => ({
      pubkey: new PublicKey(address),
      isSigner: role === 2 || role === 3,
      isWritable: role === 1 || role === 3,
    })),
    data: Buffer.from(ix.data),
  });
}

let verifiedExchange: {
  readonly client: ReturnType<typeof phoenixClient>;
  readonly request: ReturnType<typeof fetchVerifiedExchange>;
  expiresAt: number;
} | undefined;

export function verifiedPhoenixClient(origin: string): ReturnType<typeof fetchVerifiedExchange> {
  const client = phoenixClient(origin);
  if (verifiedExchange?.client === client && Date.now() < verifiedExchange.expiresAt) {
    return verifiedExchange.request;
  }
  const request = fetchVerifiedExchange(client);
  const entry = { client, request, expiresAt: Number.POSITIVE_INFINITY };
  verifiedExchange = entry;
  void request.then(() => {
    entry.expiresAt = Date.now() + 10_000;
  }, () => {
    if (verifiedExchange === entry) verifiedExchange = undefined;
  });
  return request;
}

async function fetchVerifiedExchange(client: ReturnType<typeof phoenixClient>) {
  const config = readAppConfig();
  if (!config.ok) throw new Error('Phoenix configuration is unavailable.');
  const { phoenixCentralState, phoenixProgramId, phoenixVault, usdcMint } = config.value.perps;
  const keys = await client.api.exchange().getKeys();
  const [canonicalVault, globalConfig] = await Promise.all([
    client.pda.getGlobalVaultAddress({ mint: keys.canonicalMint as Parameters<typeof client.pda.getGlobalVaultAddress>[0]['mint'] }),
    client.pda.getGlobalConfigurationAddress(),
  ]);
  if (
    client.pda.getProgramAddress() !== phoenixProgramId ||
    keys.globalConfig !== phoenixCentralState ||
    keys.globalConfig !== globalConfig ||
    keys.globalVault !== phoenixVault ||
    keys.globalVault !== canonicalVault
  ) throw new Error('Phoenix mainnet accounts failed verification.');
  return { client, keys, usdcMint };
}

export function verifyPhoenixInstructions(
  instructions: readonly TransactionInstruction[],
  signerAddresses: readonly string[],
): void {
  const config = readAppConfig();
  if (!config.ok) throw new Error('Phoenix configuration is unavailable.');
  const perps = config.value.perps;
  const allowed: readonly string[] = [
    perps.phoenixProgramId, EMBER_PROGRAM_ADDRESS, TOKEN_PROGRAM_ID.toBase58(),
    ASSOCIATED_TOKEN_PROGRAM_ID.toBase58(), SystemProgram.programId.toBase58(),
  ];
  const core = instructions.filter((ix) => ix.programId.toBase58() === perps.phoenixProgramId);
  if (core.length === 0 || core.some((ix) =>
    !ix.keys.some(({ pubkey }) => pubkey.toBase58() === perps.phoenixCentralState)
  ) || instructions.some((ix) =>
    !allowed.includes(ix.programId.toBase58()) ||
    ix.keys.some(({ isSigner, pubkey }) => isSigner && !signerAddresses.includes(pubkey.toBase58()))
  )) {
    throw new Error('The Phoenix transaction requests unexpected accounts or authorities.');
  }
}

export async function phoenixBlockhash(input: PhoenixRpc): Promise<string> {
  return (await phoenixBlockhashLifetime(input)).blockhash;
}

export async function phoenixBlockhashLifetime(input: PhoenixRpc) {
  const { value } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>(
    input, 'getLatestBlockhash', [{ commitment: 'confirmed' }],
  );
  if (!value?.blockhash || !Number.isSafeInteger(value.lastValidBlockHeight) || value.lastValidBlockHeight <= 0) {
    throw new Error('Solana blockhash unavailable.');
  }
  return value;
}

export function unsignedBytes(transaction: Transaction): Uint8Array {
  return transaction.serialize({ requireAllSignatures: false, verifySignatures: false });
}

export function budgetPhoenixInstructions(instructions: readonly TransactionInstruction[], microLamports = 0n) {
  // Set both values before approval, including zero, so the wallet does not insert its own budget.
  const units = Math.min(PHOENIX_MAX_COMPUTE_UNITS, instructions.length * 200_000 + 20_000);
  return [
    ComputeBudgetProgram.setComputeUnitLimit({ units }),
    ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
    ...instructions,
  ];
}

export function assertReviewedInstructions(
  transaction: Transaction,
  payer: string,
  instructions: readonly TransactionInstruction[],
): void {
  if (!transaction.recentBlockhash) throw new Error('The Phoenix transaction has expired.');
  const expected = new Transaction({
    feePayer: new PublicKey(payer),
    recentBlockhash: transaction.recentBlockhash,
  }).add(...instructions);
  if (!expected.serializeMessage().equals(transaction.serializeMessage())) {
    throw new Error('The Phoenix transaction changed after review.');
  }
}

export async function phoenixNetworkFee(transaction: Transaction, input: PhoenixRpc): Promise<bigint> {
  const { value } = await rpc<{ value: number | null }>(input, 'getFeeForMessage', [
    base64.encode(transaction.serializeMessage()), { commitment: 'confirmed' },
  ]);
  return verifiedNetworkFee(value);
}

export async function readPhoenixTraderRent(input: PhoenixRpc, maxPositions: number): Promise<bigint> {
  // Phoenix's trader header, position-map header, and one 40-byte entry for each position slot.
  const bytes = 224 + 16 + maxPositions * 40;
  const lamports = await rpc<number>(input, 'getMinimumBalanceForRentExemption', [bytes, { commitment: 'confirmed' }]);
  if (!Number.isSafeInteger(lamports) || lamports <= 0) throw new Error('Phoenix account rent unavailable.');
  return BigInt(lamports);
}

function verifiedNetworkFee(value: unknown): bigint {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error('The Solana network fee is unavailable.');
  }
  return BigInt(value);
}

export class PhoenixTransactionSimulationError extends Error {
  constructor(readonly exceedsComputeBudget: boolean) {
    super('Solana could not verify this Phoenix transaction. Check your balance and try again.');
  }
}

type SimulatedAccount = {
  readonly lamports: number;
  readonly owner: string;
  readonly data: readonly [string, 'base64'];
};

type Simulation = {
  readonly err: unknown;
  readonly accounts?: readonly (SimulatedAccount | null)[];
  readonly logs?: unknown;
};

export type PhoenixQuoteResponse = {
  readonly context?: { readonly slot?: number };
  readonly value: number | Simulation | null;
};

export function phoenixQuoteRequests(
  transaction: Transaction,
  accounts: readonly string[] = [],
  minimumSlot?: number,
) {
  const context = { commitment: 'confirmed', ...(minimumSlot === undefined ? {} : { minContextSlot: minimumSlot }) };
  return [
    { method: 'getFeeForMessage', params: [base64.encode(transaction.serializeMessage()), context] },
    { method: 'simulateTransaction', params: [
      base64.encode(unsignedBytes(transaction)),
      {
        sigVerify: false, encoding: 'base64', ...context,
        ...(accounts.length > 0 ? { accounts: { encoding: 'base64', addresses: accounts } } : {}),
      },
    ] },
  ] as const;
}

export async function quotePhoenixTransaction(
  transaction: Transaction,
  input: PhoenixRpc,
  accounts: readonly string[] = [],
  minimumSlot?: number,
) {
  return decodePhoenixQuote(await signedSolanaRpcBatch<PhoenixQuoteResponse>({
    ...input, requests: phoenixQuoteRequests(transaction, accounts, minimumSlot),
  }));
}

export function decodePhoenixQuote([fee, simulation]: readonly SignedRpcBatchResult<PhoenixQuoteResponse>[]) {
  if (fee?.ok === false) throw fee.error;
  if (simulation?.ok === false) throw simulation.error;
  const feeLamports = verifiedNetworkFee(fee?.value?.value);
  const simulated = simulation?.value?.value;
  if (simulated == null || typeof simulated !== 'object' || simulated.err === undefined) {
    throw new Error('Transaction simulation unavailable.');
  }
  if (simulated.err !== null) {
    const error = simulated.err;
    if (error === 'InsufficientFundsForFee' || (typeof error === 'object' && 'InsufficientFundsForRent' in error)) {
      throw new PhoenixInsufficientSolError();
    }
    const detail = typeof error === 'object' && 'InstructionError' in error ? error.InstructionError : null;
    if (Array.isArray(detail) && typeof detail[1] === 'object' && detail[1]?.Custom === 1 &&
        Array.isArray(simulated.logs) && simulated.logs.some((line: unknown) =>
          typeof line === 'string' && /^(?:Program log: )?Transfer: insufficient lamports \d+, need \d+$/u.test(line))) {
      throw new PhoenixInsufficientSolError();
    }
    const diagnostic = createSolanaSimulationDiagnostic({ value: simulated });
    if (diagnostic !== null) console.error('[Perpal RPC simulation]', JSON.stringify({ event: 'rejected', ...diagnostic }));
    throw new PhoenixTransactionSimulationError(Array.isArray(detail) && detail[1] === 'ComputationalBudgetExceeded');
  }
  const accountLamports = (simulated.accounts ?? []).map((account) =>
    account === null ? null : BigInt(account.lamports));
  return { feeLamports, accountLamports, accounts: simulated.accounts ?? [] };
}

function rpc<T>(input: PhoenixRpc, method: string, params: readonly unknown[]): Promise<T> {
  return signedSolanaRpc<T>({
    method,
    params: [...params],
    signer: input.signer,
    rpcUrl: input.rpcUrl,
    ...(input.traceId === undefined ? {} : { traceId: input.traceId }),
    ...(input.signal ? { signal: input.signal } : {}),
  });
}
