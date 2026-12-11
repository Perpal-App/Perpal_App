import { base64 } from '@scure/base';
import {
  ExtensionType,
  getAccountLen,
  getAccountTypeOfMintType,
  getAssociatedTokenAddressSync,
  getExtensionTypes,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  unpackAccount,
  unpackMint,
} from '@solana/spl-token';
import { Buffer } from 'buffer';
import { PublicKey, Transaction, type AccountInfo } from '@solana/web3.js';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc, signedSolanaRpcBatch } from '@/integrations/api/signedSolanaRpc';
import { DirectWithdrawalError } from '@/integrations/solana/directWithdrawalError';

const UNSUPPORTED_TOKEN_2022_EXTENSIONS = new Set([
  ExtensionType.ConfidentialTransferMint,
  ExtensionType.NonTransferable,
  ExtensionType.TransferFeeConfig,
  ExtensionType.TransferHook,
]);

type WithdrawalRpcAccount = {
  readonly data: readonly [string, 'base64'];
  readonly executable: boolean;
  readonly lamports: number;
  readonly owner: string;
  readonly rentEpoch?: number;
};

export type WithdrawalRpcInput = {
  readonly rpcUrl: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
};

type OwnedTokenAccount = {
  readonly address: string;
  readonly amount: bigint;
  readonly decimals: number;
  readonly programId: string;
};

export async function latestBlockhash(input: WithdrawalRpcInput): Promise<string> {
  const response = await rpc<{ readonly value: { readonly blockhash: string } }>(
    input,
    'getLatestBlockhash',
    [{ commitment: 'confirmed' }],
  );
  return response.value.blockhash;
}

export async function readNativeWithdrawalQuoteInputs(owner: string, input: WithdrawalRpcInput) {
  const commitment = { commitment: 'confirmed' };
  const [blockhash, balance, rent] = await signedSolanaRpcBatch<unknown>({
    ...input,
    requests: [
      { method: 'getLatestBlockhash', params: [commitment] },
      { method: 'getBalance', params: [owner, commitment] },
      { method: 'getMinimumBalanceForRentExemption', params: [0, commitment] },
    ],
  });
  if (blockhash?.ok === false) throw blockhash.error;
  if (balance?.ok === false) throw balance.error;
  if (rent?.ok === false) throw rent.error;
  const hash = (blockhash?.value as { value?: { blockhash?: unknown } } | undefined)?.value?.blockhash;
  const lamports = (balance?.value as { value?: unknown } | undefined)?.value;
  if (typeof hash !== 'string' || hash.length === 0 || typeof lamports !== 'number' || typeof rent?.value !== 'number') {
    throw new DirectWithdrawalError('Couldn’t check the send balance.', 'rpc_invalid');
  }
  return {
    blockhash: hash,
    solBalance: integer(lamports, 'SOL balance'),
    nativeRentMinimum: integer(rent.value, 'account rent'),
  };
}

export async function readSolBalance(
  owner: string,
  input: WithdrawalRpcInput,
): Promise<bigint> {
  const response = await rpc<{ readonly value: number }>(
    input,
    'getBalance',
    [owner, { commitment: 'confirmed' }],
  );
  return integer(response.value, 'SOL balance');
}

async function readAccounts(
  addresses: readonly string[],
  input: WithdrawalRpcInput,
): Promise<readonly (WithdrawalRpcAccount | null)[]> {
  const response = await rpc<{ readonly value: readonly (WithdrawalRpcAccount | null)[] }>(
    input,
    'getMultipleAccounts',
    [addresses, { commitment: 'confirmed', encoding: 'base64' }],
  );
  if (!Array.isArray(response.value) || response.value.length !== addresses.length) {
    throw new DirectWithdrawalError('Couldn’t check the send accounts.', 'rpc_invalid');
  }
  return response.value;
}

