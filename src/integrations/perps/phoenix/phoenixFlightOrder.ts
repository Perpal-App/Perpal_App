import { flight, type Authority } from '@ellipsis-labs/rise';
import { base64 } from '@scure/base';
import {
  AddressLookupTableAccount, ComputeBudgetProgram, PublicKey, TransactionMessage, VersionedTransaction,
  type TransactionInstruction,
} from '@solana/web3.js';

import { readAppConfig } from '@/config/appConfig';
import { postSignedGatewayRequest } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import { removePendingTradeAction, writePendingTradeAction } from '@/integrations/perps/tradeActionStorage';
import { signAndSubmitVersionedTransaction, type VersionedTransactionAuthority } from '@/integrations/solana/signedVersionedTransaction';
import { readTrustedLookupTableAccounts } from '@/integrations/solana/stablecoinSwapLookupTables';
import { TransactionSigningError } from '@/integrations/solana/transactionSigningError';

import { buildFlightOnboardingInstruction } from './phoenixFlightInstruction';
import {
  PHOENIX_FLIGHT_CONFIG_PATH, PHOENIX_FLIGHT_CONFIG_OPERATION,
  PHOENIX_FLIGHT_SIGN_PATH, PHOENIX_FLIGHT_SIGN_OPERATION, type PhoenixFlightConfig,
} from './phoenixFlightProtocol';
import {
  PHOENIX_NETWORK_FEE_CAP_LAMPORTS, phoenixBlockhash, phoenixInstruction, verifiedPhoenixClient,
  verifyPhoenixInstructions, withPhoenixAction, type PhoenixRpc,
} from './phoenixTransactions';

export type PhoenixFlightPlan = {
  readonly config: PhoenixFlightConfig;
  readonly mainTrader: string;
  readonly costs?: { readonly mainRent: bigint; readonly isolatedRent: bigint; readonly fee: bigint };
};

export async function preparePhoenixFlight(input: PhoenixRpc & {
  readonly owner: string;
  readonly apiOrigin: string;
}): Promise<PhoenixFlightPlan> {
  const [config, { client }] = await Promise.all([
    gateway<PhoenixFlightConfig>(PHOENIX_FLIGHT_CONFIG_PATH, PHOENIX_FLIGHT_CONFIG_OPERATION, {}, input),
    verifiedPhoenixClient(input.apiOrigin),
  ]);
  const builderAuthority = new PublicKey(config.builderAuthority);
  new PublicKey(config.onboarderAddress);
  if (!Array.isArray(config.lookupTables) || config.lookupTables.length > 4 ||
      config.lookupTables.some((address) => new PublicKey(address).toBase58() !== address) ||
      config.onboarderAddress === input.owner || config.builderAuthority === input.owner) {
    throw new Error('Flight configuration is invalid.');
  }
  const phoenixProgramAddress = client.pda.getProgramAddress();
  const [builderAddress, mainTrader] = await Promise.all([
    flight.getFlightBuilderStateAddress(builderAuthority.toBase58() as Authority, phoenixProgramAddress),
    client.pda.getTraderAddress({ authority: input.owner as Authority, traderPdaIndex: 0, subaccountIndex: 0 }),
  ]);
  const { value } = await signedSolanaRpc<{ readonly value: null | { readonly owner: string; readonly data: readonly [string, string] } }>({
    method: 'getAccountInfo',
    params: [builderAddress, { commitment: 'confirmed', encoding: 'base64' }],
    ...input,
  });
  if (value?.owner !== flight.getFlightProgramAddress({ phoenixProgramAddress }) || value.data[1] !== 'base64') {
    throw new Error('Flight builder is unavailable.');
  }
  const state = flight.decodeBuilderState(base64.decode(value.data[0]));
  if (!state.isActive || state.authorityKey !== config.builderAuthority ||
      state.onboarderSignerPubkey !== config.onboarderAddress || state.onboarderNumOnboardingRemaining <= 0n) {
    throw new Error('First trades are unavailable.');
  }
  return { config, mainTrader };
}

