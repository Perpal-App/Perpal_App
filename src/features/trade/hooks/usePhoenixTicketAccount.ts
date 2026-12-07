import { useWalletBalances } from '@/features/account/hooks/useWalletBalances';
import { usePhoenixTicketPortfolio } from '@/features/trade/hooks/usePhoenixTicketPortfolio';
import { useTradeActionRecovery } from '@/features/trade/hooks/useTradeActionRecovery';
import { parseDecimal } from '@/integrations/perps/phoenix/phoenixOrderValidation';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

/**
 * The account behind the order ticket: what it holds, where, and which of the ticket's forms that calls
 * for.
 *
 * Split out of the ticket so the component is left rendering, and so the funding rules below live
 * together with the reasons for them rather than scattered through a form.
 */
export function usePhoenixTicketAccount(input: {
  readonly apiOrigin: string;
  readonly rpcUrl: string;
}) {
  const session = useTradingSession();
  const owner = session.mainWalletAddress;
  const recovery = useTradeActionRecovery({
    owner,
    provider: 'phoenix',
    rpcUrl: input.rpcUrl,
    signer: session.signer,
  });
  const walletBalances = useWalletBalances({
    mainAddress: owner,
    tradingAddress: null,
    signer: session.signer,
    watchMainWallet: true,
  });
  const portfolioState = usePhoenixTicketPortfolio({
    account: owner,
    apiOrigin: input.apiOrigin,
    enabled: session.status === 'ready',
  });
  const portfolio = portfolioState.portfolio;

  const wallet = walletBalances.balances?.mainWallet;
  const availableBaseUnits = portfolio === null || wallet == null || wallet.ownerAddress !== owner
    ? null
    : wallet.usdcBaseUnits + parseDecimal(portfolio.availableToIsolate, 6);

  return {
    availableBaseUnits,
    cannotFund: availableBaseUnits === 0n,
    portfolio,
    portfolioState,
    recovery,
    session,
    settled: portfolio !== null,
    walletSolLamports: wallet != null && wallet.ownerAddress === owner ? wallet.solLamports : null,
  };
}
