import * as Crypto from 'expo-crypto';
import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpcBatch } from '@/integrations/api/signedSolanaRpc';
import { logTradeTiming } from '@/integrations/observability/tradeTiming';
import {
  writePendingTradeAction,
} from '@/integrations/perps/tradeActionStorage';
import {
  assertStablecoinSwapSolFunding,
  assertStablecoinSwapTransactionUnchanged,
  assertSwapSimulationSuccess,
  MAX_SWAP_NETWORK_FEE_LAMPORTS,
  prepareStablecoinSwap,
  readStablecoinSwapAccounts,
} from '@/integrations/solana/stablecoinSwap';
import {
  decodeSwapSubmissionAccounts,
  readTokenAccountRent,
  swapSubmissionAccountsRequest,
} from '@/integrations/solana/stablecoinSwapBalances';
import { swapRpcValue, swapSimulationRequest } from '@/integrations/solana/stablecoinSwapPreview';
import {
  StablecoinSwapError,
  type StablecoinSwapPlan,
  type SwapAmountMode,
  type SwapToken,
} from '@/integrations/solana/stablecoinSwapTypes';
import { isSwapMint } from '@/integrations/solana/swapExitQuoteProtocol';
import type { SubmittedTransactionResult } from '@/integrations/solana/signedLegacyTransaction';
import {
  signAndSubmitVersionedTransaction,
  type VersionedBlockhashLifetime,
  type VersionedTransactionAuthority,
} from '@/integrations/solana/signedVersionedTransaction';

export const WALLET_SWAP_PLAN_TTL_MS = 30_000;

export type { SwapAsset } from '@/integrations/solana/stablecoinSwapTypes';
export { swapAssetDecimals } from '@/integrations/solana/stablecoinSwapTypes';

export type WalletStablecoinSwapPlan = {
  readonly amountBaseUnits: bigint;
  readonly amountMode: SwapAmountMode;
  readonly expiresAtMs: number;
  readonly from: SwapToken;
  readonly idempotencyKey: string;
  readonly owner: string;
  readonly sourceBalanceBaseUnits: bigint;
  readonly swap: StablecoinSwapPlan;
  readonly to: SwapToken;
};

type PreparationInput = {
  readonly from: SwapToken;
  readonly to: SwapToken;
  readonly owner: string;
  readonly requestSigner: GatewayRequestSigner;
  readonly rpcUrl: string;
  readonly signal: AbortSignal;
  readonly swapBuildUrl: string;
};

export async function prepareWalletStablecoinSwap(
  input: PreparationInput & { readonly amountBaseUnits: bigint },
): Promise<WalletStablecoinSwapPlan> {
  if (input.amountBaseUnits <= 0n) {
    throw new StablecoinSwapError(
      'Enter an amount above 0.',
      'amount_invalid',
    );
  }
  return prepareAmount(input, input.amountBaseUnits, 'exact');
}

export async function prepareMaximumWalletStablecoinSwap(
  input: PreparationInput,
): Promise<WalletStablecoinSwapPlan> {
  const intent = swapIntent(input);
  const accounts = await readStablecoinSwapAccounts(intent);
  const nativeInput = input.from.mint === NATIVE_MINT.toBase58();
  let amount = accounts.inputTokenAccount.amountBaseUnits;
  if (nativeInput) {
    const rpc = { rpcUrl: input.rpcUrl, signer: input.requestSigner, signal: input.signal };
    const [wrappedRent, outputRent] = await Promise.all([
      accounts.inputTokenAccount.exists ? 0n : readTokenAccountRent(rpc, accounts.inputTerms.accountBytes),
      accounts.outputTokenAccount.exists ? 0n : readTokenAccountRent(rpc, accounts.outputTerms.accountBytes),
    ]);
    // Reserve the allowed fee and just the rent required by this pair before asking Jupiter for a route.
    amount = accounts.solBalanceLamports - wrappedRent - outputRent - MAX_SWAP_NETWORK_FEE_LAMPORTS;
    if (amount <= 0n) throw new StablecoinSwapError('Not enough SOL for fees and rent.', 'insufficient_sol');
  }
  if (amount <= 0n) throw insufficientSource(input.from.symbol);
  return prepareAmount(input, amount, 'max', accounts);
}

