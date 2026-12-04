import { PublicKey } from '@solana/web3.js';
import { isConnected, useEmbeddedSolanaWallet } from '@privy-io/expo';

import { readAppConfig } from '@/config/appConfig';
import { parseAmount } from '@/domain/money/amount';
import type {
  WalletBalance,
  WalletBalances,
} from '@/features/account/hooks/useWalletBalances';
import {
  formatTokenAmount,
  listWalletTokens,
  type WithdrawableToken,
} from '@/features/portfolio/components/withdrawalAssets';
import {
  availablePhoenixReturnBaseUnits,
  pendingPhoenixWithdrawalBaseUnits,
  PHOENIX_MINIMUM_WITHDRAWAL_BASE_UNITS,
  type PhoenixReleaseReceipt,
} from '@/integrations/perps/phoenix/phoenixWithdrawal';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { listTradingCollateralOptions } from '@/integrations/perps/providerCollateral';
import {
  createPrivyLegacyTransactionAuthority,
  createPrivyMultiAuthorityLegacySigner,
  isPrivyWalletAddress,
} from '@/integrations/privy/privySolanaTransactionAuthority';
import { DirectWithdrawalError } from '@/integrations/solana/directWithdrawal';
import { TransactionSigningError } from '@/integrations/solana/signedLegacyTransaction';

export type DirectWithdrawalSource = 'trading' | 'main';

export function withdrawalDestination(address: string, defaultAddress: string | null): string {
  const destination = address.trim() || defaultAddress;
  if (destination === null) throw new Error('Enter a valid Solana address.');
  return new PublicKey(destination).toBase58();
}

export type WithdrawalOption = WithdrawableToken & {
  readonly id: string;
  readonly source: DirectWithdrawalSource;
  readonly balanceLabel?: string;
};

export function directWithdrawalOptions(
  balances: WalletBalances | null,
  snapshot: PhoenixPortfolioSnapshot | null,
  feeBaseUnits: bigint | null,
): readonly WithdrawalOption[] {
  const main = directWithdrawalTokens(balances, 'main', null, null);
  const trading = directWithdrawalTokens(balances, 'trading', snapshot, feeBaseUnits);
  const tokenId = (token: WithdrawableToken) => token.id ?? token.asset.mint;
  const mainIds = new Set(main.map(tokenId));
  const tradingIds = new Set(trading.map(tokenId));

  return [
    ...main.map((token): WithdrawalOption => ({
      ...token,
      id: `main:${tokenId(token)}`,
      source: 'main',
      ...(tradingIds.has(tokenId(token)) ? { balanceLabel: 'Available funds' } : {}),
    })),
    ...trading.map((token): WithdrawalOption => ({
      ...token,
      id: `trading:${tokenId(token)}`,
      source: 'trading',
      ...(mainIds.has(tokenId(token)) || token.phoenixRelease !== undefined
        ? { balanceLabel: 'Trading funds' }
        : {}),
    })),
  ];
}

export type PhoenixReleaseRequirement =
  | {
      readonly amountBaseUnits: bigint;
      readonly kind: 'new';
      readonly feeBaseUnits: bigint;
      readonly shortfallBaseUnits: bigint;
      readonly targetWalletBalanceBaseUnits: bigint;
    }
  | {
      readonly amountBaseUnits: bigint;
      readonly kind: 'resume';
    };

function directWithdrawalTokens(
  balances: WalletBalances | null,
  source: DirectWithdrawalSource,
  snapshot: PhoenixPortfolioSnapshot | null,
  feeBaseUnits: bigint | null,
): readonly WithdrawableToken[] {
  const config = readAppConfig();
  const configured = config.ok
    ? listTradingCollateralOptions(config.value.perps.usdcMint, config.value.perps.usdtMint)
    : [];
  const wallet = balances?.[source === 'main' ? 'mainWallet' : 'tradingWallet'] ?? null;
  const tokens = [...listWalletTokens(wallet, configured)];
  if (source !== 'trading' || !config.ok || snapshot === null || feeBaseUnits === null) return tokens;

  const provider = phoenixAvailability(snapshot, feeBaseUnits);
  if (provider === null || provider.netBaseUnits <= 0n) return tokens;

  const usdc = configured.find((asset) => asset.mint === config.value.perps.usdcMint);
  if (usdc === undefined) return tokens;
  const index = tokens.findIndex((token) => token.asset.mint === usdc.mint);
  const walletBaseUnits = index >= 0 ? tokens[index]?.baseUnits ?? 0n : 0n;
  const release = {
    feeBaseUnits,
    grossBaseUnits: provider.grossBaseUnits,
    netBaseUnits: provider.netBaseUnits,
    walletBaseUnits,
  };
  if (index >= 0) {
    const existing = tokens[index]!;
    tokens[index] = {
      ...existing,
      baseUnits: walletBaseUnits + provider.netBaseUnits,
      phoenixRelease: release,
    };
    return tokens;
  }

  const providerToken: WithdrawableToken = {
    asset: { ...usdc, kind: 'spl' },
    baseUnits: provider.netBaseUnits,
    id: `spl:${usdc.mint}`,
    phoenixRelease: release,
  };
  const nativeIndex = tokens.findIndex((token) => token.asset.kind !== 'native');
  tokens.splice(nativeIndex < 0 ? tokens.length : nativeIndex, 0, providerToken);
  return tokens;
}

