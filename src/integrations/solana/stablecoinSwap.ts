import { base64 } from '@scure/base';
import { Buffer } from 'buffer';
import { NATIVE_MINT } from '@solana/spl-token';
import {
  ComputeBudgetProgram,
  PACKET_DATA_SIZE,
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
import { isJupiterSlippage, jupiterRouteIndex, SWAP_PRICE_MOVED, SWAP_PRICE_MOVED_MESSAGE } from '@/integrations/solana/jupiterSwapFailure';
import {
  readSwapSubmissionAccounts,
  readTokenAccountRent,
  verifySwapPairMints,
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
import { describeTransactionFailure } from '@/integrations/solana/transactionConfirmation';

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
  verifiedAccounts?: Awaited<ReturnType<typeof readStablecoinSwapAccounts>>,
): Promise<StablecoinSwapPlan> {
  validateSwapIntent(input);
  const owner = publicKey(input.owner);
  const inputMint = publicKey(input.inputMint);
  const outputMint = publicKey(input.outputMint);
  const inputDecimals = input.inputDecimals ?? swapAssetDecimals(input.inputSymbol as SwapAsset);
  const outputDecimals = input.outputDecimals ?? swapAssetDecimals(input.outputSymbol as SwapAsset);
  const [{ inputTerms, outputTerms, inputTokenAccount, outputTokenAccount, solBalanceLamports },
    { response, lookupTables, quoteRequestedAtMs }] = await Promise.all([
    verifiedAccounts ?? readStablecoinSwapAccounts(input),
    requestSwapBuild(input),
  ]);
  if (solBalanceLamports === 0n) throw new StablecoinSwapError('Add SOL for the fee.', 'insufficient_sol');
  if (!inputMint.equals(NATIVE_MINT) && inputTokenAccount.amountBaseUnits < input.amountBaseUnits) {
    throw new StablecoinSwapError('Not enough tokens to swap.', 'insufficient_balance');
  }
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
  // Measure compute without charging the temporary maximum compute limit at the route's priority price.
  const previewTransaction = buildTransaction({
    ...decoded,
    instructions: decoded.instructions.filter(({ programId }) => !programId.equals(ComputeBudgetProgram.programId)),
  }, lookupTables, owner, MAX_COMPUTE_UNITS);
  const previewBytes = serializeSwapPreview(previewTransaction);
  const [rent, previewFee, feePayerRentMinimumLamports] = await Promise.all([
    resolveSwapRent({
      decoded,
      input,
      inputTokenAccount,
      outputTokenAccount,
      inputAccountBytes: inputTerms.accountBytes,
      outputAccountBytes: outputTerms.accountBytes,
    }),
    feeForMessage(previewTransaction, input),
    readTokenAccountRent(input, 0),
  ]);
  const nativeInputLamports = inputMint.equals(NATIVE_MINT) ? input.amountBaseUnits : 0n;
  const wrapped = wrappedSolSnapshot(input, inputTokenAccount, outputTokenAccount);
  const refundableRentLamports = wrapped?.exists ? wrapped.lamports : rent.temporary;
  const conservativeSolProceeds = outputMint.equals(NATIVE_MINT) ? decoded.minimumOutputBaseUnits : 0n;
  const creditedLamports = refundableRentLamports + conservativeSolProceeds;
  const feePayer = { minimumRentLamports: feePayerRentMinimumLamports, creditedLamports };

  assertStablecoinSwapSolFunding(previewFee, solBalanceLamports, rent.total, nativeInputLamports, feePayer);
  // Funding can change on chain between the snapshot and simulation. Classify that rejection locally.
  const simulation = await signedSolanaRpc<{
    readonly value: { readonly err: unknown; readonly unitsConsumed?: number };
  }>({
    method: 'simulateTransaction',
    params: [
      base64.encode(previewBytes),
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
    logSimulationFailure: false,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  assertSwapSimulationSuccess(previewTransaction, simulation.value.err);
  if (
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
  assertStablecoinSwapSolFunding(feeLamports, solBalanceLamports, rent.total, nativeInputLamports, feePayer);
  const requiredSolLamports = feeLamports + rent.total + nativeInputLamports;

  return {
    amountBaseUnits: input.amountBaseUnits,
    createsTokenAccount:
      decoded.createsInputTokenAccount || decoded.createsOutputTokenAccount,
    estimatedEndingSolLamports: solBalanceLamports - requiredSolLamports + creditedLamports,
    expectedOutputBaseUnits: decoded.expectedOutputBaseUnits,
    feeLamports,
    feePayerRentMinimumLamports,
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
    slippageBps: response.slippageBps,
    solBalanceLamports,
    temporaryRentLamports: rent.temporary,
    transaction,
  };
}

export async function readStablecoinSwapAccounts(input: Omit<PrepareSwapInput, 'amountBaseUnits'>) {
  const inputDecimals = input.inputDecimals ?? swapAssetDecimals(input.inputSymbol as SwapAsset);
  const outputDecimals = input.outputDecimals ?? swapAssetDecimals(input.outputSymbol as SwapAsset);
  const [inputTerms, outputTerms] = await verifySwapPairMints({
    ...input,
    from: { mint: input.inputMint, decimals: inputDecimals },
    to: { mint: input.outputMint, decimals: outputDecimals },
  });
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
  if (response == null || response.inputMint !== input.inputMint || response.outputMint !== input.outputMint ||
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
  feePayer?: { readonly minimumRentLamports: bigint; readonly creditedLamports: bigint },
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
  const upfront = fee + rent + nativeInputLamports;
  if (balance < upfront) {
    throw new StablecoinSwapError(
      nativeInputLamports > 0n
        ? 'Not enough SOL with the fee.'
        : rent > 0n
          ? 'Add SOL for rent and fee.'
          : 'Add SOL for the fee.',
      'insufficient_sol',
    );
  }
  if (feePayer !== undefined) {
    const afterFee = balance - fee;
    const afterSwap = balance - upfront + feePayer.creditedLamports;
    if (violatesRentMinimum(balance, afterFee, feePayer.minimumRentLamports) ||
      violatesRentMinimum(afterFee, afterSwap, feePayer.minimumRentLamports)) {
      throw new StablecoinSwapError('Add SOL for rent and fee.', 'insufficient_sol');
    }
  }
}

function violatesRentMinimum(before: bigint, after: bigint, minimum: bigint): boolean {
  // A legacy rent-paying account can spend down, but a funded account cannot enter that state.
  return after > 0n && after < minimum && (before >= minimum || after > before);
}

export function assertSwapSimulationSuccess(transaction: VersionedTransaction, error: unknown): void {
  if (error === null) return;
  const failure = describeTransactionFailure(error);
  if (typeof error === 'object' && 'InsufficientFundsForRent' in error) {
    const rent = error.InsufficientFundsForRent;
    if (typeof rent === 'object' && rent !== null && 'account_index' in rent && rent.account_index === 0) {
      throw new StablecoinSwapError('Add SOL for rent and fee.', 'insufficient_sol');
    }
  }
  if (failure.errorType === 'InsufficientFundsForFee' || failure.errorType === 'AccountNotFound') {
    throw new StablecoinSwapError('Add SOL for the fee.', 'insufficient_sol');
  }
  if (isJupiterSlippage(failure, jupiterRouteIndex(transaction))) {
    throw new StablecoinSwapError(SWAP_PRICE_MOVED_MESSAGE, SWAP_PRICE_MOVED);
  }
  throw new StablecoinSwapError('Preview failed. Nothing signed.', 'simulation_failed');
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
  const hasPrice = build.instructions.some(({ programId }) => programId.equals(ComputeBudgetProgram.programId));
  const message = new TransactionMessage({
    instructions: [
      ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }),
      // Keep the reviewed fee in the signed message when Jupiter supplies no priority price.
      ...(hasPrice ? [] : [ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 0n })]),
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
): Promise<number> {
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
  if (fee.value === null) {
    throw new StablecoinSwapError('Quote expired. Refreshing.', 'quote_stale');
  }
  return fee.value;
}

function serializeSwapPreview(transaction: VersionedTransaction): Uint8Array {
  try {
    const bytes = transaction.serialize();
    if (bytes.length <= PACKET_DATA_SIZE) return bytes;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  throw new StablecoinSwapError('No swap route fits.', 'swap_route_unavailable');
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
