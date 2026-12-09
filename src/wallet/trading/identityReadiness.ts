import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';

import type { AppConfig } from '@/config/appConfig';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import { fetchFreshPhoenixPortfolio } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { hasPendingPhoenixWithdrawal } from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { readPendingTradeAction } from '@/integrations/perps/tradeActionStorage';
import { readPriceAlerts } from '@/integrations/price-alerts/client';

type IdentityReadinessInput = {
  readonly config: AppConfig;
  readonly signer: GatewayRequestSigner;
  readonly tradingWalletAddress: string;
};

/** A recovery on a new install only saves a derived wallet when there is prior use to recover. */
export async function hasPreviousTradingWallet(input: IdentityReadinessInput): Promise<boolean> {
  const results = await Promise.allSettled([
    fetchFreshPhoenixPortfolio(input.config.perps.phoenixApiOrigin, input.tradingWalletAddress)
      .then((portfolio) => portfolio.initialized),
    signedSolanaRpc<unknown>({
      method: 'getSignaturesForAddress',
      params: [input.tradingWalletAddress, { limit: 1, commitment: 'confirmed' }],
      rpcUrl: input.config.api.rpcUrl,
      signer: input.signer,
    }).then((signatures) => {
      if (!Array.isArray(signatures)) throw new Error('Previous history unavailable.');
      return signatures.length > 0;
    }),
    readPriceAlerts(input.signer).then((alerts) => alerts.length > 0),
  ]);
  if (results.some((result) => result.status === 'fulfilled' && result.value)) return true;
  if (results.some((result) => result.status === 'rejected')) throw new Error('Previous wallet check failed.');
  return false;
}

/** A recorded identity can only be replaced after its assets and pending operations are cleared. */
export async function assertTradingWalletIdentityRetired(
  input: IdentityReadinessInput,
): Promise<void> {
  const [directExit, phoenixWithdrawal, phoenix, phoenixAction, pendingSwap] =
    await Promise.all([
      readPendingTradeAction(input.tradingWalletAddress, 'wallet-withdrawal'),
      hasPendingPhoenixWithdrawal(input.tradingWalletAddress),
      fetchFreshPhoenixPortfolio(
        input.config.perps.phoenixApiOrigin,
        input.tradingWalletAddress,
      ),
      readPendingTradeAction(input.tradingWalletAddress, 'phoenix'),
      readPendingTradeAction(input.tradingWalletAddress, 'wallet'),
    ]);
  if (directExit !== null) fail('A direct withdrawal is still pending confirmation.');
  if (phoenixWithdrawal) fail('A Phoenix withdrawal is still pending.');
  if (phoenixAction !== null) fail('A trading transaction is still pending confirmation.');
  if (pendingSwap !== null) fail('A swap is still pending confirmation.');
  if (
    phoenix.positionsCount > 0 || phoenix.ordersCount > 0 ||
    phoenix.stopOrdersCount > 0 || nonZero(phoenix.balance) ||
    nonZero(phoenix.pendingBalance)
  ) fail('Phoenix still holds positions, orders, collateral, or a pending balance.');
  const [sol, spl, token2022] = await Promise.all([
    readSolBalance(input),
    hasTokenAccounts(input, TOKEN_PROGRAM_ID.toBase58()),
    hasTokenAccounts(input, TOKEN_2022_PROGRAM_ID.toBase58()),
  ]);
  if (sol !== 0n || spl || token2022) {
    fail('The saved trading account still holds assets or token accounts. Restore access before replacing it.');
  }
}

async function readSolBalance(input: IdentityReadinessInput): Promise<bigint> {
  const result = await signedSolanaRpc<{ readonly value: number }>({
    method: 'getBalance',
    params: [input.tradingWalletAddress, { commitment: 'confirmed' }],
    rpcUrl: input.config.api.rpcUrl,
    signer: input.signer,
  });
  if (!Number.isSafeInteger(result.value) || result.value < 0) {
    fail('The saved account’s SOL balance could not be verified.');
  }
  return BigInt(result.value);
}

async function hasTokenAccounts(input: IdentityReadinessInput, programId: string): Promise<boolean> {
  const result = await signedSolanaRpc<{ readonly value: unknown }>({
    method: 'getTokenAccountsByOwner',
    params: [input.tradingWalletAddress, { programId }, { commitment: 'confirmed', encoding: 'jsonParsed' }],
    rpcUrl: input.config.api.rpcUrl,
    signer: input.signer,
  });
  if (!Array.isArray(result.value)) fail('The saved account’s holdings could not be verified.');
  return result.value.length > 0;
}

function nonZero(value: string): boolean {
  return !/^0+(?:\.0+)?$/u.test(value);
}

function fail(message: string): never {
  throw new Error(message);
}