export async function readWithdrawalTokenDetails(input: WithdrawalRpcInput & {
  readonly mint: PublicKey;
  readonly owner: PublicKey;
  readonly destination: PublicKey;
  readonly decimals: number;
}) {
  const mintAddress = input.mint.toBase58();
  const [ownedAccounts, destination] = await Promise.all([
    readOwnedTokenAccounts(input.owner.toBase58(), mintAddress, input),
    readWithdrawalTokenDestination(input, mintAddress),
  ]);
  return { ...destination, ownedAccounts };
}

async function readWithdrawalTokenDestination(input: WithdrawalRpcInput & {
  readonly mint: PublicKey;
  readonly destination: PublicKey;
  readonly decimals: number;
}, mintAddress: string) {
  const destinationAccounts = [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID].map(
    (program) => getAssociatedTokenAddressSync(input.mint, input.destination, false, program),
  );
  // Read both possible recipient ATAs with the mint. The mint owner selects the applicable ATA.
  const [mintAccount, legacyAccount, token2022Account] = await readAccounts([
    mintAddress, ...destinationAccounts.map((account) => account.toBase58()),
  ], input);
  if (mintAccount == null || mintAccount.executable) {
    throw new DirectWithdrawalError('Token not found.', 'mint_invalid');
  }
  const programId = tokenProgram(mintAccount.owner);
  const mintState = unpackMint(input.mint, accountInfo(mintAccount), programId);
  if (mintState.decimals !== input.decimals || !mintState.isInitialized) {
    throw new DirectWithdrawalError('Token details changed.', 'mint_invalid');
  }
  const extensions = getExtensionTypes(mintState.tlvData);
  if (extensions.some(
    (extension) => UNSUPPORTED_TOKEN_2022_EXTENSIONS.has(extension),
  )) {
    throw new DirectWithdrawalError('Token can’t be sent in-app.', 'token_rules_unsupported');
  }

  const extended = programId.equals(TOKEN_2022_PROGRAM_ID);
  const destinationAccount = destinationAccounts[extended ? 1 : 0]!;
  const targetAccount = (extended ? token2022Account : legacyAccount) ?? null;
  const accountBytes = getAccountLen(extended ? [
    ExtensionType.ImmutableOwner, ...extensions.map(getAccountTypeOfMintType),
  ] : []);
  const rentLamports = targetAccount === null ? await minimumRent(accountBytes, input) : 0n;
  return { accountBytes, destinationAccount, programId, rentLamports, targetAccount };
}

export async function readSplWithdrawalBalances(input: WithdrawalRpcInput & {
  readonly destinationAccount: string;
  readonly feePayer: string;
  readonly mint: string;
  readonly owner: string;
  readonly sources: readonly string[];
  readonly tokenProgramId: string;
}) {
  const [payer, destination, ...sources] = await readAccounts([
    input.feePayer, input.destinationAccount, ...input.sources,
  ], input);
  const program = tokenProgram(input.tokenProgramId);
  const owner = new PublicKey(input.owner);
  const mint = new PublicKey(input.mint);
  const tokenBalances = sources.map((source, index) => {
    if (source === null || source.executable || source.owner !== input.tokenProgramId) {
      throw new DirectWithdrawalError('Token account changed.', 'balance_changed');
    }
    const account = unpackAccount(new PublicKey(input.sources[index]!), accountInfo(source), program);
    if (!account.isInitialized || account.isFrozen || !account.owner.equals(owner) || !account.mint.equals(mint)) {
      throw new DirectWithdrawalError('Token account changed.', 'balance_changed');
    }
    return account.amount;
  });
  if (destination != null && (destination.executable || destination.owner !== input.tokenProgramId)) {
    throw new DirectWithdrawalError('Destination account invalid.', 'destination_invalid');
  }
  return {
    destinationExists: destination != null,
    solBalance: integer(payer?.lamports ?? 0, 'SOL balance'),
    tokenBalances,
  };
}

