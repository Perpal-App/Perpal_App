import {
  buildDelegateTrader, buildUpdateTraderPreferenceBits, TraderPreferenceToggleTarget, type Authority,
} from '@ellipsis-labs/rise';
import { PublicKey, SystemProgram, type TransactionInstruction } from '@solana/web3.js';
import * as Crypto from 'expo-crypto';

import { readAppConfig } from '@/config/appConfig';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpcBatch, type SignedRpcBatchResult } from '@/integrations/api/signedSolanaRpc';
import { recordClientTelemetry } from '@/integrations/observability/clientTelemetry';
import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { submitPhoenixCommand } from './phoenixOrderLifecycle';
import {
  assertPhoenixPositionAuthority, decodePhoenixCrossTrader, phoenixCrossTraderAddress,
  readPhoenixCrossTrader, type PhoenixCrossTraderAccountInfo,
} from './phoenixPositionAuthority';
import { PHOENIX_NETWORK_FEE_CAP_LAMPORTS, phoenixInstruction, verifiedPhoenixClient, type PhoenixRpc } from './phoenixTransactions';

// Cover the fee payer's rent reserve plus up to 50 orders at Perpal's fee cap.
const TRADE_FEE_RESERVE = 50n * PHOENIX_NETWORK_FEE_CAP_LAMPORTS;

type DelegationInput = PhoenixRpc & {
  readonly account: string;
  readonly apiOrigin: string;
  readonly delegate: string;
};

type PhoenixClient = Awaited<ReturnType<typeof verifiedPhoenixClient>>['client'];
type DelegationRead = { readonly value: PhoenixCrossTraderAccountInfo | number | null } | number;

async function readDelegationTerms(input: DelegationInput & { readonly enable: boolean }, client: PhoenixClient) {
  const traderAddress = await phoenixCrossTraderAddress(client, input.account);
  const [accountResult, balanceResult, rentResult] = await signedSolanaRpcBatch<DelegationRead>({
    ...input,
    requests: [
      { method: 'getAccountInfo', params: [traderAddress, { encoding: 'base64', commitment: 'confirmed' }] },
      { method: 'getBalance', params: [input.delegate, { commitment: 'confirmed' }] },
      ...(input.enable ? [{ method: 'getMinimumBalanceForRentExemption', params: [0, { commitment: 'confirmed' }] }] : []),
    ],
  });
  const traderAccount = batchValue(accountResult);
  const delegateBalance = batchValue(balanceResult);
  const rent = input.enable ? batchValue(rentResult) : 0;
  if (typeof traderAccount !== 'object' || traderAccount === null ||
      (traderAccount.value !== null && (typeof traderAccount.value !== 'object' ||
        typeof traderAccount.value.owner !== 'string' || !Array.isArray(traderAccount.value.data)))) {
    throw new Error('Phoenix account could not be verified.');
  }
  if (typeof delegateBalance !== 'object' || delegateBalance === null ||
      typeof delegateBalance.value !== 'number' || !Number.isSafeInteger(delegateBalance.value) || delegateBalance.value < 0) {
    throw new Error('Couldn’t check SOL balance.');
  }
  if (typeof rent !== 'number' || !Number.isSafeInteger(rent) || rent < 0) throw new Error('Network fees unavailable.');
  const trader = decodePhoenixCrossTrader(traderAccount.value, input.account, client.pda.getProgramAddress());
  if (trader === null) throw new Error('Fund your trading account.');
  if (input.enable && trader.state.quoteLotCollateral <= 0n) throw new Error('Fund your trading account.');
  if (trader.positionAuthority !== input.account && trader.positionAuthority !== input.delegate) {
    throw new Error('A different trading key is active.');
  }
  const balance = BigInt(delegateBalance.value);
  const target = BigInt(rent) + TRADE_FEE_RESERVE;
  return {
    prior: trader.positionAuthority,
    enable: input.enable,
    transfer: input.enable ? (target > balance ? target - balance : 0n) : balance,
  };
}

export function reviewPhoenixDelegation(input: DelegationInput & { readonly enable: boolean }) {
  return measureDelegation(input.traceId, 'review', () => buildDelegationReview(input));
}

