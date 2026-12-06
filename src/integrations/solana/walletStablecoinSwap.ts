import * as Crypto from 'expo-crypto';
import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';

import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import {
  removePendingTradeAction,
  writePendingTradeAction,
} from '@/integrations/perps/tradeActionStorage';
import {
  assertStablecoinSwapTransactionUnchanged,
  MAX_SWAP_NETWORK_FEE_LAMPORTS,
  prepareStablecoinSwap,
} from '@/integrations/solana/stablecoinSwap';
import {
  readNativeSolBalance,
  readSwapAssetBalance,
  readSwapTokenAccount,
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
  readonly transactionAuthority: VersionedTransactionAuthority;
}): Promise<SubmittedTransactionResult> {
  const { plan } = input;
  if (Date.now() >= plan.expiresAtMs) {
    throw stalePlan('The swap quote expired. Review a fresh quote.');
  }

  assertStablecoinSwapTransactionUnchanged(plan.swap);
  assertAuthority(plan, input.requestSigner, input.transactionAuthority);
  const [inputAccount, outputAccount, solBalance, blockHeight] = await Promise.all([
    readSwapTokenAccount({
      decimals: plan.swap.inputDecimals,
      mint: plan.swap.inputMint,
      tokenProgram: new PublicKey(plan.swap.inputTokenProgram),
      owner: plan.owner,
      rpcUrl: input.rpcUrl,
      signer: input.requestSigner,
    }),
    readSwapTokenAccount({
      decimals: plan.swap.outputDecimals,
      mint: plan.swap.outputMint,
      tokenProgram: new PublicKey(plan.swap.outputTokenProgram),
      owner: plan.owner,
      rpcUrl: input.rpcUrl,
      signer: input.requestSigner,
    }),
    readNativeSolBalance({
      owner: plan.owner,
      rpcUrl: input.rpcUrl,
      signer: input.requestSigner,
    }),
    signedSolanaRpc<number>({
      method: 'getBlockHeight',
      params: [{ commitment: 'confirmed' }],
      rpcUrl: input.rpcUrl,
      signer: input.requestSigner,
    }),
  ]);

  if (
    !sameSnapshot(inputAccount, plan.swap.inputTokenAccount) ||
    !sameSnapshot(outputAccount, plan.swap.outputTokenAccount) ||
    solBalance !== plan.swap.solBalanceLamports ||
    !Number.isSafeInteger(blockHeight) ||
    blockHeight < 0 ||
    blockHeight > plan.swap.lastValidBlockHeight
  ) {
    throw stalePlan('Wallet state changed. Review a fresh swap.');
  }
  const currentSource = plan.from.mint === NATIVE_MINT.toBase58()
    ? solBalance
    : inputAccount.amountBaseUnits;
  if (
    currentSource < plan.amountBaseUnits ||
    solBalance < plan.swap.requiredSolLamports
  ) {
    throw insufficientSource(plan.from.symbol);
  }

  const result = await signAndSubmitVersionedTransaction({
    idempotencyKey: plan.idempotencyKey,
    onSigned: (signature, signedTransactionBase64) => writePendingTradeAction({
      amountBaseUnits: plan.amountBaseUnits.toString(),
      expiresAtMs: plan.expiresAtMs,
      idempotencyKey: plan.idempotencyKey,
      kind: 'conversion',
      owner: plan.owner,
      provider: 'wallet',
      signature,
      signedTransactionBase64,
      updatedAtMs: Date.now(),
      version: 1,
    }),
    operationLabel: 'wallet token swap',
    owner: plan.owner,
    rpcUrl: input.rpcUrl,
    signer: input.requestSigner,
    transaction: plan.swap.transaction,
    transactionAuthority: {
      publicKey: input.transactionAuthority.publicKey,
      signTransaction: (transaction) => {
        if (Date.now() >= plan.expiresAtMs) {
          throw stalePlan('The swap quote expired. Review a fresh quote.');
        }
        return input.transactionAuthority.signTransaction(transaction);
      },
    },
  });

  if (result.status === 'confirmed') {
    await removePendingTradeAction(plan.owner, 'wallet');
  }
  return result;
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
