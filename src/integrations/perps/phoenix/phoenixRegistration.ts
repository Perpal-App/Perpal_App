import { buildRegisterTraderIxResolved, type Authority } from '@ellipsis-labs/rise';
import { base58, base64 } from '@scure/base';
import { PublicKey, Transaction, TransactionInstruction } from '@solana/web3.js';
import { Buffer } from 'buffer';

import { readNativeSolBalance } from '@/integrations/solana/stablecoinSwapBalances';
import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { confirmSignature } from '@/integrations/solana/transactionConfirmation';
import { writePendingTradeAction } from '@/integrations/perps/tradeActionStorage';

import {
  assertReviewedInstructions,
  phoenixBlockhash,
  phoenixInstruction,
  quotePhoenixTransaction,
  unsignedBytes,
  verifiedPhoenixClient,
  verifyPhoenixInstructions,
  type PhoenixRpc,
} from './phoenixTransactions';

const MAX_POSITIONS = 32;
type RegistrationInput = PhoenixRpc & {
  readonly apiOrigin: string;
  readonly payer: string;
  readonly trader: string;
};

export type PhoenixRegistration = {
  readonly onboarder: string;
  readonly traderPda: string;
  readonly instructions: readonly TransactionInstruction[];
  readonly feeLamports: bigint;
  readonly rentLamports: bigint;
};

export async function preparePhoenixRegistration(input: RegistrationInput): Promise<PhoenixRegistration> {
  const { client } = await verifiedPhoenixClient(input.apiOrigin);
  const exchangeApi = client.api.exchange();
  const params = {
    traderAuthority: input.trader,
    txFeePayer: input.payer,
    maxPositions: MAX_POSITIONS,
  };
  const [built, logAuthorityAddress, traderPda, blockhash, sol] = await Promise.all([
    exchangeApi.buildRegisterIxs(params),
    client.pda.getLogAuthorityAddress(),
    client.pda.getTraderAddress({ authority: input.trader as Authority, traderPdaIndex: 0, subaccountIndex: 0 }),
    phoenixBlockhash(input),
    readNativeSolBalance({ ...input, owner: input.payer }),
  ]);
  if (built.traderPda !== traderPda || built.maxPositions !== MAX_POSITIONS ||
      built.txFeePayer !== input.payer || built.traderOnboarder === input.payer ||
      built.traderOnboarder === input.trader) {
    throw new Error('Phoenix account setup did not match your wallet.');
  }

  if (!built.includeRegisterTrader) {
    throw new Error('Phoenix account setup is still syncing. Try the transfer again shortly.');
  }

  type Exchange = Parameters<typeof buildRegisterTraderIxResolved>[0]['exchange'];
  const exchange: Exchange = {
    phoenixProgramAddress: client.pda.getProgramAddress(),
    logAuthorityAddress,
    globalConfigurationAddress: await client.pda.getGlobalConfigurationAddress(),
  };
  const onboarderMeta = built.instructions.at(-1);
  const permissionAccount = onboarderMeta?.keys[4]?.pubkey;
  if (permissionAccount === undefined) throw new Error('Phoenix account setup is unavailable.');
  type Onboarding = Parameters<typeof client.ixs.buildOnboardTraderDelegated>[0];
  const onboard = await client.ixs.buildOnboardTraderDelegated({
    authority: built.traderOnboarder as Authority,
    traderAuthority: input.trader as Authority,
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
    permissionAccount: permissionAccount as Onboarding['permissionAccount'],
  });
  const instructions = [
    phoenixInstruction(buildRegisterTraderIxResolved({
      exchange,
      trader: { payer: input.payer as Authority, authority: input.trader as Authority, traderAccount: traderPda },
      maxPositions: BigInt(MAX_POSITIONS),
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    })),
    phoenixInstruction(onboard),
  ];
  if (instructions.length !== built.instructions.length || instructions.some((ix, index) => {
    const returned = built.instructions[index];
    return !returned || returned.programId !== ix.programId.toBase58() ||
      !Buffer.from(returned.data).equals(ix.data) ||
      returned.keys.length !== ix.keys.length || ix.keys.some((meta, keyIndex) => {
        const key = returned.keys[keyIndex];
        return key?.pubkey !== meta.pubkey.toBase58() || key.isSigner !== meta.isSigner ||
          key.isWritable !== meta.isWritable;
      });
  })) throw new Error('Phoenix returned an unexpected account setup instruction.');
  verifyPhoenixInstructions(instructions, [input.payer, built.traderOnboarder]);

  const transaction = new Transaction({
    feePayer: new PublicKey(input.payer), recentBlockhash: blockhash,
  }).add(...instructions);
  const quote = await quotePhoenixTransaction(transaction, input, [traderPda]);
  const balance = quote.accountLamports[0];
  if (balance == null) throw new Error('Phoenix could not quote the new trading account rent.');
  const rentLamports = balance;
  if (sol < quote.feeLamports + rentLamports) {
    throw new Error('Add SOL to your wallet for the account setup fee and rent.');
  }
  return { instructions, onboarder: built.traderOnboarder, traderPda, feeLamports: quote.feeLamports, rentLamports };
}

