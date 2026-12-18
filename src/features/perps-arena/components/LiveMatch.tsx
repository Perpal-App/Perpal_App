import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { HomeScreenHeader } from '@/features/home/public';
import {
  INITIAL_SETUP, openingPhase, ROUND_SECONDS, sameOrder, type Move, type PaperOrder,
} from '@/integrations/perps-arena/game';
import { arenaPot, type ArenaSeat } from '@/integrations/perps-arena/protocol';
import { interfaceType, layout, light, radii, spacing } from '@/theme/tokens';

import type { ArenaAction } from '../hooks/useArenaLobby';
import { useRoundTime } from '../hooks/useRoundTime';
import { projectedTime, roundClock, type ClockSample } from '../roundClock';
import { ArenaTicket, OrderEditor, type Editor } from './ArenaTicket';
import { MarkChart } from './MarkChart';
import { MatchResult } from './MatchResult';
import { OpeningPicker } from './OpeningPicker';
import { PnlRow } from './PnlRow';

export type MatchProps = {
  seat: Extract<ArenaSeat, { phase: 'game' }>;
  now: number;
  busy: boolean;
  offline: boolean;
  onAction: (action: ArenaAction) => void;
};

export function LiveMatch(props: MatchProps & { sample: ClockSample | undefined; submitting: Move | undefined }) {
  const { seat, busy, offline, onAction } = props;
  const { game, funding, stake, id } = seat;
  const gutter = useContentGutter();
  const { startsAt, prices, result, side, sequence, pending, ticks } = game;
  const [confirm, setConfirm] = useState(false);
  const [editor, setEditor] = useState<{ key: number; field: Editor; visible: boolean } | null>(null);
  const order = game.setup?.order ?? INITIAL_SETUP.order;
  const tick = ticks?.at(-1) ?? prices.length - 1;
  const now = useRoundTime(props.sample, props.now, startsAt, result?.until);
  const { elapsed, setup, phase, clock } = roundClock(startsAt, now);
  const picking = phase === 'side' && !!game.setup;
  const preparing = phase !== 'live';
  const timeAtTap = () => props.sample ? Math.max(now, projectedTime(props.sample, performance.now())) : now;
  const behind = elapsed !== null && elapsed - tick > 3;
  const ready = !funding || (funding.phase === 'playing' && !!funding.moveHash);
  const canPick = picking && ready && !busy && !offline && !pending && !sequence && !side && !game.entries;
  const canEdit = phase === 'setup' && !!game.setup && !busy && !offline && !pending && !sequence;
  const pick = (direction: 'long' | 'short') => {
    // This handler can only sign a start order. A release across zero never
    // turns into a market order or changes the terms shown on the picker.
    if (!canPick || !game.setup || openingPhase(startsAt, timeAtTap()) !== 'side') return;
    onAction({ action: 'move', id, move: direction, sequence: 0, tick: 0, timing: 'start', order: game.setup.order });
  };
  const waiting = offline ? 'Reconnecting…' : funding?.phase === 'broadcast' ? 'Confirming both stakes…'
    : funding?.phase === 'delegating' ? 'Opening private round…' : 'Waiting for Phoenix…';
  const canForfeit = ready && !busy && !offline && !result && elapsed !== null && elapsed >= 0 && elapsed < ROUND_SECONDS;
  const pot = arenaPot(stake) + (funding ? ' USDC pot' : ' paper USDC pot');
  const close = useCallback(() => setEditor(current => current && { ...current, visible: false }), []);
  const save = (next: PaperOrder) => {
    close();
    if (canEdit && game.setup && openingPhase(startsAt, timeAtTap()) === 'setup' && !sameOrder(order, next)) {
      onAction({ action: 'setup', id, revision: game.setup.revision, order: next });
    }
  };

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
              <MarkChart game={game} countdown={setup} live={!offline && !behind} waiting={waiting}>
                {picking ? (
                  <OpeningPicker game={game} order={order} seconds={setup} submitting={props.submitting}
                    offline={offline} ready={canPick} onPick={pick} />
                ) : null}
              </MarkChart>
              <PnlRow game={game} />
            </View>
            {!picking && <ArenaTicket
              game={game} order={order} preparing={preparing} canEdit={canEdit}
              submitting={props.submitting}
              onEdit={field => setEditor(prev => ({ field, visible: true, key: (prev?.key ?? 0) + 1 }))}
            />}
            {!preparing && <ChunkyButton releaseOnUI label="Forfeit" variant="grey" size="compact"
              disabled={!canForfeit} onPress={() => setConfirm(true)} />}
          </>
        )}
      </AppScreen>
      {editor && !result && (
        <OrderEditor key={editor.key} field={editor.field} visible={editor.visible && !side && !pending}
          equity={game.equity} order={order} clock={clock} countdown={phase !== 'setup'}
          onClose={close} onSave={save} />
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
