import { useCallback, useSyncExternalStore } from 'react';
import { ActionCard } from '@/components/ui/ActionCard';
import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { readAppConfig } from '@/config/appConfig';
import { useWalletBalances } from '@/features/account/hooks/useWalletBalances';
import { requestWalletBalanceRefresh } from '@/features/account/hooks/walletBalanceCache';
import { MarketMoodPanel } from '@/features/home/public';
import { PriceAlertsPanel } from '@/features/price-alerts/public';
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
import type { SwapToken } from '@/integrations/solana/stablecoinSwapTypes';
import { alertAssetKey } from '@/integrations/price-alerts/protocol';

const TITLES: Record<ActionCardKind, string> = {
  receive: 'Receive',
  swap: 'Swap',
  withdraw: 'Send',
  'return-legacy': 'Return previous funds',
  analysis: 'Portfolio analysis',
  'market-mood': 'Fear & Greed',
  'price-alerts': 'Price alerts',
};

/**
 * The one host for quick-action cards, mounted in the tab shell. Opening receive, swap, or send
 * from anywhere shows its details in a floating card over the current screen, with no navigation.
 * The last card's content is kept through the exit so it does not blank while the card leaves.
 */
export function ActionCardHost() {
  const request = useSyncExternalStore(subscribeActionCard, readActionCard, readActionCard);
  const shown = useRetainedValue(request);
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
      accessibilityLabel={shown === null ? '' : TITLES[shown.kind]}
      onClose={closeActionCard}
      visible={request !== null}
    >
      {shown === null ? null : shown.kind === 'market-mood' ? <MarketMoodPanel />
        : shown.kind === 'price-alerts' ? (
          <PriceAlertsPanel
            initialAsset={shown.asset}
            initialMode={shown.mode ?? 'setup'}
            key={shown.asset === undefined ? shown.mode ?? 'setup' : alertAssetKey(shown.asset)}
          />
        )
        : <ActionCardBody
            closing={request === null}
            hideAnalysisBalance={shown.kind === 'analysis' && shown.hideBalance === true}
            kind={shown.kind}
            swapRecovery={swapRecovery}
            token={shown.kind === 'swap' ? shown.token : undefined}
          />}
    </ActionCard>
  );
}

/** Mounted only while a card is shown, so balances load only for an open card. */
function ActionCardBody({ closing, hideAnalysisBalance, kind, swapRecovery, token }: {
  /** The card is on its way out (its content is kept through the exit). */
  readonly closing: boolean;
  readonly hideAnalysisBalance: boolean;
  readonly kind: ActionCardKind;
  readonly swapRecovery: WalletSwapRecovery;
  readonly token: SwapToken | undefined;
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
    mainAddress: kind !== 'receive' ? mainWallet.address : null,
    signer: kind !== 'receive' && ready ? session.signer : null,
  });

  if (kind === 'receive') return <ReceivePanel />;
  if (kind === 'analysis') return <PortfolioAnalysisPanel balances={wallet.balances} closing={closing} hidden={hideAnalysisBalance} />;
  if (kind === 'swap') {
    return <WalletSwapPanel balances={wallet.balances} initialToken={token} key={token?.mint ?? 'swap'} recovery={swapRecovery} />;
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