export async function submitWalletStablecoinSwap(input: {
  readonly plan: WalletStablecoinSwapPlan;
  readonly requestSigner: GatewayRequestSigner;
  readonly rpcUrl: string;
  readonly transactionAuthority: () => Promise<VersionedTransactionAuthority>;
  readonly onCheckpoint?: (signature: string, signedAtMs: number) => void;
}): Promise<SubmittedTransactionResult> {
  const { plan } = input;
  if (Date.now() >= plan.expiresAtMs) throw expiredQuote();
  assertStablecoinSwapTransactionUnchanged(plan.swap);

  const authority = input.transactionAuthority().then((resolved) => {
    assertAuthority(plan, input.requestSigner, resolved);
    return resolved;
  });

  let signedSignature: string | null = null;
  let signedAtMs: number | null = null;
  let acknowledged = false;
  try {
    const result = await signAndSubmitVersionedTransaction({
      approvalExpiresAtMs: plan.expiresAtMs,
      idempotencyKey: plan.idempotencyKey,
      onSigned: async (signature, signedTransactionBase64, lastValidBlockHeight) => {
        const verifiedAtMs = performance.now();
        signedAtMs = verifiedAtMs;
        await writePendingTradeAction({
          amountBaseUnits: plan.amountBaseUnits.toString(),
          expiresAtMs: plan.expiresAtMs,
          idempotencyKey: plan.idempotencyKey,
          kind: 'conversion',
          lastValidBlockHeight,
          owner: plan.owner,
          provider: 'wallet',
          signature,
          signedTransactionBase64,
          skipBroadcastPreflight: true,
          updatedAtMs: Date.now(),
          version: 1,
        });
        signedSignature = signature;
        input.onCheckpoint?.(signature, verifiedAtMs);
      },
      operationLabel: 'wallet token swap',
      owner: plan.owner,
      providerMaxRetries: null,
      reviewedFeeLamports: plan.swap.feeLamports,
      rpcUrl: input.rpcUrl,
      signer: input.requestSigner,
      submissionTimeoutMs: 5_000,
      transaction: plan.swap.transaction,
      transactionAuthority: authority,
      validateBeforeSigning: () => verifySwapForSigning(input),
      waitForConfirmation: false,
    });
    acknowledged = result.status === 'submitted';
    return result;
  } catch (cause) {
    // A lost relay or storage reply cannot tell us what happened to the signed transaction.
    // Recovery consults the durable checkpoint and never asks for another signature.
    if (signedSignature === null) throw cause;
    return { signature: signedSignature, status: 'unknown' };
  } finally {
    if (signedAtMs !== null) {
      logTradeTiming({ action: 'swap', provider: 'wallet', traceId: plan.idempotencyKey },
        'signed_to_acknowledgement', signedAtMs, acknowledged ? 'ok' : signedSignature === null ? 'error' : 'unknown');
    }
  }
}

async function verifySwapForSigning(input: {
  readonly plan: WalletStablecoinSwapPlan;
  readonly requestSigner: GatewayRequestSigner;
  readonly rpcUrl: string;
}): Promise<VersionedBlockhashLifetime> {
  const { plan } = input;
  const startedAtMs = performance.now();
  const accountRead = swapSubmissionAccountsRequest({
    owner: plan.owner,
    from: { mint: plan.swap.inputMint, program: plan.swap.inputTokenProgram },
    to: { mint: plan.swap.outputMint, program: plan.swap.outputTokenProgram },
  });
  const [snapshot, result] = await signedSolanaRpcBatch<unknown>({
    rpcUrl: input.rpcUrl, signer: input.requestSigner, timeoutMs: 5_000, traceId: plan.idempotencyKey,
    requests: [accountRead.request, swapSimulationRequest(plan.swap.transaction.serialize())],
  });
  const accounts = decodeSwapSubmissionAccounts(accountRead, swapRpcValue(snapshot));
  if (Date.now() >= plan.expiresAtMs) throw expiredQuote();
  const { from, to, solBalance } = accounts;
  const nativeInput = plan.from.mint === NATIVE_MINT.toBase58();
  const nativeOutput = plan.to.mint === NATIVE_MINT.toBase58();
  if (!nativeInput && from.amountBaseUnits < plan.amountBaseUnits) throw insufficientSource(plan.from.symbol);
  if (
    (plan.swap.outputTokenAccount.exists && !to.exists) ||
    (nativeInput && (from.amountBaseUnits !== 0n || from.lamports < plan.swap.inputTokenAccount.lamports)) ||
    (nativeOutput && (to.amountBaseUnits !== 0n || to.lamports < plan.swap.outputTokenAccount.lamports))
  ) {
    throw stalePlan('Wallet state changed. Review a fresh swap.');
  }
  assertStablecoinSwapSolFunding(plan.swap.feeLamports, solBalance, plan.swap.rentLamports,
    nativeInput ? plan.amountBaseUnits : 0n, {
      minimumRentLamports: plan.swap.feePayerRentMinimumLamports,
      creditedLamports: plan.swap.refundableRentLamports +
        (nativeOutput ? plan.swap.minimumOutputBaseUnits : 0n),
    });
  const simulation = swapRpcValue<{readonly value: {
    readonly err: unknown;
    readonly replacementBlockhash: VersionedBlockhashLifetime | null;
  }}>(result);
  assertSwapSimulationSuccess(plan.swap.transaction, simulation.value.err);
  const lifetime = simulation.value.replacementBlockhash;
  if (!lifetime || typeof lifetime.blockhash !== 'string' || !isSwapMint(lifetime.blockhash) ||
      !Number.isSafeInteger(lifetime.lastValidBlockHeight) || lifetime.lastValidBlockHeight <= 0) {
    throw expiredQuote();
  }
  logTradeTiming({ action: 'swap', provider: 'wallet', traceId: plan.idempotencyKey }, 'swap_presign_checks', startedAtMs, 'ok');
  return lifetime;
}

