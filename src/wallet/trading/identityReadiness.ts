import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';

import type { AppConfig } from '@/config/appConfig';
import type { GatewayRequestSigner } from '@/integrations/api/gatewayClient';
import { signedSolanaRpc } from '@/integrations/api/signedSolanaRpc';
import { fetchFreshPacificaPortfolio } from '@/integrations/perps/pacifica/pacificaPortfolio';
import { hasPendingPacificaWithdrawal } from '@/integrations/perps/pacifica/pacificaWithdrawal';
import { readPendingTradeAction } from '@/integrations/perps/tradeActionStorage';

type IdentityReadinessInput = {
  readonly config: AppConfig;
  readonly signer: GatewayRequestSigner;
  readonly tradingWalletAddress: string;
};

/** A recorded identity can only be replaced after its assets and pending operations are cleared. */
export async function assertTradingWalletIdentityRetired(
  input: IdentityReadinessInput,
): Promise<void> {
  const [directExit, pacificaWithdrawal, pacifica, pacificaAction, pendingSwap] =
    await Promise.all([
      readPendingTradeAction(input.tradingWalletAddress, 'wallet-withdrawal'),
      hasPendingPacificaWithdrawal(input.tradingWalletAddress),
      fetchFreshPacificaPortfolio(
        input.config.perps.pacificaApiOrigin,
        input.tradingWalletAddress,
      ),
      readPendingTradeAction(input.tradingWalletAddress, 'pacifica'),
      readPendingTradeAction(input.tradingWalletAddress, 'wallet'),
    ]);
  if (directExit !== null) fail('A direct withdrawal is still pending confirmation.');
  if (pacificaWithdrawal) fail('A Pacifica withdrawal is still pending.');
  if (pacificaAction !== null) fail('A trading transaction is still pending confirmation.');
  if (pendingSwap !== null) fail('A swap is still pending confirmation.');
  if (
    pacifica.positionsCount > 0 || pacifica.ordersCount > 0 ||
    pacifica.stopOrdersCount > 0 || nonZero(pacifica.balance) ||
    nonZero(pacifica.pendingBalance)
  ) fail('Pacifica still holds positions, orders, collateral, or a pending balance.');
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
