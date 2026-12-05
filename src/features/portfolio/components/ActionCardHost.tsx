import { useSyncExternalStore } from 'react';
import { ActionCard } from '@/components/ui/ActionCard';
import { useRetainedValue } from '@/components/motion/useRetainedValue';
import { readAppConfig } from '@/config/appConfig';
import { useWalletBalances } from '@/features/account/hooks/useWalletBalances';
import { DirectWithdrawPanel } from '@/features/portfolio/components/DirectWithdrawPanel';
import { ReceivePanel } from '@/features/portfolio/components/ReceivePanel';
import { WalletSwapPanel } from '@/features/portfolio/components/WalletSwapPanel';
import { usePhoenixPortfolio } from '@/features/portfolio/hooks/usePhoenixPortfolio';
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
};

/**
 * The one host for quick-action cards, mounted in the tab shell. Opening receive, swap, or send
 * from anywhere shows its details in a floating card over the current screen, with no navigation.
 * The last card's content is kept through the exit so it does not blank while the card leaves.
 */
export function ActionCardHost() {
  const kind = useSyncExternalStore(subscribeActionCard, readActionCard, readActionCard);
  const shown = useRetainedValue(kind);
  return (
    <ActionCard
      accessibilityLabel={shown === null ? '' : TITLES[shown]}
      onClose={closeActionCard}
      visible={kind !== null}
    >
      {shown === null ? null : <ActionCardBody kind={shown} />}
    </ActionCard>
  );
}

/** Mounted only while a card is shown, so balances load only for an open card. */
function ActionCardBody({ kind }: { readonly kind: ActionCardKind }) {
  const config = readAppConfig();
  const mainWallet = useWalletProvisioning();
  const session = useTradingSession();
  const ready = session.status === 'ready';
  const portfolio = usePhoenixPortfolio(
    config.ok && kind === 'withdraw' ? config.value.perps.phoenixApiOrigin : '',
    ready ? session.address : null,
  );
  const wallet = useWalletBalances({
    tradingAddress: kind !== 'receive' && ready ? session.address : null,
    mainAddress: kind !== 'receive' ? mainWallet.embeddedWalletAddress : null,
    signer: kind !== 'receive' && ready ? session.signer : null,
  });

  if (kind === 'receive') return <ReceivePanel />;
  if (kind === 'swap') {
    return <WalletSwapPanel balances={wallet.balances} onBalancesChanged={wallet.refresh} />;
  }
  return (
    <DirectWithdrawPanel
      balances={wallet.balances}
      onBalancesChanged={wallet.refresh}
      onPhoenixRefresh={portfolio.refresh}
      snapshot={portfolio.snapshot}
    />
  );
}
