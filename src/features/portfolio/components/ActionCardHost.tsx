import { useCallback, useSyncExternalStore } from 'react';
import { ActionCard } from '@/components/ui/ActionCard';
import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { readAppConfig } from '@/config/appConfig';
import { useWalletBalances } from '@/features/account/hooks/useWalletBalances';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { MarketMoodPanel } from '@/features/home/public';
import { DirectWithdrawPanel } from '@/features/portfolio/components/DirectWithdrawPanel';
import { PortfolioAnalysisPanel } from '@/features/portfolio/components/PortfolioAnalysisPanel';
import { ReceivePanel } from '@/features/portfolio/components/ReceivePanel';
import { WalletSwapPanel } from '@/features/portfolio/components/WalletSwapPanel';
import { usePhoenixPortfolio } from '@/features/portfolio/hooks/usePhoenixPortfolio';
import { useWalletSwapRecovery, type WalletSwapRecovery } from '@/features/portfolio/hooks/useWalletSwapRecovery';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import {
  closeActionCard,
  readActionCard,
  subscribeActionCard,
  type ActionCardKind,
} from '@/storage/actionCard';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

const TITLES: Record<ActionCardKind, string> = {
  receive: 'Receive',
  swap: 'Swap',
  withdraw: 'Send',
  'return-legacy': 'Return previous funds',
  analysis: 'Portfolio analysis',
  'market-mood': 'Fear & Greed',
};

/**
 * The one host for quick-action cards, mounted in the tab shell. Opening receive, swap, or send
 * from anywhere shows its details in a floating card over the current screen, with no navigation.
 * The last card's content is kept through the exit so it does not blank while the card leaves.
 */
export function ActionCardHost() {
  const kind = useSyncExternalStore(subscribeActionCard, readActionCard, readActionCard);
  const shown = useRetainedValue(kind);
  const config = readAppConfig();
  const { address, mainWalletAddress, signer } = useTradingSession();
  const rpcUrl = config.ok ? config.value.api.rpcUrl : null;
  const legacyOwner = address === mainWalletAddress ? null : address;
  const refreshMain = useCallback(() => {
    if (mainWalletAddress !== null) requestWalletBalanceRefresh(mainWalletAddress);
  }, [mainWalletAddress]);
  const refreshLegacy = useCallback(() => {
    if (legacyOwner !== null) requestWalletBalanceRefresh(legacyOwner);
  }, [legacyOwner]);
  // Keep watching a submitted swap while the card is closed.
  const swapRecovery = useWalletSwapRecovery({ onBalancesChanged: refreshMain, owner: mainWalletAddress, rpcUrl, signer });
  useWalletSwapRecovery({ onBalancesChanged: refreshLegacy, owner: legacyOwner, rpcUrl, signer });

  return (
    <ActionCard
      accessibilityLabel={shown === null ? '' : TITLES[shown]}
      onClose={closeActionCard}
      visible={kind !== null}
    >
      {shown === null ? null : shown === 'market-mood' ? <MarketMoodPanel />
        : <ActionCardBody closing={kind === null} kind={shown} swapRecovery={swapRecovery} />}
    </ActionCard>
  );
}

/** Mounted only while a card is shown, so balances load only for an open card. */
function ActionCardBody({ closing, kind, swapRecovery }: {
  /** The card is on its way out (its content is kept through the exit). */
  readonly closing: boolean;
  readonly kind: ActionCardKind;
  readonly swapRecovery: WalletSwapRecovery;
}) {
  const config = readAppConfig();
  const mainWallet = useWalletProvisioning();
  const session = useTradingSession();
  const ready = session.status === 'ready';
  const portfolio = usePhoenixPortfolio(
    config.ok && kind !== 'receive' && kind !== 'swap' ? config.value.perps.phoenixApiOrigin : '',
    ready ? session.address : null,
  );
  const wallet = useWalletBalances({
    tradingAddress: kind !== 'receive' && ready ? session.address : null,
    mainAddress: kind !== 'receive' ? mainWallet.embeddedWalletAddress : null,
    signer: kind !== 'receive' && ready ? session.signer : null,
  });

  if (kind === 'receive') return <ReceivePanel />;
  if (kind === 'analysis') return <PortfolioAnalysisPanel balances={wallet.balances} closing={closing} />;
  if (kind === 'swap') {
    return <WalletSwapPanel balances={wallet.balances} recovery={swapRecovery} />;
  }
  return (
    <DirectWithdrawPanel
      key={kind}
      balances={wallet.balances}
      initialTrading={kind === 'return-legacy'}
      onBalancesChanged={wallet.refresh}
      onPhoenixRefresh={portfolio.refresh}
      snapshot={portfolio.snapshot}
    />
  );
}
