import { useEffect, useRef } from 'react';

import { askConfirm } from '@/components/ui/ConfirmQuestion';
import { readAppConfig } from '@/config/appConfig';
import { amountFromBaseUnits, formatAmount, parseAmount } from '@/domain/money/amount';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { fetchFreshPhoenixPortfolio } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { PHOENIX_NETWORK_FEE_CAP_TEXT, withPhoenixAction } from '@/integrations/perps/phoenix/phoenixTransactions';
import {
  ensurePhoenixCollateralInWallet, fetchPhoenixWithdrawalTerms, PhoenixReleasePendingError,
} from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import { readSwapTokenAccount, readTokenAccountRent } from '@/integrations/solana/stablecoinSwapBalances';
import { showAppProgressToast, showAppToast, toastReason } from '@/storage/appToast';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

/** Reviews the free collateral left on Phoenix when it could not return after a close. */
export function useReturnPhoenixCollateral(onSettled: () => void): () => void {
  const session = useTradingSession();
  const account = session.status === 'ready' ? session.mainWalletAddress : null;
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, [account]);

  const reviewAndReturn = async () => {
    const config = readAppConfig();
    const signer = session.signer;
    if (!config.ok || account === null || signer === null || request.current !== null) return;
    const abort = new AbortController();
    request.current = abort;
    const { signal } = abort;
    const { phoenixApiOrigin: apiOrigin, usdcMint: mint } = config.value.perps;
    const rpc = { rpcUrl: config.value.api.rpcUrl, signer, signal };
    let stopReturning: (() => void) | undefined;
    try {
      const [portfolio, terms, wallet] = await Promise.all([
        fetchFreshPhoenixPortfolio(apiOrigin, account, signal),
        fetchPhoenixWithdrawalTerms(apiOrigin, rpc),
        readSwapTokenAccount({ ...rpc, owner: account, mint, decimals: 6 }),
      ]);
      if (signal.aborted) return;
      const gross = parseAmount(portfolio.availableToWithdraw, 6).baseUnits;
      if (portfolio.positions.length > 0 || portfolio.orders.some((order) => !order.reduceOnly)) {
        throw new Error('USDC is still held for trades.');
      }
      if (terms.queued) throw new Error('Phoenix withdrawals are queued.');
      if (gross <= terms.feeBaseUnits) throw new Error('Available USDC is below the withdrawal fee.');
      const rent = wallet.exists ? 0n : await readTokenAccountRent(rpc);
      const expiresAtMs = Date.now() + 45_000;
      const approved = await askConfirm({
        title: 'Return USDC to wallet',
        rows: [
          { label: 'You receive', value: formatUsdc(gross - terms.feeBaseUnits) },
          { label: 'Withdrawal fee', value: formatUsdc(terms.feeBaseUnits) },
          { label: 'Max network fee', value: PHOENIX_NETWORK_FEE_CAP_TEXT },
          ...(rent === 0n ? [] : [{ label: 'Account rent', value: `${formatAmount(amountFromBaseUnits(rent, 9))} SOL` }]),
          { label: 'To wallet', value: account, stacked: true },
        ],
        confirm: { label: 'Return USDC', enabled: true },
      }, signal);
      if (!approved || signal.aborted) return;
      stopReturning = showAppProgressToast('Returning USDC…');
      const receipt = await withPhoenixAction(account, async () => {
        const previous = await reconcilePendingTradeAction({ ...rpc, owner: account, provider: 'phoenix' });
        if (previous === 'pending' || previous === 'indexing') throw new Error('A Phoenix action is still confirming.');
        return ensurePhoenixCollateralInWallet(null, {
          ...rpc, account, apiOrigin, feePayer: account, mint, onlyIdle: true, publicSigner: session.phoenixSigner,
          reviewedGross: gross, reviewedFeeBaseUnits: terms.feeBaseUnits, destinationRentLamports: rent,
          reviewedUntilMs: expiresAtMs,
        });
      });
      stopReturning();
      if (!signal.aborted) {
        showAppToast(receipt === null
          ? { outcome: 'info', message: 'USDC is still held for trades.' }
          : { outcome: 'success', message: 'USDC back in wallet' });
      }
    } catch (cause) {
      stopReturning?.();
      if (!signal.aborted) {
        showAppToast(cause instanceof PhoenixReleasePendingError
          ? { outcome: 'info', message: 'USDC return confirming…' }
          : { outcome: 'error', message: toastReason(cause, 'Couldn’t return USDC.') });
      }
    } finally {
      if (request.current === abort) request.current = null;
      if (!signal.aborted && stopReturning !== undefined) {
        requestWalletBalanceRefresh(account);
        onSettled();
      }
    }
  };

  return () => void reviewAndReturn();
}

function formatUsdc(baseUnits: bigint): string {
  return `${formatAmount(amountFromBaseUnits(baseUnits, 6))} USDC`;
}
