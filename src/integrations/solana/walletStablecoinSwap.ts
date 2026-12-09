import * as Crypto from 'expo-crypto';
import { base64 } from '@scure/base';
import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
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
} from '@/integrations/solana/stablecoinSwap';
import {
  readNativeSolBalance,
  readSwapAssetBalance,
  readSwapSubmissionAccounts,
  readTokenAccountRent,
} from '@/integrations/solana/stablecoinSwapBalances';
import {
  StablecoinSwapError,
  type StablecoinSwapPlan,
  type SwapAmountMode,
  type SwapToken,
  type SwapTokenAccountSnapshot,
} from '@/integrations/solana/stablecoinSwapTypes';
import type { SubmittedTransactionResult } from '@/integrations/solana/signedLegacyTransaction';
import {
  signAndSubmitVersionedTransaction,
  type VersionedTransactionAuthority,
} from '@/integrations/solana/signedVersionedTransaction';

export const WALLET_SWAP_PLAN_TTL_MS = 30_000;
const MAX_PREPARATION_ATTEMPTS = 4;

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
  input: PreparationInput & { readonly preferredAmountBaseUnits?: bigint },
): Promise<WalletStablecoinSwapPlan> {
  const rpc = { owner: input.owner, rpcUrl: input.rpcUrl, signer: input.requestSigner, signal: input.signal };
  if (input.from.mint !== NATIVE_MINT.toBase58()) {
    const sourceBalance = await readSwapAssetBalance({ ...rpc, token: input.from });
    if (sourceBalance <= 0n) throw insufficientSource(input.from.symbol);
    return prepareAmount(input, sourceBalance, 'max');
  }

  async function conservativeAmount(): Promise<bigint> {
    const [sourceBalance, tokenAccountRent] = await Promise.all([
      readNativeSolBalance(rpc),
      readTokenAccountRent(rpc),
    ]);
    const initialReserve = MAX_SWAP_NETWORK_FEE_LAMPORTS + tokenAccountRent * 2n;
    if (sourceBalance <= initialReserve) throw insufficientSource('SOL');
    return sourceBalance - initialReserve;
  }

  const preferred = input.preferredAmountBaseUnits;
  let usingPreferred = preferred !== undefined && preferred > 0n;
  let amount = usingPreferred && preferred !== undefined ? preferred : await conservativeAmount();
  for (let attempt = 0; attempt < MAX_PREPARATION_ATTEMPTS; attempt += 1) {
    let plan: WalletStablecoinSwapPlan;
    try {
      plan = await prepareAmount(input, amount, 'max');
    } catch (error) {
      // A refreshed route can cost more. Recalculate the reserve from live data in that case.
      if (!usingPreferred || !(error instanceof StablecoinSwapError) ||
        (error.code !== 'insufficient_sol' && error.code !== 'insufficient_balance')) throw error;
      usingPreferred = false;
      amount = await conservativeAmount();
      attempt -= 1;
      continue;
    }
    usingPreferred = false;
    const nextAmount =
      plan.swap.solBalanceLamports -
      plan.swap.feeLamports -
      plan.swap.rentLamports;
    if (nextAmount <= 0n) throw insufficientSource('SOL');
    if (nextAmount === amount) return plan;
    amount = nextAmount;
  }

  throw new StablecoinSwapError(
    'Max changed. Try again.',
    'max_unstable',
  );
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

  const authority = beforeQuoteExpires(plan.expiresAtMs, input.transactionAuthority).then((resolved) => {
    assertAuthority(plan, input.requestSigner, resolved);
    return {
      publicKey: resolved.publicKey,
      signTransaction: (transaction: Parameters<VersionedTransactionAuthority['signTransaction']>[0]) =>
        beforeQuoteExpires(plan.expiresAtMs, () => resolved.signTransaction(transaction)),
    };
  });

  let signedSignature: string | null = null;
  let signedAtMs: number | null = null;
  let acknowledged = false;
  try {
    const result = await signAndSubmitVersionedTransaction({
      idempotencyKey: plan.idempotencyKey,
      onSigned: async (signature, signedTransactionBase64) => {
        const verifiedAtMs = performance.now();
        signedAtMs = verifiedAtMs;
        await writePendingTradeAction({
          amountBaseUnits: plan.amountBaseUnits.toString(),
          expiresAtMs: plan.expiresAtMs,
          idempotencyKey: plan.idempotencyKey,
          kind: 'conversion',
          lastValidBlockHeight: plan.swap.lastValidBlockHeight,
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
      rpcUrl: input.rpcUrl,
      signer: input.requestSigner,
      submissionTimeoutMs: 5_000,
      transaction: plan.swap.transaction,
      transactionAuthority: authority,
      validateBeforeSigning: () => beforeQuoteExpires(plan.expiresAtMs, () => verifySwapForSigning(input)),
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
}): Promise<void> {
  const { plan } = input;
  const rpc = { rpcUrl: input.rpcUrl, signer: input.requestSigner };
  const [accounts, blockHeight, simulation] = await Promise.all([
    readSwapSubmissionAccounts({
      ...rpc, owner: plan.owner,
      from: { mint: plan.swap.inputMint, program: plan.swap.inputTokenProgram },
      to: { mint: plan.swap.outputMint, program: plan.swap.outputTokenProgram },
    }),
    signedSolanaRpc<number>({
      ...rpc, method: 'getBlockHeight', params: [{ commitment: 'confirmed' }],
    }),
    signedSolanaRpc<{ readonly value: { readonly err: unknown } }>({
      ...rpc,
      method: 'simulateTransaction',
      params: [
        base64.encode(plan.swap.transaction.serialize()),
        { commitment: 'confirmed', encoding: 'base64', replaceRecentBlockhash: false, sigVerify: false },
      ],
      timeoutMs: 5_000,
      logSimulationFailure: false,
    }),
  ]);
  const { from, to, solBalance } = accounts;
  const usesMaxSol = plan.amountMode === 'max' && plan.from.mint === NATIVE_MINT.toBase58();
  if (
    !sameSnapshot(from, plan.swap.inputTokenAccount) ||
    !sameSnapshot(to, plan.swap.outputTokenAccount) ||
    (usesMaxSol && solBalance !== plan.swap.solBalanceLamports) ||
    !Number.isSafeInteger(blockHeight) || blockHeight < 0 ||
    blockHeight > plan.swap.lastValidBlockHeight
  ) {
    throw stalePlan('Wallet state changed. Review a fresh swap.');
  }
  const nativeInput = plan.from.mint === NATIVE_MINT.toBase58();
  if (!nativeInput && from.amountBaseUnits < plan.amountBaseUnits) throw insufficientSource(plan.from.symbol);
  assertStablecoinSwapSolFunding(plan.swap.feeLamports, solBalance, plan.swap.rentLamports,
    nativeInput ? plan.amountBaseUnits : 0n, {
      minimumRentLamports: plan.swap.feePayerRentMinimumLamports,
      creditedLamports: plan.swap.refundableRentLamports +
        (plan.to.mint === NATIVE_MINT.toBase58() ? plan.swap.minimumOutputBaseUnits : 0n),
    });
  assertSwapSimulationSuccess(plan.swap.transaction, simulation.value.err);
}

async function beforeQuoteExpires<T>(expiresAtMs: number, operation: () => Promise<T>): Promise<T> {
  const remaining = expiresAtMs - Date.now();
  if (remaining <= 0) throw expiredQuote();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(expiredQuote()), remaining);
      }),
    ]);
    if (Date.now() >= expiresAtMs) throw expiredQuote();
    return result;
  } finally {
    clearTimeout(timer);
  }
}

function expiredQuote(): StablecoinSwapError {
  return stalePlan('The swap quote expired. Review a fresh quote.');
}

async function prepareAmount(
  input: PreparationInput,
  amountBaseUnits: bigint,
  amountMode: SwapAmountMode,
): Promise<WalletStablecoinSwapPlan> {
  const swap = await prepareStablecoinSwap({
    amountBaseUnits,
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
  });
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
  return {
    amountBaseUnits,
    amountMode,
    expiresAtMs,
    from: input.from,
    idempotencyKey: Crypto.randomUUID(),
    owner: input.owner,
    sourceBalanceBaseUnits,
    swap,
    to: input.to,
  };
}

function sameSnapshot(
  current: SwapTokenAccountSnapshot,
  reviewed: SwapTokenAccountSnapshot,
): boolean {
  return current.address === reviewed.address &&
    current.amountBaseUnits === reviewed.amountBaseUnits &&
    current.exists === reviewed.exists &&
    current.lamports === reviewed.lamports;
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
