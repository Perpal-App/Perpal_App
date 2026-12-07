import { useEffect, useRef } from 'react';

import type { DialogOrigin } from '@/components/ui/ConfirmDialog';
import { openConfirm } from '@/components/ui/ConfirmQuestion';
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

/** From the Trading Account to the main wallet, each as its own 3D object. */
const TRANSFER_ROUTE = {
  from: { label: 'Trading Account', icon: 'tradingAccount' },
  to: { label: 'Main wallet', icon: 'wallet' },
} as const;

/** Reviews and transfers the USDC that Phoenix currently allows the user to withdraw. */
export function useReturnPhoenixCollateral(onSettled: () => void): (origin?: DialogOrigin) => void {
  const session = useTradingSession();
  const account = session.status === 'ready' ? session.mainWalletAddress : null;
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, [account]);

  const reviewAndTransfer = async (origin?: DialogOrigin) => {
    const config = readAppConfig();
    const signer = session.signer;
    if (!config.ok || account === null || signer === null || request.current !== null) return;
    const abort = new AbortController();
    request.current = abort;
    const { signal } = abort;
    const { phoenixApiOrigin: apiOrigin, usdcMint: mint } = config.value.perps;
    const rpc = { rpcUrl: config.value.api.rpcUrl, signer, signal };
    const question = openConfirm({
      title: 'Transfer USDC',
      route: TRANSFER_ROUTE,
      hero: { label: 'You receive', value: null, unit: 'USDC', credit: true },
      // Grows out of the Transfer button and goes back into it, as the notifications grow from the bell.
      ...(origin === undefined ? {} : { origin }),
      rows: [
        { label: 'Amount', value: null },
        { label: 'Transfer fee', value: null },
        { label: 'Max network fee', value: null },
      ],
      confirm: { label: 'Transfer', enabled: false },
      busy: true,
    }, signal);
    void question.answer.then((approved) => {
      if (!approved) abort.abort();
    });
    let stopTransferring: (() => void) | undefined;
    try {
      const [portfolio, terms, wallet] = await Promise.all([
        fetchFreshPhoenixPortfolio(apiOrigin, account, signal),
        fetchPhoenixWithdrawalTerms(apiOrigin, rpc),
        readSwapTokenAccount({ ...rpc, owner: account, mint, decimals: 6 }),
      ]);
      if (signal.aborted) return;
      const gross = parseAmount(portfolio.availableToWithdraw, 6).baseUnits;
      if (gross <= 0n) throw new Error('No USDC is available to transfer.');
      if (terms.queued) throw new Error('Transfers are queued. Try again shortly.');
      if (gross <= terms.feeBaseUnits) {
        throw new Error(`The balance must be above the ${formatUsdc(terms.feeBaseUnits)} transfer fee.`);
      }
      const rent = wallet.exists ? 0n : await readTokenAccountRent(rpc);
      if (signal.aborted) return;
      const expiresAtMs = Date.now() + 45_000;
      question.update({
        hero: { label: 'You receive', value: formatUsdcFigure(gross - terms.feeBaseUnits), unit: 'USDC', credit: true },
        rows: [
          { label: 'Amount', value: formatUsdc(gross) },
          { label: 'Transfer fee', value: formatUsdc(terms.feeBaseUnits) },
          { label: 'Max network fee', value: PHOENIX_NETWORK_FEE_CAP_TEXT },
          ...(rent === 0n ? [] : [{ label: 'Account rent', value: `${formatAmount(amountFromBaseUnits(rent, 9))} SOL` }]),
        ],
        confirm: { label: 'Transfer', enabled: true },
        busy: false,
      });
      if (!(await question.answer) || signal.aborted) return;
      stopTransferring = showAppProgressToast('Transferring USDC…');
      const receipt = await withPhoenixAction(account, async () => {
        const previous = await reconcilePendingTradeAction({ ...rpc, owner: account, provider: 'phoenix' });
        if (previous === 'pending' || previous === 'indexing') throw new Error('A trade action is still confirming.');
        return ensurePhoenixCollateralInWallet(null, {
          ...rpc, account, apiOrigin, feePayer: account, mint, publicSigner: session.phoenixSigner,
          reviewedGross: gross, reviewedFeeBaseUnits: terms.feeBaseUnits, destinationRentLamports: rent,
          reviewedUntilMs: expiresAtMs,
        });
      });
      stopTransferring();
      if (!signal.aborted) {
        showAppToast(receipt === null
          ? { outcome: 'info', message: 'No USDC was transferred.' }
          : { outcome: 'success', message: 'USDC transferred to Main wallet' });
      }
    } catch (cause) {
      stopTransferring?.();
      if (!signal.aborted) {
        showAppToast(cause instanceof PhoenixReleasePendingError
          ? { outcome: 'info', message: 'USDC transfer confirming…' }
          : { outcome: 'error', message: toastReason(cause, 'Couldn’t transfer USDC.') });
      }
    } finally {
      if (request.current === abort) request.current = null;
      question.dismiss();
      if (!signal.aborted && stopTransferring !== undefined) {
        requestWalletBalanceRefresh(account);
        onSettled();
      }
    }
  };

  return (origin?: DialogOrigin) => void reviewAndTransfer(origin);
}

function formatUsdc(baseUnits: bigint): string {
  return `${formatAmount(amountFromBaseUnits(baseUnits, 6))} USDC`;
}

/** The amount alone, without its unit, for the balloon figure (the unit is set beside it). */
function formatUsdcFigure(baseUnits: bigint): string {
  return formatAmount(amountFromBaseUnits(baseUnits, 6));
}
