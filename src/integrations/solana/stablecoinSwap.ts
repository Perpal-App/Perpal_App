import { base64 } from '@scure/base';
import { Buffer } from 'buffer';
import { NATIVE_MINT } from '@solana/spl-token';
import {
  ComputeBudgetProgram,
  PublicKey,
  TransactionMessage,
  type AddressLookupTableAccount,
  VersionedTransaction,
} from '@solana/web3.js';

import {
  postSignedGatewayRequest,
  type GatewayRequestSigner,
} from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import {
  readSwapSubmissionAccounts,
  readTokenAccountRent,
  verifySwapMint,
} from '@/integrations/solana/stablecoinSwapBalances';
import {
  decodeStablecoinSwapBuildResponse,
  type DecodedStablecoinSwapBuild,
  type SwapBuildResponse,
} from '@/integrations/solana/stablecoinSwapBuildResponse';
import { readVerifiedStablecoinSwapLookupTables } from '@/integrations/solana/stablecoinSwapLookupTables';
import {
  MAX_V0_SWAP_ACCOUNT_LOCKS,
  StablecoinSwapError,
  swapAssetDecimals,
  type StablecoinSwapPlan,
  type SwapAsset,
  type SwapTokenAccountSnapshot,
} from '@/integrations/solana/stablecoinSwapTypes';

const MAX_COMPUTE_UNITS = 1_400_000;
export const MAX_SWAP_NETWORK_FEE_LAMPORTS = 2_000_000n;

type PrepareSwapInput = {
  readonly amountBaseUnits: bigint;
  readonly inputMint: string;
  readonly inputSymbol: string;
  readonly inputDecimals?: number;
  readonly outputMint: string;
  readonly outputSymbol: string;
  readonly outputDecimals?: number;
  readonly owner: string;
  readonly rpcUrl: string;
  readonly signal?: AbortSignal;
  readonly signer: GatewayRequestSigner;
  readonly swapBuildUrl: string;
};

export {
  readTokenBalance,
  readNativeSolBalance,
  readSwapAssetBalance,
} from '@/integrations/solana/stablecoinSwapBalances';
export {
  StablecoinSwapError,
  swapAssetDecimals,
  type StablecoinSwapPlan,
  type SwapAsset,
} from '@/integrations/solana/stablecoinSwapTypes';
export { hasValidSwapRouteWeights } from '@/integrations/solana/stablecoinSwapBuildResponse';

