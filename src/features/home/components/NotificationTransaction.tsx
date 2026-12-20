import { useEffect, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Text } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { TransactionLink } from '@/components/ui/TransactionLink';
import { readAppConfig } from '@/config/appConfig';
import { isArenaNotification, matchesArenaReceipt } from '@/features/perps-arena/notifications';
import { fetchArenaPage } from '@/integrations/perps-arena/history';
import { findWalletTransaction, type WalletCursor } from '@/integrations/solana/findWalletTransaction';
import { readNotificationsPanel, subscribeNotificationsPanel } from '@/storage/notificationsPanel';
import { rememberedTransaction } from '@/storage/transactionReferences';
import type { InAppNotification } from '@/storage/inAppNotifications';
import { colors, layout, light, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

type Props = { readonly item: InAppNotification };
type Cursor = string | WalletCursor;
type Result = { hash: string } | { older: Cursor } | 'loading' | 'unavailable' | 'error';

export function NotificationTransaction({ item }: Props) {
  const arena = isArenaNotification(item);
  if (!arena && !item.correlationKeys.some(key => key.startsWith('solana-transaction:'))) return null;
  if (arena && !item.correlationKeys.some(key => key.startsWith('wallet-operation:'))) return null;
  return <TransactionLookup arena={arena} item={item} />;
}

function TransactionLookup({ arena, item }: Props & { arena: boolean }) {
  const session = useTradingSession();
  const panel = useSyncExternalStore(subscribeNotificationsPanel, readNotificationsPanel, readNotificationsPanel);
  if (!panel.open || session.status !== 'ready' || !session.mainWalletAddress) return null;
  const known = arena ? null : rememberedTransaction(item.correlationKeys);
  if (known) return <TransactionLink network="mainnet" signature={known} />;
  return (
    <Lookup
      arena={arena}
      item={item}
      key={`${session.generation}:${item.id}:${item.createdAtMs}`}
      owner={session.mainWalletAddress}
      signer={session.signer}
      trading={session.address}
    />
  );
}

type Session = ReturnType<typeof useTradingSession>;

/** Only an expanded notification reads the chain. Closing it cancels both the RPC and any paging. */
function Lookup({ arena, item, owner, trading, signer }: Props & {
  arena: boolean; owner: string; trading: string | null; signer: Session['signer'];
}) {
  const [request, setRequest] = useState<{ before: Cursor | null }>({ before: null });
  const [result, setResult] = useState<Result>('loading');

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read(): Promise<Result> {
      if (arena) {
        const before = typeof request.before === 'string' ? request.before : null;
        const page = await fetchArenaPage(owner, before, signal, receipt => matchesArenaReceipt(item, receipt));
        const match = page.receipts.find(receipt => matchesArenaReceipt(item, receipt));
        if (match) return { hash: match.signature };
        if (page.incomplete) return 'error';
        return page.before ? { older: page.before } : 'unavailable';
      }
      const config = readAppConfig();
      if (!config.ok || !signer) return 'error';
      const wallets = request.before && typeof request.before !== 'string' ? request.before
        : trading && trading !== owner ? [{ address: owner }, { address: trading }] : [{ address: owner }];
      return findWalletTransaction(item.correlationKeys, wallets, config.value.api.rpcUrl, signer, signal);
    }
    setResult('loading');
    void read().then(value => {
      if (!signal.aborted) setResult(value);
    }).catch(() => {
      if (!signal.aborted) setResult('error');
    });
    return () => controller.abort();
  }, [arena, item, owner, trading, signer, request]);

  if (typeof result === 'object' && 'hash' in result) {
    return <TransactionLink network={arena ? 'devnet' : 'mainnet'} signature={result.hash} />;
  }
  if (result === 'loading' || result === 'unavailable') {
    return (
      <Text accessibilityLiveRegion="polite" style={styles.note}>
        {result === 'loading' ? 'Finding transaction…' : 'Transaction unavailable'}
      </Text>
    );
  }
  return (
    <PressableScale
      accessibilityRole="button"
      onPress={() => setRequest({ before: result === 'error' ? request.before : result.older })}
      style={styles.action}
    >
      <Text style={styles.label}>{result === 'error' ? 'Retry transaction lookup' : 'Search older transactions'}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  note: { ...typography.notificationDetail, color: colors.textSecondary, minHeight: layout.minTouchTarget, textAlignVertical: 'center' },
  action: { minHeight: layout.minTouchTarget, justifyContent: 'center' },
  label: { ...typography.label, color: light.link, textDecorationLine: 'underline' },
});