function expiredQuote(): StablecoinSwapError {
  return stalePlan('The swap quote expired. Review a fresh quote.');
}

async function prepareAmount(
  input: PreparationInput,
  amountBaseUnits: bigint,
  amountMode: SwapAmountMode,
  accounts?: Awaited<ReturnType<typeof readStablecoinSwapAccounts>>,
): Promise<WalletStablecoinSwapPlan> {
  const idempotencyKey = Crypto.randomUUID();
  const startedAtMs = performance.now();
  const swap = await prepareStablecoinSwap({ ...swapIntent(input), amountBaseUnits, traceId: idempotencyKey }, accounts);
  const sourceBalanceBaseUnits = input.from.mint === NATIVE_MINT.toBase58()
    ? swap.solBalanceLamports
    : swap.inputTokenAccount.amountBaseUnits;
  if (sourceBalanceBaseUnits < amountBaseUnits) {
    throw insufficientSource(input.from.symbol);
  }
  const expiresAtMs = swap.quoteRequestedAtMs + WALLET_SWAP_PLAN_TTL_MS;
  if (Date.now() >= expiresAtMs) {
    throw stalePlan('The swap quote expired. Review a fresh quote.');
  }
  logTradeTiming({ action: 'swap', provider: 'wallet', traceId: idempotencyKey }, 'prepare_transaction', startedAtMs, 'ok');
  return {
    amountBaseUnits,
    amountMode,
    expiresAtMs,
    from: input.from,
    idempotencyKey,
    owner: input.owner,
    sourceBalanceBaseUnits,
    swap,
    to: input.to,
  };
}

function swapIntent(input: PreparationInput) {
  return {
    inputMint: input.from.mint,
    inputSymbol: input.from.symbol,
    inputDecimals: input.from.decimals,
    outputMint: input.to.mint,
    outputSymbol: input.to.symbol,
    outputDecimals: input.to.decimals,
    owner: input.owner,
    rpcUrl: input.rpcUrl,
    signal: input.signal,
    signer: input.requestSigner,
    swapBuildUrl: input.swapBuildUrl,
  };
}

function assertAuthority(
  plan: WalletStablecoinSwapPlan,
  requestSigner: GatewayRequestSigner,
  authority: VersionedTransactionAuthority,
): void {
  let requestSignerIsOwner = false;
  let authorityIsOwner = false;
  try {
    const owner = new PublicKey(plan.owner);
    requestSignerIsOwner = new PublicKey(requestSigner.publicKey).equals(owner);
    authorityIsOwner = new PublicKey(authority.publicKey).equals(owner);
  } catch {
    throw new StablecoinSwapError(
      'Wallet signer unavailable.',
      'signer_mismatch',
    );
  }
  if (requestSignerIsOwner || !authorityIsOwner) {
    throw new StablecoinSwapError(
      'Wallet signer unavailable.',
      'signer_mismatch',
    );
  }
}

function insufficientSource(asset: string): StablecoinSwapError {
  return new StablecoinSwapError(
    `Not enough ${asset}.`,
    'insufficient_balance',
  );
}

function stalePlan(message: string): StablecoinSwapError {
  return new StablecoinSwapError(message, 'quote_stale');
}