export function walletAssetBalance(
  wallet: WalletBalance | null | undefined,
  token: WithdrawableToken,
): bigint {
  if (wallet === null || wallet === undefined) return 0n;
  if (token.asset.kind === 'native') return wallet.solLamports;
  return wallet.holdings.find((holding) => holding.mint === token.asset.mint)?.baseUnits ?? 0n;
}

export async function preparePhoenixReleaseRequirement(input: {
  readonly account: string;
  readonly grossAvailableBaseUnits: bigint;
  readonly targetWalletBalanceBaseUnits: bigint;
  readonly walletBaseUnits: bigint;
  readonly fetchTerms: () => Promise<{ readonly feeBaseUnits: bigint; readonly queued: boolean }>;
}): Promise<PhoenixReleaseRequirement | null> {
  const shortfall = input.targetWalletBalanceBaseUnits - input.walletBaseUnits;
  if (shortfall <= 0n) return null;

  const pending = await pendingPhoenixWithdrawalBaseUnits(input.account);
  if (pending !== null) return { amountBaseUnits: pending, kind: 'resume' };

  const { feeBaseUnits, queued } = await input.fetchTerms();
  if (queued) throw new Error('Phoenix withdrawals are queued. Try again shortly.');
  const grossRequired = shortfall + feeBaseUnits;
  const amountBaseUnits = grossRequired < PHOENIX_MINIMUM_WITHDRAWAL_BASE_UNITS
    ? PHOENIX_MINIMUM_WITHDRAWAL_BASE_UNITS : grossRequired;
  if (amountBaseUnits > input.grossAvailableBaseUnits) {
    throw new Error('Phoenix withdrawal amount changed. Review the updated maximum.');
  }
  return {
    amountBaseUnits,
    feeBaseUnits,
    kind: 'new',
    shortfallBaseUnits: shortfall,
    targetWalletBalanceBaseUnits: input.targetWalletBalanceBaseUnits,
  };
}

export async function publicTransactionAuthority(
  owner: string,
  wallet: ReturnType<typeof useEmbeddedSolanaWallet>,
) {
  return createPrivyLegacyTransactionAuthority({
    address: owner,
    provider: await withdrawalProvider(owner, wallet),
  });
}

export async function publicFeePayerAuthority(
  feePayer: string,
  owner: string,
  wallet: ReturnType<typeof useEmbeddedSolanaWallet>,
) {
  return createPrivyMultiAuthorityLegacySigner({
    address: feePayer,
    coSignerAddress: owner,
    provider: await withdrawalProvider(feePayer, wallet),
  });
}

async function withdrawalProvider(
  owner: string,
  wallet: ReturnType<typeof useEmbeddedSolanaWallet>,
) {
  if (!isConnected(wallet)) {
    throw new DirectWithdrawalError('Reconnect your account to withdraw.', 'signer_unavailable');
  }
  const publicWallet = wallet.wallets.find((candidate) => candidate.walletIndex === 0);
  if (publicWallet === undefined || !isPrivyWalletAddress(owner, publicWallet.address)) {
    throw new DirectWithdrawalError('Account changed. Review the withdrawal again.', 'signer_mismatch');
  }
  return publicWallet.getProvider();
}

/**
 * A failure as one short sentence pair, because this is raised as a toast.
 *
 * Each of these used to be a full explanation — the on-chain failure ran to ninety-eight characters —
 * and the bar could show about half of one. Cutting the tail cut the reassurance, which on a transfer
 * failure is the part that matters. Every case now says what happened and what became of the amount, in
 * that order, inside `TOAST_MESSAGE_LIMIT`. Nothing true was dropped: a failed transfer may still have
 * cost a network fee, and that is still stated.
 */
export function directErrorMessage(cause: unknown): string {
  if (cause instanceof DirectWithdrawalError) return cause.message;
  if (cause instanceof TransactionSigningError) {
    if (cause.code === 'transaction_failed') {
      return 'Transfer failed on-chain. Amount unmoved, fee may apply.';
    }
    if (cause.code === 'submission_rejected') {
      return 'Solana rejected the transfer. Amount unmoved.';
    }
    if (cause.code === 'blockhash_expired') return 'Preview expired. Review it again.';
    if (cause.code.includes('signature')) return 'Not approved. No funds moved.';
  }
  if (cause instanceof Error && (
    cause.message.includes('Phoenix') ||
    cause.message.includes('trading withdrawal')
  )) {
    if (cause.message.includes('Phoenix status is unavailable')) {
      return 'Phoenix status is unavailable. Your release is saved to resume.';
    }
    return cause.message;
  }
  return 'Withdrawal did not complete. Balances refreshed.';
}

