import { useEffect, useRef } from 'react';

import type { DialogOrigin } from '@/components/ui/ConfirmDialog';
import { openConfirm } from '@/components/ui/ConfirmQuestion';
import { readAppConfig } from '@/config/appConfig';
import { amountFromBaseUnits, formatAmount } from '@/domain/money/amount';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { readPhoenixWithdrawableBaseUnits } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { readPhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import { PHOENIX_NETWORK_FEE_CAP_TEXT, withPhoenixAction } from '@/integrations/perps/phoenix/phoenixTransactions';
import {
  ensurePhoenixCollateralInWallet, fetchPhoenixWithdrawalTerms, PhoenixReleasePendingError, warmPhoenixWithdrawalBlockhash,
  type PhoenixWithdrawalBlockhash,
} from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { reconcilePendingTradeAction } from '@/integrations/perps/tradeActionRecovery';
import { readTokenAccountRent, swapTokenAccountExists } from '@/integrations/solana/stablecoinSwapBalances';
import { showAppProgressToast, showAppToast, toastReason } from '@/storage/appToast';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

/** From the Trading Account to the main wallet, each as its own 3D object. */
const TRANSFER_ROUTE = {
  from: { label: 'Trading Account', icon: 'tradingAccount' },
  to: { label: 'Main wallet', icon: 'wallet' },
} as const;
/** A new account, or one with nothing free in the Trading Account: an empty box and what would fill it. */
const EMPTY_TRANSFER = {
  icon: 'noMoney',
  title: 'No USDC to transfer',
  hint: 'Profits and unused margin from your trades land here.',
} as const;
const DISABLED_TRANSFER = { label: 'Transfer', enabled: false } as const;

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
    const cached = readPhoenixPortfolioSnapshot(apiOrigin, account);
    const cachedBalance = cached.status === 'ready' ? cached.data?.availableToWithdraw : undefined;
    const knownEmpty = cachedBalance === '0';
    const question = openConfirm({
      title: 'Transfer USDC',
      route: TRANSFER_ROUTE,
      ...(knownEmpty ? { empty: EMPTY_TRANSFER } : {}),
      hero: { label: 'You receive', value: null, unit: 'USDC', credit: true },
      // Grows out of the Transfer button and goes back into it, as the notifications grow from the bell.
      ...(origin === undefined ? {} : { origin }),
      rows: [
        { label: 'Amount', value: null },
        { label: 'Transfer fee', value: null },
        { label: 'Max network fee', value: null },
      ],
      confirm: DISABLED_TRANSFER,
      busy: !knownEmpty,
    }, signal);
    void question.answer.then((approved) => {
      if (!approved) abort.abort();
    });
    const showStatus = async (message: string) => {
      question.update({ message, confirm: DISABLED_TRANSFER, busy: false });
      await question.answer;
    };
    const readDetails = () => Promise.all([
      fetchPhoenixWithdrawalTerms(apiOrigin, rpc),
      swapTokenAccountExists({ ...rpc, owner: account, mint }),
    ] as const);

    let stopTransferring: (() => void) | undefined;
    try {
      const details = knownEmpty ? null : readDetails();
      // A fee or account read can fail before the balance check has established that it is needed.
      void details?.catch(() => undefined);
      const gross = await readPhoenixWithdrawableBaseUnits(apiOrigin, account, signal);
      if (signal.aborted) return;
      if (gross <= 0n) {
        question.update({ empty: EMPTY_TRANSFER, message: undefined, confirm: DISABLED_TRANSFER, busy: false });
        await question.answer;
        return;
      }

      // The cached balance said empty, but there is USDC now: back to the transfer's own figures.
      if (knownEmpty) question.update({ empty: undefined, message: undefined, busy: true });
      const [terms, walletExists] = await (details ?? readDetails());
      if (signal.aborted) return;
      if (terms.queued) {
        await showStatus('Transfers are queued. Try again shortly.');
        return;
      }
      if (gross <= terms.feeBaseUnits) {
        await showStatus(`Available USDC must exceed the ${formatUsdc(terms.feeBaseUnits)} transfer fee.`);
        return;
      }
      const rent = walletExists ? 0n : await readTokenAccountRent(rpc);
      if (signal.aborted) return;
      const expiresAtMs = Date.now() + 45_000;
      let warmedBlockhash: PhoenixWithdrawalBlockhash | null = null;
      void warmPhoenixWithdrawalBlockhash(rpc).then((ready) => { warmedBlockhash = ready; });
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
      const approvedAtMs = performance.now();
      stopTransferring = showAppProgressToast('Transferring USDC…');
      const receipt = await withPhoenixAction(account, async () => {
        const previous = await reconcilePendingTradeAction({ ...rpc, owner: account, provider: 'phoenix' });
        if (previous === 'pending' || previous === 'indexing') throw new Error('A trade action is still confirming.');
        return ensurePhoenixCollateralInWallet(null, {
          ...rpc, account, apiOrigin, feePayer: account, mint, publicSigner: session.phoenixSigner,
          reviewedGross: gross, reviewedFeeBaseUnits: terms.feeBaseUnits, destinationRentLamports: rent,
          reviewedUntilMs: expiresAtMs, approvedAtMs, warmedBlockhash,
        });
      });
      stopTransferring();
      if (!signal.aborted) {
        showAppToast(receipt === null
          ? { outcome: 'info', message: 'No USDC was transferred.' }
          : { outcome: 'success', message: 'USDC moved to wallet' });
      }
    } catch (cause) {
      stopTransferring?.();
      if (signal.aborted) return;
      if (stopTransferring === undefined) {
        await showStatus('Couldn’t load transfer details. Close this card and try again.');
        return;
      }
      showAppToast(cause instanceof PhoenixReleasePendingError
        ? { outcome: 'info', message: 'USDC transfer confirming…' }
        : { outcome: 'error', message: toastReason(cause, 'USDC transfer failed. Retry.') });
      requestWalletBalanceRefresh(account);
      onSettled();
    } finally {
      if (request.current === abort) request.current = null;
      question.dismiss();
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
