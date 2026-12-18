import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { HomeScreenHeader } from '@/features/home/public';
import { moveWindow, ROUND_SECONDS, type Move, type PaperOrder } from '@/integrations/perps-arena/game';
import { arenaPot, type ArenaSeat } from '@/integrations/perps-arena/protocol';
import { interfaceType, layout, light, radii, spacing } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';
import { useRoundTime } from '../hooks/useRoundTime';
import { roundClock, type ClockSample } from '../roundClock';
import { ArenaTicket, OrderEditor, type Editor } from './ArenaTicket';
import { MarkChart } from './MarkChart';
import { MatchResult } from './MatchResult';
import { PnlRow } from './PnlRow';

export type MatchProps = {
  seat: Extract<ArenaSeat, { phase: 'game' }>;
  now: number;
  busy: boolean;
  offline: boolean;
  onAction: (action: ArenaAction) => void;
};

export function LiveMatch(props: MatchProps & { sample: ClockSample | undefined }) {
  const { seat, busy, offline, onAction } = props;
  const { game, funding, stake, id } = seat;
  const gutter = useContentGutter();
  const { startsAt, prices, result, side, sequence, pending, ticks } = game;
  const [confirm, setConfirm] = useState(false);
  const [editor, setEditor] = useState<{ key: number; field: Editor; visible: boolean } | null>(null);
  const [order, setOrder] = useState<PaperOrder>({ margin: '250000000', leverage: 5 });
  const tick = ticks?.at(-1) ?? prices.length - 1;
  const now = useRoundTime(props.sample, props.now, startsAt, result?.until);
  const { elapsed, setup, countdown, clock } = roundClock(startsAt, now);
  const ended = tick >= ROUND_SECONDS - 1 || (elapsed !== null && elapsed >= ROUND_SECONDS - 1);
  const behind = elapsed !== null && elapsed - tick > 3;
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
  const canForfeit = ready && !busy && !offline && !result && elapsed !== null && elapsed >= 0 && elapsed < ROUND_SECONDS;
  const pot = arenaPot(stake) + (funding ? ' USDC pot' : ' paper USDC pot');
  const close = () => setEditor(current => current && { ...current, visible: false });

  return (
    <>
      <AppScreen contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}>
        <HomeScreenHeader title="Perps Arena" fallback="/home" />
        {result ? <MatchResult {...props} now={now} pot={pot} /> : (
          <>
            <View style={styles.panel}>
              <View style={styles.row}>
                <Text style={styles.note}>{offline ? 'Offline' : behind ? 'Feed delayed' : pot}</Text>
                <Text style={styles.timer}>{clock}</Text>
              </View>
              <MarkChart game={game} countdown={setup} live={!offline && !behind} waiting={waiting} />
              <PnlRow game={game} />
            </View>
            <ArenaTicket
              game={game} order={order} locked={locked} ended={ended} countdown={countdown}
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
          game={game} order={order} clock={clock} countdown={countdown} onClose={close}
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
  timer: { ...interfaceType.figureLead, color: light.link },
  note: { ...interfaceType.figureFootnote, color: light.textSecondary },
});
