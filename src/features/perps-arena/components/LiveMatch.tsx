import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { HomeScreenHeader } from '@/features/home/public';
import { moveWindow, ROUND_SECONDS, type Move, type PaperOrder } from '@/integrations/perps-arena/game';
import { arenaPot, type ArenaSeat } from '@/integrations/perps-arena/protocol';
import { interfaceType, layout, light, radii, spacing, typography } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';
import { ArenaTicket, OrderEditor, type Editor } from './ArenaTicket';
import { MarkChart } from './MarkChart';
import { MatchResult } from './MatchResult';

export type MatchProps = {
  seat: Extract<ArenaSeat, { phase: 'game' }>;
  now: number;
  busy: boolean;
  offline: boolean;
  onAction: (action: ArenaAction) => void;
};

export function LiveMatch(props: MatchProps) {
  const { seat, now, busy, offline, onAction } = props;
  const { game, funding, stake, id } = seat;
  const gutter = useContentGutter();
  const { startsAt, prices, result, side, sequence, pending, ticks } = game;
  const [confirm, setConfirm] = useState(false);
  const [editor, setEditor] = useState<{ key: number; field: Editor; visible: boolean } | null>(null);
  const [order, setOrder] = useState<PaperOrder>({ margin: '250000000', leverage: 5 });
  const tick = ticks?.at(-1) ?? prices.length - 1;
  const elapsed = startsAt === null ? null : Math.floor((now - startsAt) / 1_000);
  const clock = elapsed === null ? '30s' : elapsed < 0 ? 'Starts in ' + -elapsed + 's'
    : Math.max(0, ROUND_SECONDS - elapsed) + 's';
  const ended = tick >= ROUND_SECONDS - 1 || (elapsed !== null && elapsed >= ROUND_SECONDS - 1);
  const behind = tick >= 0 && elapsed !== null && elapsed - tick > 3;
  const ready = !funding || (funding.phase === 'playing' && !!funding.moveHash);
  const target = funding ? moveWindow(startsAt, tick + 1, now) : tick;
  const locked = busy || offline || behind || !ready || tick < 0 || ended || !!pending ||
    game.equity === '0' || startsAt === null || target === null ||
    (!funding && now >= startsAt + (tick + 1) * 1_000);
  const move = (direction: Move) => {
    if (locked || target === null) return;
    const opening = direction === 'long' || direction === 'short';
    onAction({ action: 'move', move: direction, id, sequence, tick: target, ...(opening ? { order } : {}) });
  };
  const waiting = offline ? 'Reconnecting…' : funding?.phase === 'broadcast' ? 'Confirming both stakes…'
    : funding?.phase === 'delegating' ? 'Opening private round…' : 'Waiting for Phoenix…';
  const canForfeit = ready && !busy && !offline && !result && (elapsed === null || elapsed < ROUND_SECONDS);
  const pot = arenaPot(stake) + ' USDC pot · ' + (funding ? 'Devnet' : 'Paper');
  const close = () => setEditor(current => current && { ...current, visible: false });

  return (
    <>
      <AppScreen contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}>
        <HomeScreenHeader title="Perps Arena" fallback="/home" />
        {result ? <MatchResult {...props} pot={pot} /> : (
          <>
            <View style={styles.panel}>
              <View style={styles.row}>
                <Text style={styles.title}>SOL-PERP</Text>
                <Text style={styles.timer}>{clock}</Text>
              </View>
              <View style={styles.row}>
                <Text style={styles.note}>{offline ? 'Offline' : behind ? 'Feed delayed' : 'Phoenix'}</Text>
                <Text style={styles.note}>{pot}</Text>
              </View>
              <MarkChart prices={prices} ticks={ticks} ranges={game.ranges} live={!offline && !behind} waiting={waiting} />
            </View>
            <ArenaTicket
              game={game} order={order} locked={locked} ended={ended}
              onEdit={field => setEditor(prev => ({ field, visible: true, key: (prev?.key ?? 0) + 1 }))}
              onMove={move}
            />
            <ChunkyButton label="Forfeit" variant="grey" size="compact"
              disabled={!canForfeit} onPress={() => setConfirm(true)} />
          </>
        )}
      </AppScreen>
      {editor && !result && (
        <OrderEditor key={editor.key} field={editor.field} visible={editor.visible && !side && !ended && !pending}
          game={game} order={order} clock={clock} onClose={close}
          onSave={next => { setOrder(next); close(); }} />
      )}
      <ConfirmDialog
        visible={confirm && !result} title="Forfeit match?" tone="negative"
        message="Your opponent wins the pot. Leaving this screen alone keeps your position open."
        confirmLabel="Forfeit" cancelLabel="Keep playing" confirmDisabled={!canForfeit}
        onCancel={() => setConfirm(false)}
        onConfirm={() => { setConfirm(false); if (canForfeit) onAction({ action: 'forfeit', id }); }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center',
    gap: spacing.sm, paddingTop: spacing.xs, paddingBottom: spacing.xl,
  },
  panel: { borderRadius: radii.panel, backgroundColor: light.sheet, padding: spacing.md, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.xs },
  title: { ...typography.cardHeading, color: light.text },
  timer: { ...interfaceType.figureLead, color: light.link },
  note: { ...interfaceType.figureFootnote, color: light.textSecondary },
});