async function buildDelegationReview(input: DelegationInput & { readonly enable: boolean }) {
  const { client } = await verifiedPhoenixClient(input.apiOrigin);
  const review = await readDelegationTerms(input, client);
  const { account, delegate } = input;
  const nextAuthority = review.enable ? delegate : account;
  const refund = !review.enable && review.transfer > 0n;
  const [logAuthorityAddress, globalConfigurationAddress] = await Promise.all([
    client.pda.getLogAuthorityAddress(), client.pda.getGlobalConfigurationAddress(),
  ]);
  const traderParams = {
    traderWallet: account as Authority,
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
    phoenixAddresses: {
      phoenixProgramAddress: client.pda.getProgramAddress(),
      logAuthorityAddress,
      globalConfigurationAddress,
    },
  };
  const [preference, grant] = await Promise.all([
    review.enable ? buildUpdateTraderPreferenceBits({
      ...traderParams, toggles: [{ target: TraderPreferenceToggleTarget.PositionAuthoritySwap, set: false }],
    }) : null,
    buildDelegateTrader({ ...traderParams, newPositionAuthority: nextAuthority as Authority }),
  ]);
  const instructions: TransactionInstruction[] = preference === null ? [] : [phoenixInstruction(preference)];
  instructions.push(phoenixInstruction(grant));
  if (review.transfer > 0n) {
    instructions.push(SystemProgram.transfer({
      fromPubkey: new PublicKey(refund ? delegate : account),
      toPubkey: new PublicKey(refund ? account : delegate),
      lamports: review.transfer,
    }));
  }
  return { ...review, account, delegate, instructions } as const;
}

export type PhoenixDelegationReview = Awaited<ReturnType<typeof reviewPhoenixDelegation>>;

export async function applyPhoenixDelegation(input: DelegationInput & {
  readonly review: PhoenixDelegationReview;
  readonly walletSigner: (coSigner?: string) => Promise<PublicMultiAuthorityLegacySigner>;
  readonly localSigner: GatewayRequestSigner;
}) {
  const { review, account, delegate } = input;
  if (!readAppConfig().ok || review.account !== account || review.delegate !== delegate || input.signal?.aborted) {
    throw new Error('Trading access changed. Review again.');
  }
  const refund = !review.enable && review.transfer > 0n;

  const recheck = (phase: 'before_wallet' | 'before_broadcast') => measureDelegation(input.traceId, phase, async () => {
    const { client } = await verifiedPhoenixClient(input.apiOrigin);
    const latest = await readDelegationTerms({ ...input, enable: review.enable }, client);
    if (latest.prior !== review.prior || latest.transfer !== review.transfer) {
      throw new Error('Trading access changed. Review again.');
    }
  });
  const id = Crypto.randomUUID();
  await submitPhoenixCommand({
    ...input, feePayer: account, delegation: review.enable ? 'enable' : 'revoke',
    publicSigner: () => input.walletSigner(refund ? delegate : undefined),
    ...(refund ? { refundSigner: input.localSigner } : {}),
  }, async () => {
    await recheck('before_wallet');
    return { instructions: review.instructions };
  }, id, input.traceId ?? id, Date.now() + 90_000, PHOENIX_NETWORK_FEE_CAP_LAMPORTS, undefined, () => recheck('before_broadcast'));

  const verified = await readPhoenixCrossTrader(input);
  if (review.enable) assertPhoenixPositionAuthority(verified, delegate);
  else if (verified?.positionAuthority !== account) throw new Error('Revoke is still being checked.');
}

function batchValue(result: SignedRpcBatchResult<DelegationRead> | undefined): DelegationRead {
  if (result === undefined) throw new Error('Trading account check unavailable.');
  if (!result.ok) throw result.error;
  return result.value;
}

async function measureDelegation<T>(
  traceId: string | undefined, phase: 'review' | 'before_wallet' | 'before_broadcast', work: () => Promise<T>,
): Promise<T> {
  if (traceId === undefined) return work();
  const startedAt = performance.now();
  let outcome: 'ok' | 'error' = 'error';
  try {
    const result = await work();
    outcome = 'ok';
    return result;
  } finally {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    const record = () => {
      console.info('[Perpal one-tap timing]', { phase, durationMs, outcome, traceId });
      recordClientTelemetry({ durationMs, operation: `trade.phoenix.one_tap.${phase}`, outcome, traceId });
    };
    if (typeof requestIdleCallback === 'function') requestIdleCallback(record);
    else record();
  }
}
