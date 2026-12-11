import {
  ExtensionType,
  getAccountLen,
  getAssociatedTokenAddressSync,
  getExtensionTypes,
  NATIVE_MINT,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  unpackAccount,
  unpackMint,
} from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { Buffer } from 'buffer';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import {
  StablecoinSwapError,
  isSwapTokenDecimals,
  type SwapToken,
  type SwapTokenAccountSnapshot,
} from '@/integrations/solana/stablecoinSwapTypes';

const TOKEN_ACCOUNT_BYTES = 165;

type RpcAccountInfo = {
  readonly executable: boolean;
  readonly lamports: number;
  readonly owner: string;
};
export type EncodedSwapAccount = RpcAccountInfo & { readonly data: readonly [string, string] };
type SwapMint = { readonly mint: string; readonly decimals: number };

type RpcInput = {
  readonly owner: string;
  readonly rpcUrl: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
};

export async function readNativeSolBalance(input: RpcInput): Promise<bigint> {
  const response = await signedSolanaRpc<{ readonly value: number }>({
    method: 'getBalance',
    params: [input.owner, { commitment: 'confirmed' }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (!Number.isSafeInteger(response.value) || response.value < 0) {
    throw new StablecoinSwapError(
      'Couldn’t check SOL balance.',
      'balance_invalid',
    );
  }
  return BigInt(response.value);
}

export async function readSwapAssetBalance(input: RpcInput & {
  readonly token: SwapToken;
}): Promise<bigint> {
  if (input.token.mint === NATIVE_MINT.toBase58()) return readNativeSolBalance(input);
  const mint = { mint: input.token.mint, decimals: input.token.decimals };
  const terms = await verifySwapMint({ ...input, ...mint });
  return (await readSwapTokenAccount({ ...input, ...mint, tokenProgram: terms.program })).amountBaseUnits;
}

const PASSIVE_MINT_EXTENSIONS = new Set([
  ExtensionType.MetadataPointer, ExtensionType.TokenMetadata, ExtensionType.GroupPointer,
  ExtensionType.TokenGroup, ExtensionType.GroupMemberPointer, ExtensionType.TokenGroupMember,
]);

export async function verifySwapMint(input: Omit<RpcInput, 'owner'> & { readonly mint: string; readonly decimals: number }) {
  if (isNativeSwapMint(input)) return nativeMintTerms;
  const { mint, program } = await readMintAccount(input);
  return verifyMintTerms(mint, program, input.decimals);
}

const nativeMintTerms = { program: TOKEN_PROGRAM_ID, accountBytes: TOKEN_ACCOUNT_BYTES };

function isNativeSwapMint(input: { readonly mint: string; readonly decimals: number }): boolean {
  return input.mint === NATIVE_MINT.toBase58() && input.decimals === 9;
}

/** Verify both SPL mints from one confirmed RPC snapshot when neither side is native SOL. */
export async function verifySwapPairMints(input: Omit<RpcInput, 'owner'> & {
  readonly from: SwapMint;
  readonly to: SwapMint;
}): Promise<readonly [typeof nativeMintTerms, typeof nativeMintTerms]> {
  const { from, to } = input;
  if (isNativeSwapMint(from)) return [nativeMintTerms, await verifySwapMint({ ...input, ...to })];
  if (isNativeSwapMint(to)) return [await verifySwapMint({ ...input, ...from }), nativeMintTerms];
  const { value } = await signedSolanaRpc<{ readonly value: readonly (EncodedSwapAccount | null)[] }>({
    method: 'getMultipleAccounts',
    params: [[from.mint, to.mint], { commitment: 'confirmed', encoding: 'base64' }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (!Array.isArray(value) || value.length !== 2) throw invalidBalance();
  const first = decodeMintAccount(from.mint, value[0] ?? null);
  const second = decodeMintAccount(to.mint, value[1] ?? null);
  return [verifyMintTerms(first.mint, first.program, from.decimals), verifyMintTerms(second.mint, second.program, to.decimals)];
}

function verifyMintTerms(mint: ReturnType<typeof unpackMint>, program: PublicKey, decimals: number) {
  const extended = program.equals(TOKEN_2022_PROGRAM_ID);
  if (!isSwapTokenDecimals(decimals) || mint.decimals !== decimals || (extended &&
      getExtensionTypes(mint.tlvData).some((extension) => !PASSIVE_MINT_EXTENSIONS.has(extension)))) {
    throw new StablecoinSwapError('Token is unsupported.', 'swap_mint_unsupported');
  }
  return { program, accountBytes: extended ? getAccountLen([ExtensionType.ImmutableOwner]) : TOKEN_ACCOUNT_BYTES };
}

export async function readSwapMintAuthorities(input: Omit<RpcInput, 'owner'> & { readonly mint: string }) {
  const { mint } = await readMintAccount(input);
  return { canMint: mint.mintAuthority !== null, canFreeze: mint.freezeAuthority !== null };
}

async function readMintAccount(input: Omit<RpcInput, 'owner'> & { readonly mint: string }) {
  const { value } = await signedSolanaRpc<{ readonly value: EncodedSwapAccount | null }>({
    method: 'getAccountInfo',
    params: [input.mint, { commitment: 'confirmed', encoding: 'base64' }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return decodeMintAccount(input.mint, value);
}

function decodeMintAccount(address: string, value: EncodedSwapAccount | null) {
  try {
    if (value === null || value.executable || value.data[1] !== 'base64') throw invalidBalance();
    const program = new PublicKey(value.owner);
    if (!program.equals(TOKEN_2022_PROGRAM_ID) && !program.equals(TOKEN_PROGRAM_ID)) throw invalidBalance();
    const mint = unpackMint(new PublicKey(address), {
      data: Buffer.from(value.data[0], 'base64'), executable: false, lamports: value.lamports, owner: program,
    }, program);
    if (!mint.isInitialized) throw invalidBalance();
    return { mint, program };
  } catch {
    throw new StablecoinSwapError('Token is unsupported.', 'swap_mint_unsupported');
  }
}

export async function readTokenBalance(input: RpcInput & {
  readonly decimals?: number;
  readonly mint: string;
}): Promise<bigint> {
  return (await readSwapTokenAccount({
    ...input,
    decimals: input.decimals ?? 6,
  })).amountBaseUnits;
}

export async function readSwapTokenAccount(input: RpcInput & {
  readonly decimals: number;
  readonly mint: string;
  readonly tokenProgram?: PublicKey;
}): Promise<SwapTokenAccountSnapshot> {
  const tokenProgram = input.tokenProgram ?? TOKEN_PROGRAM_ID;
  let address: string;
  try {
    address = getAssociatedTokenAddressSync(
      new PublicKey(input.mint),
      new PublicKey(input.owner),
      false,
      tokenProgram,
    ).toBase58();
  } catch {
    throw invalidBalance();
  }
  const account = await signedSolanaRpc<{ readonly value: RpcAccountInfo | null }>({
    method: 'getAccountInfo',
    params: [address, { commitment: 'confirmed', encoding: 'base64' }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });

  if (account.value === null) {
    return { address, amountBaseUnits: 0n, exists: false, lamports: 0n };
  }
  if (
    account.value.executable ||
    account.value.owner !== tokenProgram.toBase58() ||
    !Number.isSafeInteger(account.value.lamports) ||
    account.value.lamports < 0
  ) {
    throw invalidBalance();
  }

  const balance = await signedSolanaRpc<{
    readonly value: { readonly amount: string; readonly decimals: number };
  }>({
    method: 'getTokenAccountBalance',
    params: [address, { commitment: 'confirmed' }],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (
    !Number.isInteger(input.decimals) ||
    input.decimals < 0 ||
    input.decimals > 255 ||
    balance.value.decimals !== input.decimals ||
    !/^\d+$/u.test(balance.value.amount)
  ) {
    throw invalidBalance();
  }

  return {
    address,
    amountBaseUnits: BigInt(balance.value.amount),
    exists: true,
    lamports: BigInt(account.value.lamports),
  };
}

export async function readTokenAccountRent(input: Omit<RpcInput, 'owner'>, accountBytes = TOKEN_ACCOUNT_BYTES): Promise<bigint> {
  const value = await signedSolanaRpc<number>({
    ...swapRentRequest(accountBytes),
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return decodeSwapRent(value);
}

export function swapRentRequest(accountBytes: number) {
  return {
    method: 'getMinimumBalanceForRentExemption',
    params: [accountBytes, { commitment: 'confirmed' }],
  };
}

export function decodeSwapRent(value: unknown): bigint {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new StablecoinSwapError(
      'Couldn’t check account rent.',
      'rent_invalid',
    );
  }
  return BigInt(value);
}

export async function swapTokenAccountExists(input: RpcInput & { readonly mint: string }): Promise<boolean> {
  const owner = new PublicKey(input.owner);
  const mint = new PublicKey(input.mint);
  const program = TOKEN_PROGRAM_ID;
  const address = getAssociatedTokenAddressSync(mint, owner);
  const { value } = await signedSolanaRpc<{ readonly value: EncodedSwapAccount | null }>({
    ...input, method: 'getAccountInfo', params: [address.toBase58(), { commitment: 'confirmed', encoding: 'base64' }],
  });
  return decodeSwapSubmissionAccount(owner, { address, mint, program }, value).exists;
}

type SwapAccountMint = { readonly mint: string; readonly program: string };

export function decodeSwapSubmissionAccount(
  owner: PublicKey,
  { address, mint, program }: { address: PublicKey; mint: PublicKey; program: PublicKey },
  raw: EncodedSwapAccount | null | undefined,
): SwapTokenAccountSnapshot {
  if (raw === null) return { address: address.toBase58(), amountBaseUnits: 0n, exists: false, lamports: 0n };
  if (raw === undefined || raw.executable || raw.owner !== program.toBase58() ||
    raw.data?.[1] !== 'base64' || !Number.isSafeInteger(raw.lamports) || raw.lamports < 0) throw invalidBalance();
  const account = unpackAccount(address, { ...raw, data: Buffer.from(raw.data[0], 'base64'), owner: program }, program);
  if (!account.isInitialized || !account.owner.equals(owner) || !account.mint.equals(mint)) throw invalidBalance();
  return { address: address.toBase58(), amountBaseUnits: account.amount, exists: true, lamports: BigInt(raw.lamports) };
}

/** Read both token accounts and the fee payer from the same confirmed RPC snapshot before signing. */
export async function readSwapSubmissionAccounts(input: RpcInput & {
  readonly from: SwapAccountMint;
  readonly to: SwapAccountMint;
}) {
  const accounts = swapSubmissionAccountsRequest(input);
  const response = await signedSolanaRpc<SwapSubmissionAccountsResponse>({
    ...input, ...accounts.request,
  });
  return decodeSwapSubmissionAccounts(accounts, response);
}

type SwapSubmissionAccountsResponse = { readonly value: readonly (EncodedSwapAccount | null)[] };

export function swapSubmissionAccountsRequest(input: {
  readonly owner: string;
  readonly from: SwapAccountMint;
  readonly to: SwapAccountMint;
}) {
  const owner = new PublicKey(input.owner);
  const accounts = [input.from, input.to].map((token) => {
    const mint = new PublicKey(token.mint);
    const program = new PublicKey(token.program);
    return { mint, program, address: getAssociatedTokenAddressSync(mint, owner, false, program) };
  });
  const request = {
    method: 'getMultipleAccounts',
    params: [[...accounts.map(({ address }) => address.toBase58()), input.owner], {
      commitment: 'confirmed', encoding: 'base64',
    }],
  };
  return { owner, accounts, request };
}

export function decodeSwapSubmissionAccounts(
  { owner, accounts }: ReturnType<typeof swapSubmissionAccountsRequest>,
  { value }: SwapSubmissionAccountsResponse,
) {
  if (!Array.isArray(value) || value.length !== 3) throw invalidBalance();

  const [from, to] = accounts.map((account, index) => decodeSwapSubmissionAccount(owner, account, value[index]));
  const feePayer = value[2];
  const lamports = feePayer === null ? 0 : feePayer?.lamports;
  if (from === undefined || to === undefined || lamports === undefined ||
    !Number.isSafeInteger(lamports) || lamports < 0) throw invalidBalance();
  return { from, to, solBalance: BigInt(lamports) };
}

function invalidBalance(): StablecoinSwapError {
  return new StablecoinSwapError('The token balance is invalid.', 'balance_invalid');
}