export async function quotePhoenixFlightOrder(input: PhoenixRpc & {
  readonly apiOrigin: string;
  readonly owner: string;
  readonly instructions: readonly TransactionInstruction[];
  readonly plan: PhoenixFlightPlan;
  readonly isolatedTrader?: string;
  readonly expiresAtMs: number;
}) {
  if (Date.now() >= input.expiresAtMs) throw new Error('Review a fresh order.');
  verifyPhoenixInstructions(input.instructions, [input.owner]);
  const [{ keys }, recentBlockhash, lookupTables] = await Promise.all([
    verifiedPhoenixClient(input.apiOrigin),
    phoenixBlockhash(input),
    readTrustedLookupTableAccounts({ ...input, addresses: input.plan.config.lookupTables }),
  ]);
  const payerKey = new PublicKey(input.owner);
  const onboarding = phoenixInstruction(await buildFlightOnboardingInstruction(input.plan.config, input.owner, keys));
  const onboardingKeys = new Set(onboarding.keys.map((key) => key.pubkey.toBase58()));
  // Keep Flight's instruction accounts static so the co-signer can verify each account independently.
  const maskedTables = lookupTables.map((table) => new AddressLookupTableAccount({
    key: table.key,
    state: { ...table.state, addresses: table.state.addresses.map((address) =>
      onboardingKeys.has(address.toBase58()) ? payerKey : address) },
  }));
  const message = new TransactionMessage({
    payerKey, recentBlockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), onboarding, ...input.instructions],
  }).compileToV0Message(maskedTables);
  const transaction = new VersionedTransaction(message);
  let encoded: string;
  try {
    const bytes = transaction.serialize();
    if (bytes.length > 1232) throw new Error('Transaction too large.');
    encoded = base64.encode(bytes);
  } catch {
    throw new Error('First trade exceeds Solana limits.');
  }

  const addresses = [input.plan.mainTrader, ...(input.isolatedTrader === undefined ? [] : [input.isolatedTrader])];
  const [simulation, fee] = await Promise.all([
    signedSolanaRpc<{ readonly value: { readonly err: unknown; readonly accounts?: readonly (null | { readonly lamports: number })[] } }>({
      ...input, method: 'simulateTransaction', params: [encoded, {
        sigVerify: false, encoding: 'base64', commitment: 'confirmed', accounts: { encoding: 'base64', addresses },
      }],
    }),
    signedSolanaRpc<{ readonly value: number | null }>({
      ...input, method: 'getFeeForMessage', params: [base64.encode(message.serialize()), { commitment: 'confirmed' }],
    }),
  ]);
  const error = simulation.value.err;
  if (error !== null) {
    if (error === 'InsufficientFundsForFee' ||
        (typeof error === 'object' && 'InsufficientFundsForRent' in error)) {
      throw new Error('Add SOL for fees and rent.');
    }
    throw new Error('First trade preview failed.');
  }
  const mainRent = simulation.value.accounts?.[0]?.lamports;
  const isolatedRent = input.isolatedTrader === undefined ? 0 : simulation.value.accounts?.[1]?.lamports;
  if (mainRent === undefined || !Number.isSafeInteger(mainRent) || mainRent <= 0 ||
      isolatedRent === undefined || !Number.isSafeInteger(isolatedRent) || isolatedRent < 0 ||
      fee.value === null || !Number.isSafeInteger(fee.value) || fee.value <= 0 ||
      BigInt(fee.value) > PHOENIX_NETWORK_FEE_CAP_LAMPORTS || Date.now() >= input.expiresAtMs || input.signal?.aborted) {
    throw new Error('First trade costs are unavailable.');
  }
  const costs = { mainRent: BigInt(mainRent), isolatedRent: BigInt(isolatedRent), fee: BigInt(fee.value) };
  const reviewed = input.plan.costs;
  if (reviewed !== undefined && (costs.mainRent > reviewed.mainRent ||
      costs.isolatedRent > reviewed.isolatedRent || costs.fee > reviewed.fee)) {
    throw new Error('First trade costs changed.');
  }
  return { costs, transaction };
}

export function submitPhoenixFlightOrder(input: Parameters<typeof quotePhoenixFlightOrder>[0] & {
  readonly flightSigner: (onboarder: string) => Promise<VersionedTransactionAuthority>;
  readonly idempotencyKey: string;
}) {
  return withPhoenixAction(input.owner, async () => {
    const recovery = await reconcilePendingTradeAction({ ...input, provider: 'phoenix' });
    if (recovery === 'pending' || recovery === 'indexing') throw new Error('Previous trade is confirming.');
    const { transaction } = await quotePhoenixFlightOrder(input);
    const address = input.plan.config.onboarderAddress;
    const authority = await input.flightSigner(address);
    if (input.signal?.aborted || Date.now() >= input.expiresAtMs) throw new Error('Review a fresh order.');
    try {
      const result = await signAndSubmitVersionedTransaction({
        ...input, transaction, transactionAuthority: authority,
        operationLabel: 'first Phoenix trade',
        coSign: { address, sign: (partial) => coSignPhoenixFlightOrder(partial, input.expiresAtMs, input) },
        onSigned: (signature, signedTransactionBase64) => {
          if (input.signal?.aborted || Date.now() >= input.expiresAtMs) throw new Error('Review a fresh order.');
          return writePendingTradeAction({
            kind: 'phoenix-flight-order', owner: input.owner, provider: 'phoenix',
            expiresAtMs: input.expiresAtMs, idempotencyKey: input.idempotencyKey, coSignerAddress: address,
            amountBaseUnits: '0', signature, signedTransactionBase64, updatedAtMs: Date.now(), version: 1,
          });
        },
      });
      if (result.status === 'confirmed') await removePendingTradeAction(input.owner, 'phoenix');
      return result;
    } catch (cause) {
      if (cause instanceof TransactionSigningError && cause.code === 'transaction_failed') {
        await removePendingTradeAction(input.owner, 'phoenix');
      }
      throw cause;
    }
  });
}

async function coSignPhoenixFlightOrder(
  transaction: VersionedTransaction,
  expiresAtMs: number,
  input: PhoenixRpc,
) {
  if (input.signal?.aborted || Date.now() >= expiresAtMs) throw new Error('Review a fresh order.');
  const signed = await gateway<{ transaction: string }>(PHOENIX_FLIGHT_SIGN_PATH, PHOENIX_FLIGHT_SIGN_OPERATION, {
    transaction: base64.encode(transaction.serialize()), expiresAtMs,
  }, input);
  return VersionedTransaction.deserialize(base64.decode(signed.transaction));
}

function gateway<T>(path: string, operation: string, body: object, input: PhoenixRpc): Promise<T> {
  const config = readAppConfig();
  if (!config.ok) throw new Error('Flight configuration is unavailable.');
  return postSignedGatewayRequest<T>({
    url: new URL(path, config.value.api.origin).toString(),
    operation, body, cluster: 'mainnet', signer: input.signer, timeoutMs: 8_000,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
}
