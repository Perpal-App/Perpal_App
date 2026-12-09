import {
  buildDelegateTrader, buildUpdateTraderPreferenceBits, TraderPreferenceToggleTarget, type Authority,
} from '@ellipsis-labs/rise';
import { PublicKey, SystemProgram, type TransactionInstruction } from '@solana/web3.js';
import * as Crypto from 'expo-crypto';

import { readAppConfig } from '@/config/appConfig';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import type { PublicMultiAuthorityLegacySigner } from '@/integrations/solana/signedMultiAuthorityLegacyTransaction';
import { readNativeSolBalance } from '@/integrations/solana/stablecoinSwapBalances';
import { submitPhoenixCommand } from './phoenixOrderLifecycle';
import { assertPhoenixPositionAuthority, readPhoenixCrossTrader } from './phoenixPositionAuthority';
import { PHOENIX_NETWORK_FEE_CAP_LAMPORTS, phoenixInstruction, verifiedPhoenixClient, type PhoenixRpc } from './phoenixTransactions';

// Cover the fee payer's rent reserve plus up to 50 orders at Perpal's fee cap.
const TRADE_FEE_RESERVE = 50n * PHOENIX_NETWORK_FEE_CAP_LAMPORTS;

type DelegationInput = PhoenixRpc & {
  readonly account: string;
  readonly apiOrigin: string;
  readonly delegate: string;
};

export async function reviewPhoenixDelegation(input: DelegationInput & { readonly enable: boolean }) {
  const [trader, balance, rent] = await Promise.all([
    readPhoenixCrossTrader(input),
    readNativeSolBalance({ ...input, owner: input.delegate }),
    input.enable ? feePayerRent(input) : 0n,
  ]);
  if (trader === null) throw new Error('Fund your trading account.');
  if (input.enable && trader.state.quoteLotCollateral <= 0n) throw new Error('Fund your trading account.');
  if (trader.positionAuthority !== input.account && trader.positionAuthority !== input.delegate) {
    throw new Error('A different trading key is active.');
  }
  const target = rent + TRADE_FEE_RESERVE;
  return {
    prior: trader.positionAuthority,
    enable: input.enable,
    transfer: input.enable ? (target > balance ? target - balance : 0n) : balance,
  };
}

export type PhoenixDelegationReview = Awaited<ReturnType<typeof reviewPhoenixDelegation>>;

export async function applyPhoenixDelegation(input: DelegationInput & {
  readonly review: PhoenixDelegationReview;
  readonly walletSigner: (coSigner?: string) => Promise<PublicMultiAuthorityLegacySigner>;
  readonly localSigner: GatewayRequestSigner;
}) {
  const config = readAppConfig();
  if (!config.ok) throw new Error('Trading configuration is unavailable.');
  const { client } = await verifiedPhoenixClient(input.apiOrigin);
  const { review, account, delegate } = input;
  const nextAuthority = review.enable ? delegate : account;
  const refund = !review.enable && review.transfer > 0n;
  const traderParams = {
    traderWallet: account as Authority,
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
    phoenixAddresses: {
      phoenixProgramAddress: client.pda.getProgramAddress(),
      logAuthorityAddress: await client.pda.getLogAuthorityAddress(),
      globalConfigurationAddress: await client.pda.getGlobalConfigurationAddress(),
    },
  };
  const instructions: TransactionInstruction[] = [];
  if (review.enable) {
    instructions.push(phoenixInstruction(await buildUpdateTraderPreferenceBits({
      ...traderParams, toggles: [{ target: TraderPreferenceToggleTarget.PositionAuthoritySwap, set: false }],
    })));
  }
  instructions.push(phoenixInstruction(await buildDelegateTrader({
    ...traderParams, newPositionAuthority: nextAuthority as Authority,
  })));
  if (review.transfer > 0n) {
    instructions.push(SystemProgram.transfer({
      fromPubkey: new PublicKey(refund ? delegate : account),
      toPubkey: new PublicKey(refund ? account : delegate),
      lamports: review.transfer,
    }));
  }

  const recheck = async () => {
    const latest = await reviewPhoenixDelegation({ ...input, enable: review.enable });
    if (latest.prior !== review.prior || latest.transfer !== review.transfer) {
      throw new Error('Trading access changed. Review again.');
    }
  };
  const id = Crypto.randomUUID();
  await submitPhoenixCommand({
    ...input, feePayer: account, delegation: review.enable ? 'enable' : 'revoke',
    publicSigner: () => input.walletSigner(refund ? delegate : undefined),
    ...(refund ? { refundSigner: input.localSigner } : {}),
  }, async () => {
    await recheck();
    return { instructions };
  }, id, id, Date.now() + 90_000, PHOENIX_NETWORK_FEE_CAP_LAMPORTS, undefined, recheck);

  const verified = await readPhoenixCrossTrader(input);
  if (review.enable) assertPhoenixPositionAuthority(verified, delegate);
  else if (verified?.positionAuthority !== account) throw new Error('Revoke is still being checked.');
}

async function feePayerRent(input: PhoenixRpc): Promise<bigint> {
  const rent = await signedSolanaRpc<number>({
    ...input, method: 'getMinimumBalanceForRentExemption', params: [0, { commitment: 'confirmed' }],
  });
  if (!Number.isSafeInteger(rent) || rent < 0) throw new Error('Network fees unavailable.');
  return BigInt(rent);
}