export async function prepareStablecoinSwap(
  input: PrepareSwapInput,
): Promise<StablecoinSwapPlan> {
  validateSwapIntent(input);
  const owner = publicKey(input.owner);
  const inputMint = publicKey(input.inputMint);
  const outputMint = publicKey(input.outputMint);
  const inputDecimals = input.inputDecimals ?? swapAssetDecimals(input.inputSymbol as SwapAsset);
  const outputDecimals = input.outputDecimals ?? swapAssetDecimals(input.outputSymbol as SwapAsset);
  const [{ inputTerms, outputTerms, inputTokenAccount, outputTokenAccount, solBalanceLamports },
    { response, lookupTables, quoteRequestedAtMs }] = await Promise.all([
    readSwapAccounts(input, inputDecimals, outputDecimals),
    requestSwapBuild(input),
  ]);
  assertWrappedSolAccountEmpty(input, inputTokenAccount, outputTokenAccount);

  const decoded = decodeStablecoinSwapBuildResponse({
    amountBaseUnits: input.amountBaseUnits,
    inputMint,
    inputMintAddress: input.inputMint,
    inputSymbol: input.inputSymbol,
    inputTokenProgram: inputTerms.program,
    inputTokenAccount,
    outputMint,
    outputMintAddress: input.outputMint,
    outputSymbol: input.outputSymbol,
    outputTokenProgram: outputTerms.program,
    outputTokenAccount,
    owner,
    response,
  });
  const previewTransaction = buildTransaction(decoded, lookupTables, owner, MAX_COMPUTE_UNITS);
  const simulationRead = signedSolanaRpc<{
    readonly value: { readonly err: unknown; readonly unitsConsumed?: number };
  }>({
    method: 'simulateTransaction',
    params: [
      base64.encode(previewTransaction.serialize()),
      {
        commitment: 'confirmed',
        encoding: 'base64',
        replaceRecentBlockhash: true,
        sigVerify: false,
      },
    ],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    timeoutMs: 12_000,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  // A low balance still gets its funding error, even if simulation fails first.
  void simulationRead.catch(() => undefined);
  const [rent, previewFee] = await Promise.all([
    resolveSwapRent({
      decoded,
      input,
      inputTokenAccount,
      outputTokenAccount,
      inputAccountBytes: inputTerms.accountBytes,
      outputAccountBytes: outputTerms.accountBytes,
    }),
    feeForMessage(previewTransaction, input),
  ]);
  const nativeInputLamports = inputMint.equals(NATIVE_MINT)
    ? input.amountBaseUnits
    : 0n;
  assertStablecoinSwapSolFunding(
    previewFee,
    solBalanceLamports,
    rent.total,
    nativeInputLamports,
  );

  const simulation = await simulationRead;
  if (
    simulation.value.err !== null ||
    simulation.value.unitsConsumed === undefined ||
    !Number.isSafeInteger(simulation.value.unitsConsumed) ||
    simulation.value.unitsConsumed <= 0
  ) {
    throw new StablecoinSwapError(
      'Preview failed. Nothing signed.',
      'simulation_failed',
    );
  }

  const computeUnits = Math.min(
    MAX_COMPUTE_UNITS,
    Math.ceil(simulation.value.unitsConsumed * 1.15),
  );
  const transaction = buildTransaction(decoded, lookupTables, owner, computeUnits);
  const feeLamports = feeNumberToBigInt(await feeForMessage(transaction, input));
  assertStablecoinSwapSolFunding(
    feeLamports,
    solBalanceLamports,
    rent.total,
    nativeInputLamports,
  );
  const requiredSolLamports = feeLamports + rent.total + nativeInputLamports;
  const wrapped = wrappedSolSnapshot(
    input,
    inputTokenAccount,
    outputTokenAccount,
  );
  const refundableRentLamports = wrapped?.exists
    ? wrapped.lamports
    : rent.temporary;
  const conservativeSolProceeds = outputMint.equals(NATIVE_MINT)
    ? decoded.minimumOutputBaseUnits
    : 0n;

  return {
    amountBaseUnits: input.amountBaseUnits,
    createsTokenAccount:
      decoded.createsInputTokenAccount || decoded.createsOutputTokenAccount,
    estimatedEndingSolLamports:
      solBalanceLamports - requiredSolLamports +
      refundableRentLamports + conservativeSolProceeds,
    expectedOutputBaseUnits: decoded.expectedOutputBaseUnits,
    feeLamports,
    inputDecimals,
    inputMint: input.inputMint,
    inputTokenProgram: inputTerms.program.toBase58(),
    inputSymbol: input.inputSymbol,
    inputTokenAccount,
    lastValidBlockHeight: decoded.lastValidBlockHeight,
    minimumOutputBaseUnits: decoded.minimumOutputBaseUnits,
    outputDecimals,
    outputMint: input.outputMint,
    outputTokenProgram: outputTerms.program.toBase58(),
    outputSymbol: input.outputSymbol,
    outputTokenAccount,
    persistentRentLamports: rent.persistent,
    quoteRequestedAtMs,
    refundableRentLamports,
    rentLamports: rent.total,
    reviewedMessage: transaction.message.serialize(),
    requiredSolLamports,
    slippageBps: response.slippageBps,
    solBalanceLamports,
    temporaryRentLamports: rent.temporary,
    transaction,
  };
}

async function readSwapAccounts(input: PrepareSwapInput, inputDecimals: number, outputDecimals: number) {
  const [inputTerms, outputTerms] = await Promise.all([
    verifySwapMint({ ...input, mint: input.inputMint, decimals: inputDecimals }),
    verifySwapMint({ ...input, mint: input.outputMint, decimals: outputDecimals }),
  ]);
  const { from, to, solBalance } = await readSwapSubmissionAccounts({
    ...input,
    from: { mint: input.inputMint, program: inputTerms.program.toBase58() },
    to: { mint: input.outputMint, program: outputTerms.program.toBase58() },
  });
  return {
    inputTerms, outputTerms, inputTokenAccount: from, outputTokenAccount: to, solBalanceLamports: solBalance,
  };
}

async function requestSwapBuild(input: PrepareSwapInput) {
  const quoteRequestedAtMs = Date.now();
  const response = await postSignedGatewayRequest<SwapBuildResponse>({
    body: {
      amount: input.amountBaseUnits.toString(),
      inputMint: input.inputMint,
      outputMint: input.outputMint,
      taker: input.owner,
    },
    cluster: 'mainnet',
    operation: 'swap.build',
    signer: input.signer,
    timeoutMs: 10_000,
    url: input.swapBuildUrl,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (response.inputMint !== input.inputMint || response.outputMint !== input.outputMint ||
    response.inAmount !== input.amountBaseUnits.toString()) throw invalidPlan();

  const lookupTables = await readVerifiedStablecoinSwapLookupTables({
    ...input, mappings: response.addressesByLookupTableAddress,
  });
  return { response, lookupTables, quoteRequestedAtMs };
}

export function assertStablecoinSwapTransactionUnchanged(
  plan: StablecoinSwapPlan,
): void {
  if (
    !Buffer.from(plan.transaction.message.serialize()).equals(
      Buffer.from(plan.reviewedMessage),
    )
  ) {
    throw new StablecoinSwapError(
      'Quote changed. Try again.',
      'transaction_mismatch',
    );
  }
}

export function assertStablecoinSwapSolFunding(
  feeLamports: number | bigint | null,
  solBalanceLamports: number | bigint,
  rentLamports: number | bigint,
  nativeInputLamports: bigint = 0n,
): asserts feeLamports is number | bigint {
  const fee = safeLamports(feeLamports);
  const balance = safeLamports(solBalanceLamports);
  const rent = safeLamports(rentLamports);
  if (
    fee === null ||
    balance === null ||
    rent === null ||
    nativeInputLamports < 0n ||
    fee > MAX_SWAP_NETWORK_FEE_LAMPORTS
  ) {
    throw new StablecoinSwapError(
      'Couldn’t check the fee.',
      'fee_invalid',
    );
  }
  if (balance < fee + rent + nativeInputLamports) {
    throw new StablecoinSwapError(
      nativeInputLamports > 0n
        ? 'Not enough SOL with the fee.'
        : rent > 0n
          ? 'Add SOL for rent and fee.'
          : 'Add SOL for the fee.',
      'insufficient_sol',
    );
  }
}

async function resolveSwapRent(input: {
  readonly decoded: DecodedStablecoinSwapBuild;
  readonly input: PrepareSwapInput;
  readonly inputTokenAccount: SwapTokenAccountSnapshot;
  readonly outputTokenAccount: SwapTokenAccountSnapshot;
  readonly inputAccountBytes: number;
  readonly outputAccountBytes: number;
}): Promise<{
  readonly persistent: bigint;
  readonly temporary: bigint;
  readonly total: bigint;
}> {
  const createsMissingInput =
    input.decoded.createsInputTokenAccount && !input.inputTokenAccount.exists;
  const createsMissingOutput =
    input.decoded.createsOutputTokenAccount && !input.outputTokenAccount.exists;
  if (!createsMissingInput && !createsMissingOutput) {
    return { persistent: 0n, temporary: 0n, total: 0n };
  }
  const rpc = {
    rpcUrl: input.input.rpcUrl,
    signer: input.input.signer,
    ...(input.input.signal === undefined ? {} : { signal: input.input.signal }),
  };
  const [inputRent, outputRent] = await Promise.all([
    createsMissingInput ? readTokenAccountRent(rpc, input.inputAccountBytes) : 0n,
    createsMissingOutput ? readTokenAccountRent(rpc, input.outputAccountBytes) : 0n,
  ]);
  const temporary = input.input.inputMint === NATIVE_MINT.toBase58() ? inputRent
    : input.input.outputMint === NATIVE_MINT.toBase58() ? outputRent : 0n;
  const persistent = inputRent + outputRent - temporary;
  return { persistent, temporary, total: persistent + temporary };
}

function buildTransaction(
  build: DecodedStablecoinSwapBuild,
  lookupTables: readonly AddressLookupTableAccount[],
  owner: PublicKey,
  computeUnits: number,
): VersionedTransaction {
  const message = new TransactionMessage({
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }),
      ...build.instructions,
    ],
    payerKey: owner,
    recentBlockhash: build.blockhash,
  }).compileToV0Message([...lookupTables]);
  if (message.staticAccountKeys.length + message.numAccountKeysFromLookups > MAX_V0_SWAP_ACCOUNT_LOCKS) {
    throw new StablecoinSwapError('No swap route fits.', 'swap_route_unavailable');
  }
  return new VersionedTransaction(message);
}

async function feeForMessage(
  transaction: VersionedTransaction,
  input: Pick<PrepareSwapInput, 'rpcUrl' | 'signal' | 'signer'>,
): Promise<number | null> {
  const fee = await signedSolanaRpc<{ readonly value: number | null }>({
    method: 'getFeeForMessage',
    params: [
      base64.encode(transaction.message.serialize()),
      { commitment: 'confirmed' },
    ],
    rpcUrl: input.rpcUrl,
    signer: input.signer,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  return fee.value;
}

function validateSwapIntent(input: PrepareSwapInput): void {
  if (
    input.amountBaseUnits <= 0n ||
    input.inputMint === input.outputMint
  ) {
    throw invalidPlan();
  }
}

function assertWrappedSolAccountEmpty(
  input: PrepareSwapInput,
  inputAccount: SwapTokenAccountSnapshot,
  outputAccount: SwapTokenAccountSnapshot,
): void {
  const wrapped = wrappedSolSnapshot(input, inputAccount, outputAccount);
  if (wrapped !== null && wrapped.amountBaseUnits !== 0n) {
    throw new StablecoinSwapError(
      'Unwrap your WSOL first.',
      'wsol_balance_present',
    );
  }
}

function wrappedSolSnapshot(
  input: PrepareSwapInput,
  inputAccount: SwapTokenAccountSnapshot,
  outputAccount: SwapTokenAccountSnapshot,
): SwapTokenAccountSnapshot | null {
  if (input.inputMint === NATIVE_MINT.toBase58()) return inputAccount;
  return input.outputMint === NATIVE_MINT.toBase58() ? outputAccount : null;
}

function publicKey(value: string): PublicKey {
  try {
    return new PublicKey(value);
  } catch {
    throw invalidPlan();
  }
}

function feeNumberToBigInt(value: number | null): bigint {
  const fee = safeLamports(value);
  if (fee === null) {
    throw new StablecoinSwapError(
      'Couldn’t check the fee.',
      'fee_invalid',
    );
  }
  return fee;
}

function safeLamports(value: number | bigint | null): bigint | null {
  if (typeof value === 'bigint') return value >= 0n ? value : null;
  return value !== null && Number.isSafeInteger(value) && value >= 0
    ? BigInt(value)
    : null;
}

function invalidPlan(): StablecoinSwapError {
  return new StablecoinSwapError(
    'Swap changed. Try again.',
    'plan_invalid',
  );
}
