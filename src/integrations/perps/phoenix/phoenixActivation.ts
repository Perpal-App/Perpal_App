import {
  BuildRegisterIxsResponseSchema, SendRegisterIxsResponseSchema,
  buildOnboardTraderDelegatedIxResolved, buildRegisterTraderIxResolved, type Authority,
} from '@ellipsis-labs/rise';
import { base58, base64 } from '@scure/base';
import { PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';

import { readAppConfig } from '@/config/appConfig';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import { removePendingTradeAction, writePendingTradeAction } from '@/integrations/perps/tradeActionStorage';
import { assertReviewedWalletMessage } from '@/integrations/solana/reviewedWalletMessage';
import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { confirmSignature } from '@/integrations/solana/transactionConfirmation';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

import {
  budgetPhoenixInstructions, PHOENIX_NETWORK_FEE_CAP_LAMPORTS, phoenixInstruction, phoenixNetworkFee,
  quotePhoenixTransaction, readPhoenixTraderRent, verifiedPhoenixClient, verifyPhoenixInstructions, withPhoenixAction, type PhoenixRpc,
} from './phoenixTransactions';

const MAX_POSITIONS = 32;
const TRADER_PDA_INDEX = 0;
const TRADER_SUBACCOUNT_INDEX = 0;
const REQUEST_TIMEOUT_MS = 8_000;

type ActivationInput = PhoenixRpc & { readonly apiOrigin: string; readonly owner: string };

export type PhoenixActivationQuote = {
  readonly owner: string;
  readonly rentLamports: bigint;
  readonly feeLamports: bigint;
  readonly canPay: boolean;
};

export async function quotePhoenixActivation(input: ActivationInput): Promise<PhoenixActivationQuote> {
  const prepared = await prepareActivation(input);
  return prepared.quote;
}

export function submitPhoenixActivation(input: ActivationInput & {
  readonly reviewed: PhoenixActivationQuote;
  readonly publicSigner: (onboarder: string) => Promise<PublicMultiAuthorityLegacySigner>;
}): Promise<'confirmed' | 'submitted'> {
  return withPhoenixAction(input.owner, async () => {
    if (input.reviewed.owner !== input.owner || !input.reviewed.canPay || input.signal?.aborted) {
      throw new Error('Review activation again.');
    }
    const status = await reconcilePendingTradeAction({ ...input, provider: 'phoenix' });
    if (status === 'pending' || status === 'indexing') return 'submitted';

    const { request, built, transaction, lastValidBlockHeight, quote } = await prepareActivation(input);
    if (!quote.canPay) throw new Error('Add SOL for activation.');
    if (quote.rentLamports !== input.reviewed.rentLamports || quote.feeLamports !== input.reviewed.feeLamports) {
      throw new Error('Activation cost changed.');
    }
    const rentAccounts = built.includeRegisterTrader ? [built.traderPda] : [];
    const checkCosts = async (candidate: Transaction) => {
      const simulated = await quotePhoenixTransaction(candidate, input, rentAccounts);
      if (simulated.feeLamports !== quote.feeLamports ||
          (built.includeRegisterTrader && simulated.accountLamports[0] !== quote.rentLamports)) {
        throw new Error('Activation cost changed.');
      }
    };
    await checkCosts(transaction);

    const signer = await input.publicSigner(built.traderOnboarder);
    if (input.signal?.aborted) throw new Error('Activation was cancelled.');
    const blockhash = await signedSolanaRpc<{ readonly value: boolean }>({
      ...input, method: 'isBlockhashValid', params: [transaction.recentBlockhash, { commitment: 'confirmed' }],
    });
    if (!blockhash.value || input.signal?.aborted) throw new Error('Review activation again.');
    const message = transaction.serializeMessage();
    const allowGuards = signer.supportsLighthouseGuards === true;
    const signed = signer.externalWallet
      ? await signer.signTransaction(transaction, allowGuards, { signal: input.signal })
      : await signer.signTransaction(transaction, allowGuards);
    const guarded = assertReviewedWalletMessage(message, signed.compileMessage(), allowGuards);
    const payer = signed.signatures[0];
    const coSigner = signed.signatures[1];
    if (signed.signatures.length !== 2 || !signed.feePayer?.equals(new PublicKey(input.owner)) ||
        payer?.signature == null || !payer.publicKey.equals(new PublicKey(input.owner)) ||
        coSigner?.publicKey.toBase58() !== built.traderOnboarder || coSigner.signature !== null ||
        !signed.verifySignatures(false) || signed.recentBlockhash !== transaction.recentBlockhash) {
      throw new Error('Activation signature invalid.');
    }
    // Verify the wallet signature above and simulate these exact bytes before Phoenix co-signs.
    if (guarded) await checkCosts(signed);
    if (input.signal?.aborted) throw new Error('Activation was cancelled.');
    const signature = base58.encode(payer.signature);
    const signedTransactionBase64 = base64.encode(signed.serialize({ requireAllSignatures: false }));

    // Phoenix submits the exact signed message. Record its wallet signature before the request
    // so a lost response can be resolved from mainnet without prompting for another signature.
    await writePendingTradeAction({
      amountBaseUnits: '0', expiresAtMs: Date.now() + 120_000, idempotencyKey: signature,
      kind: 'phoenix-registration', lastValidBlockHeight, owner: input.owner, provider: 'phoenix',
      signature, signedTransactionBase64, updatedAtMs: Date.now(), version: 1,
    });
    if (input.signal?.aborted) {
      await removePendingTradeAction(input.owner, 'phoenix');
      throw new Error('Activation was cancelled.');
    }
    try {
      const result = await activationRequest(input, '/v1/exchange/send-register-ixs', {
        ...request, traderPdaIndex: TRADER_PDA_INDEX, traderSubaccountIndex: TRADER_SUBACCOUNT_INDEX,
        transaction: signedTransactionBase64,
      }, SendRegisterIxsResponseSchema);
      if (result.signature !== signature || result.traderPda !== built.traderPda ||
          result.txFeePayer !== input.owner || result.traderOnboarder !== built.traderOnboarder ||
          result.maxPositions !== MAX_POSITIONS || result.includeRegisterTrader !== built.includeRegisterTrader) {
        return 'submitted';
      }
    } catch {
      // A timeout or invalid response cannot establish that Phoenix did not submit the transaction.
      return 'submitted';
    }

    try {
      const result = await confirmSignature({
        ...input, signature, fastConfirmation: true, operation: 'phoenix_registration',
        failureMessage: 'Phoenix activation failed.',
      });
      if (result === 'confirmed') await removePendingTradeAction(input.owner, 'phoenix');
      return result;
    } catch (cause) {
      if (cause instanceof TransactionSigningError && cause.code === 'transaction_failed') {
        await removePendingTradeAction(input.owner, 'phoenix');
      }
      throw cause;
    }
  });
}

async function prepareActivation(input: ActivationInput) {
  const request = { traderAuthority: input.owner, txFeePayer: input.owner, maxPositions: MAX_POSITIONS };
  const [{ client, keys }, built, blockhash] = await Promise.all([
    verifiedPhoenixClient(input.apiOrigin),
    activationRequest(input, '/v1/exchange/build-register-ixs', request, BuildRegisterIxsResponseSchema),
    signedSolanaRpc<{ readonly value: { readonly blockhash: string; readonly lastValidBlockHeight: number } }>({
      ...input, method: 'getLatestBlockhash', params: [{ commitment: 'confirmed' }],
    }),
  ]);
  const owner = new PublicKey(input.owner);
  const authority = input.owner as Authority;
  const onboarder = new PublicKey(built.traderOnboarder);
  const [traderAccount, logAuthorityAddress] = await Promise.all([
    client.pda.getTraderAddress({ authority, traderPdaIndex: TRADER_PDA_INDEX, subaccountIndex: TRADER_SUBACCOUNT_INDEX }),
    client.pda.getLogAuthorityAddress(),
  ]);
  const onboardIx = built.instructions.at(-1);
  const permissionAccount = onboardIx?.keys[4]?.pubkey;
  if (built.traderPda !== traderAccount || built.txFeePayer !== input.owner ||
      built.maxPositions !== MAX_POSITIONS || onboarder.equals(owner) || permissionAccount === undefined ||
      built.instructions.length !== (built.includeRegisterTrader ? 2 : 1)) {
    throw new Error('Phoenix activation invalid.');
  }
  const exchange = {
    phoenixProgramAddress: client.pda.getProgramAddress(),
    globalConfigurationAddress: keys.globalConfig as Awaited<ReturnType<typeof client.pda.getGlobalConfigurationAddress>>,
    logAuthorityAddress,
  };
  const onboarding = buildOnboardTraderDelegatedIxResolved({
    exchange: {
      ...exchange,
      globalTraderIndex: keys.globalTraderIndex as Parameters<typeof buildOnboardTraderDelegatedIxResolved>[0]['exchange']['globalTraderIndex'],
      activeTraderBuffer: keys.activeTraderBuffer as Parameters<typeof buildOnboardTraderDelegatedIxResolved>[0]['exchange']['activeTraderBuffer'],
    },
    trader: { authority: onboarder.toBase58() as Authority, permissionAccount: new PublicKey(permissionAccount).toBase58() as Authority, traderAccount },
  });
  const instructions = built.includeRegisterTrader ? [
    phoenixInstruction(buildRegisterTraderIxResolved({
      exchange, trader: { payer: authority, authority, traderAccount }, maxPositions: BigInt(MAX_POSITIONS),
      traderPdaIndex: TRADER_PDA_INDEX, traderSubaccountIndex: TRADER_SUBACCOUNT_INDEX,
    })),
    phoenixInstruction(onboarding),
  ] : [phoenixInstruction(onboarding)];
  verifyPhoenixInstructions(instructions, [input.owner, built.traderOnboarder]);
  if (!instructions.every((ix, index) => matchesInstruction(ix, built.instructions[index]))) {
    throw new Error('Phoenix activation invalid.');
  }

  const { blockhash: recentBlockhash, lastValidBlockHeight } = blockhash.value;
  if (!Number.isSafeInteger(lastValidBlockHeight) || lastValidBlockHeight <= 0) {
    throw new Error('Activation quote unavailable.');
  }
  const transaction = new Transaction({ feePayer: owner, recentBlockhash }).add(...budgetPhoenixInstructions(instructions));
  const [feeLamports, rentLamports, balance, permission] = await Promise.all([
    phoenixNetworkFee(transaction, input),
    built.includeRegisterTrader ? readPhoenixTraderRent(input, MAX_POSITIONS) : 0n,
    signedSolanaRpc<{ readonly value: number }>({
      ...input, method: 'getBalance', params: [input.owner, { commitment: 'confirmed' }],
    }),
    signedSolanaRpc<{ readonly value: null | { readonly owner: string } }>({
      ...input, method: 'getAccountInfo',
      params: [permissionAccount, { commitment: 'confirmed', encoding: 'base64', dataSlice: { offset: 0, length: 0 } }],
    }),
  ]);
  if (!Number.isSafeInteger(balance.value) || balance.value < 0 ||
      permission.value?.owner !== exchange.phoenixProgramAddress ||
      feeLamports <= 0n || feeLamports > PHOENIX_NETWORK_FEE_CAP_LAMPORTS || input.signal?.aborted) {
    throw new Error('Activation quote unavailable.');
  }
  const quote = {
    owner: input.owner, rentLamports, feeLamports, canPay: BigInt(balance.value) >= rentLamports + feeLamports,
  } satisfies PhoenixActivationQuote;
  return { request, built, transaction, lastValidBlockHeight, quote };
}

function matchesInstruction(
  expected: TransactionInstruction,
  actual: ReturnType<typeof BuildRegisterIxsResponseSchema.parse>['instructions'][number] | undefined,
): boolean {
  return actual !== undefined && actual.programId === expected.programId.toBase58() &&
    actual.data.length === expected.data.length &&
    actual.data.every((byte, index) => byte === expected.data[index]) && actual.keys.length === expected.keys.length &&
    actual.keys.every((key, index) => {
      const meta = expected.keys[index]!;
      return key.pubkey === meta.pubkey.toBase58() && key.isSigner === meta.isSigner && key.isWritable === meta.isWritable;
    });
}

async function activationRequest<T>(
  input: ActivationInput,
  path: '/v1/exchange/build-register-ixs' | '/v1/exchange/send-register-ixs',
  payload: object,
  schema: { parse(value: unknown): T },
): Promise<T> {
  const config = readAppConfig();
  if (!config.ok || input.apiOrigin !== config.value.perps.phoenixApiOrigin || input.signal?.aborted) {
    throw new Error('Phoenix activation unavailable.');
  }
  const abort = new AbortController();
  const cancel = () => abort.abort();
  input.signal?.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(new URL(path, input.apiOrigin).toString(), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), redirect: 'error', signal: abort.signal,
    });
    if (!response.ok) {
      console.warn('[Perpal Phoenix activation]', JSON.stringify({
        stage: path === '/v1/exchange/build-register-ixs' ? 'build' : 'submit', status: response.status,
      }));
      throw new Error('Phoenix activation unavailable.');
    }
    return schema.parse(await response.json());
  } catch {
    throw new Error('Phoenix activation unavailable.');
  } finally {
    clearTimeout(timeout);
    input.signal?.removeEventListener('abort', cancel);
  }
}