async function readOwnedTokenAccounts(
  owner: string,
  mint: string,
  input: WithdrawalRpcInput,
): Promise<readonly OwnedTokenAccount[]> {
  const response = await rpc<{
    readonly value: readonly {
      readonly pubkey: string;
      readonly account: { readonly owner: string; readonly data: unknown };
    }[];
  }>(
    input,
    'getTokenAccountsByOwner',
    [owner, { mint }, { commitment: 'confirmed', encoding: 'jsonParsed' }],
  );

  return response.value.map((entry) => {
    const data = record(entry.account.data);
    const parsed = record(data.parsed);
    const info = record(parsed.info);
    const tokenAmount = record(info.tokenAmount);
    if (
      info.owner !== owner ||
      info.mint !== mint ||
      typeof tokenAmount.amount !== 'string' ||
      !/^\d+$/u.test(tokenAmount.amount) ||
      !Number.isInteger(tokenAmount.decimals)
    ) {
      throw new DirectWithdrawalError('Token account invalid.', 'balance_invalid');
    }
    return {
      address: new PublicKey(entry.pubkey).toBase58(),
      amount: BigInt(tokenAmount.amount),
      decimals: tokenAmount.decimals as number,
      programId: new PublicKey(entry.account.owner).toBase58(),
    };
  }).sort((left, right) => left.address.localeCompare(right.address));
}

export async function minimumRent(bytes: number, input: WithdrawalRpcInput): Promise<bigint> {
  return integer(await rpc<number>(
    input,
    'getMinimumBalanceForRentExemption',
    [bytes, { commitment: 'confirmed' }],
  ), 'token-account rent');
}

export async function transactionFee(
  transaction: Transaction,
  input: WithdrawalRpcInput,
): Promise<bigint> {
  const response = await rpc<{ readonly value: number | null }>(
    input,
    'getFeeForMessage',
    [base64.encode(transaction.serializeMessage()), { commitment: 'confirmed' }],
  );
  if (response.value === null) {
    throw new DirectWithdrawalError('Couldn’t check the fee.', 'fee_invalid');
  }
  return integer(response.value, 'network fee');
}

export async function simulate(
  transaction: Transaction,
  input: WithdrawalRpcInput,
): Promise<void> {
  const response = await rpc<{ readonly value: { readonly err: unknown } }>(
    input,
    'simulateTransaction',
    [
      base64.encode(transaction.serialize({ requireAllSignatures: false, verifySignatures: false })),
      { commitment: 'confirmed', encoding: 'base64', sigVerify: false },
    ],
  );
  if (response.value.err !== null) {
    throw new DirectWithdrawalError(
      'Preview failed. Nothing sent.',
      'simulation_failed',
    );
  }
}

function tokenProgram(owner: string): PublicKey {
  if (owner === TOKEN_PROGRAM_ID.toBase58()) return TOKEN_PROGRAM_ID;
  if (owner === TOKEN_2022_PROGRAM_ID.toBase58()) return TOKEN_2022_PROGRAM_ID;
  throw new DirectWithdrawalError('Not an SPL token.', 'mint_invalid');
}

function accountInfo(value: WithdrawalRpcAccount): AccountInfo<Buffer> {
  return {
    data: Buffer.from(base64.decode(value.data[0])),
    executable: value.executable,
    lamports: Number(integer(value.lamports, 'mint account balance')),
    owner: new PublicKey(value.owner),
    ...(value.rentEpoch === undefined ? {} : { rentEpoch: value.rentEpoch }),
  };
}

export function publicKey(value: string, label: string): PublicKey {
  try {
    return new PublicKey(value);
  } catch {
    throw new DirectWithdrawalError(`${label} is invalid.`, 'address_invalid');
  }
}

function integer(value: number, label: string): bigint {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new DirectWithdrawalError(`Solana sent a bad ${label}.`, 'rpc_invalid');
  }
  return BigInt(value);
}

async function rpc<T>(input: WithdrawalRpcInput, method: string, params: unknown): Promise<T> {
  return signedSolanaRpc<T>({
    method,
    params,
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new DirectWithdrawalError('Token account invalid.', 'balance_invalid');
  }
  return value as Record<string, unknown>;
}