export function sol(lamports: bigint): string {
  return `${formatTokenAmount(lamports, 9)} SOL`;
}

function usdc(baseUnits: bigint): string {
  return `${formatTokenAmount(baseUnits, 6)} USDC`;
}

/**
 * What "Max" just put in the amount field.
 *
 * SOL adds `Fee reserved` because the figure is deliberately below the balance shown above the field,
 * and that gap is the one thing the reader cannot work out for themselves. It does not name the reserve
 * in lamports: the exact fee is on the review, and spelling it out here pushed the line past the width
 * the toast has. SPL amounts are the whole balance, so there is nothing to explain.
 */
export function withdrawalMaximumMessage(token: WithdrawalOption, maximum: bigint): string {
  const release = token.phoenixRelease;
  if (release === undefined) return maxAmountMessage({
    decimals: token.asset.decimals, kind: token.asset.kind, maxBaseUnits: maximum, symbol: token.asset.symbol,
  });
  return `Withdraw all ${formatTokenAmount(release.walletBaseUnits + release.grossBaseUnits, 6)} USDC. ` +
    `Receive ${formatTokenAmount(maximum, 6)} USDC after the withdrawal fee.`;
}

export function maxAmountMessage(input: {
  readonly decimals: number;
  readonly kind: 'native' | 'spl';
  readonly maxBaseUnits: bigint;
  readonly symbol: string;
}): string {
  const amount = `Max ${formatTokenAmount(input.maxBaseUnits, input.decimals)} ${input.symbol}.`;
  return input.kind === 'native' ? `${amount} Fee reserved.` : amount;
}

/**
 * Why "Max" had nothing to offer, as the missing prerequisite rather than a range to type into.
 *
 * A SOL balance too small to cover its own fee and an empty token balance are different problems with
 * different next steps, and neither is solved by entering a smaller number.
 */
export function emptyBalanceMessage(input: {
  readonly kind: 'native' | 'spl';
  readonly symbol: string;
}): string {
  return input.kind === 'native'
    ? 'Not enough SOL for the network fee.'
    : `No ${input.symbol} left to withdraw.`;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 5)}…${address.slice(-5)}`;
}

function phoenixAvailability(
  snapshot: PhoenixPortfolioSnapshot,
  withdrawalFeeBaseUnits: bigint,
): { readonly grossBaseUnits: bigint; readonly netBaseUnits: bigint } | null {
  try {
    const grossBaseUnits = parseAmount(snapshot.availableToWithdraw, 6).baseUnits;
    return {
      grossBaseUnits,
      netBaseUnits: availablePhoenixReturnBaseUnits(
        grossBaseUnits,
        withdrawalFeeBaseUnits,
      ),
    };
  } catch {
    return null;
  }
}

/** Review rows disclose the destination, on-chain visibility, and applicable costs. */
export function directReviewRows(
  plan: {
    readonly amountBaseUnits: bigint;
    readonly destinationAddress: string;
    readonly feeLamports: bigint;
    readonly feePayer: string;
    readonly owner: string;
    readonly rentLamports: bigint;
  },
  release: PhoenixReleaseReceipt | null = null,
): readonly { readonly label: string; readonly value: string }[] {
  const walletContribution = release === null || plan.amountBaseUnits <= release.creditedBaseUnits
    ? 0n
    : plan.amountBaseUnits - release.creditedBaseUnits;
  const retainedCredit = release === null || release.creditedBaseUnits <= plan.amountBaseUnits
    ? 0n
    : release.creditedBaseUnits - plan.amountBaseUnits;
  return [
    ...(release === null
      ? []
      : [
          { label: 'Phoenix withdrawal', value: usdc(release.requestedBaseUnits) },
          { label: 'Withdrawal fee', value: usdc(release.feeBaseUnits) },
          { label: 'From Phoenix', value: usdc(release.creditedBaseUnits) },
        ]),
    ...(walletContribution > 0n
      ? [{ label: 'From available funds', value: usdc(walletContribution) }]
      : []),
    ...(retainedCredit > 0n
      ? [{ label: 'Remaining in app', value: usdc(retainedCredit) }]
      : []),
    { label: 'To', value: shortAddress(plan.destinationAddress) },
    { label: 'Route', value: 'Public on Solana' },
    { label: 'Network fee', value: sol(plan.feeLamports) },
    ...(plan.feePayer !== plan.owner
      ? [{ label: 'Network costs from', value: 'Available SOL' }]
      : []),
    ...(plan.rentLamports > 0n
      ? [{ label: 'Account rent', value: sol(plan.rentLamports) }]
      : []),
  ];
}

export const DIRECT_REVIEW_NOTE = 'A failed transfer leaves the amount available.';