export async function submitPhoenixRegistration(input: RegistrationInput & {
  readonly plan: PhoenixRegistration;
  readonly expiresAtMs: number;
  readonly idempotencyKey: string;
  readonly publicSigner: PublicMultiAuthorityLegacySigner;
}) {
  if (Date.now() >= input.expiresAtMs) throw new Error('Review account setup again.');
  const current = await preparePhoenixRegistration(input);
  const tx = new Transaction({
    feePayer: new PublicKey(input.payer), recentBlockhash: await phoenixBlockhash(input),
  }).add(...current.instructions);
  assertReviewedInstructions(tx, input.payer, input.plan.instructions);
  if (current.onboarder !== input.plan.onboarder || current.traderPda !== input.plan.traderPda ||
      current.feeLamports > input.plan.feeLamports || current.rentLamports > input.plan.rentLamports) {
    throw new Error('Phoenix account setup costs changed. Review the transfer again.');
  }

  const signed = await input.publicSigner.signTransaction(Transaction.from(unsignedBytes(tx)));
  assertReviewedInstructions(signed, input.payer, input.plan.instructions);
  if (signed.signature === null || !signed.verifySignatures(false)) {
    throw new Error('The Phoenix account setup signature could not be verified.');
  }
  if (input.signal?.aborted) throw new Error('The Phoenix request was cancelled.');
  const signature = base58.encode(signed.signature);
  const transaction = base64.encode(unsignedBytes(signed));
  await writePendingTradeAction({
    amountBaseUnits: '0',
    expiresAtMs: input.expiresAtMs,
    idempotencyKey: input.idempotencyKey,
    kind: 'phoenix-registration',
    owner: input.trader,
    provider: 'phoenix',
    signature,
    signedTransactionBase64: transaction,
    updatedAtMs: Date.now(),
    version: 1,
  });

  try {
    const result = await (await verifiedPhoenixClient(input.apiOrigin)).client.api.exchange()
      .sendRegisterIxs({
        transaction,
        traderAuthority: input.trader,
        txFeePayer: input.payer,
        maxPositions: MAX_POSITIONS,
        traderPdaIndex: 0,
        traderSubaccountIndex: 0,
      });
    if (result.signature !== signature || result.traderPda !== input.plan.traderPda ||
        result.txFeePayer !== input.payer) {
      return { signature, status: 'unknown' as const };
    }
  } catch {
    // The request may have reached Phoenix. The saved signature remains the recovery authority.
    return { signature, status: 'unknown' as const };
  }
  return {
    signature,
    status: await confirmSignature({
      rpcUrl: input.rpcUrl, signer: input.signer, signature,
      failureMessage: 'Phoenix account setup failed on Solana.',
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    }),
  };
}
