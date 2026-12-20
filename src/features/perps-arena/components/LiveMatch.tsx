import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { HomeScreenHeader } from '@/features/home/public';
import {
  INITIAL_SETUP, openingPhase, paperPnl, ROUND_SECONDS, sameOrder, type Move, type PaperOrder,
} from '@/integrations/perps-arena/game';
import { arenaPot, type ArenaSeat } from '@/integrations/perps-arena/protocol';
import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { LineIcon } from '@/assets/svg/line/LineIcon';
import { RollingText } from '@/components/motion/RollingText';
import { dp, textCap } from '@/theme/density';
import { layout, light, radii, spacing, typography } from '@/theme/tokens';

const POT_ICON = dp(24);
const CLOCK_ICON = dp(14);

import type { ArenaAction } from '../hooks/useArenaLobby';
import { useRoundTime } from '../hooks/useRoundTime';
import { projectedTime, roundClock, type ClockSample } from '../roundClock';
import { arenaFaces } from './ArenaArt';
import { ArenaTicket, MaxTerms, maxOrder, OrderEditor, type Editor } from './ArenaTicket';
import { MarkChart } from './MarkChart';
import { MatchResult } from './MatchResult';
import { OpeningPicker } from './OpeningPicker';
import { PnlRow } from './PnlRow';

export type MatchProps = {
  /** The main wallet's address, for your face on the result's stage. */
  address: string | null;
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
  const faces = useMemo(() => arenaFaces(props.address), [props.address]);
  const { startsAt, prices, result, side, sequence, pending, ticks } = game;
  const [confirm, setConfirm] = useState(false);
  const [maxing, setMaxing] = useState(false);
  const [editor, setEditor] = useState<{ key: number; field: Editor; visible: boolean } | null>(null);
  const order = game.setup?.order ?? INITIAL_SETUP.order;
  const tick = ticks?.at(-1) ?? prices.length - 1;
  const { now, opensAt } = useRoundTime(props.sample, props.now, startsAt, result?.until);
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
  const openEditor = useCallback((field: Editor) => setEditor(prev => ({ field, visible: true, key: (prev?.key ?? 0) + 1 })), []);
  const save = (next: PaperOrder) => {
    close();
    if (canEdit && game.setup && openingPhase(startsAt, timeAtTap()) === 'setup' && !sameOrder(order, next)) {
      onAction({ action: 'setup', id, revision: game.setup.revision, order: next });
    }
  };
  // Go max opens only while the setup does; the dialog states the exact terms and the liquidation distance.
  const setupOpen = phase === 'setup' && !!game.setup;
  const top = maxOrder(game.equity);
  const askMax = useCallback(() => setMaxing(true), []);

  return (
    <>
      <AppScreen contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}>
        <HomeScreenHeader title="Perps Arena" fallback="/home" />
        {result ? <MatchResult {...props} now={now} /> : (
          <>
            <View style={styles.panel}>
              {/* The pot on the left, the round clock on its key on the right; one line, its height held. */}
              <View style={styles.row}>
                <View style={styles.pot}>
                  <Icon3D grounded name="coinPair" size={POT_ICON} />
                  <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.potText}>{pot}</Text>
                </View>
                <View accessibilityLabel={clock} accessible style={styles.clock}>
                  <LineIcon color={light.filterKey.violet.ink} name="timer" size={CLOCK_ICON} />
                  <RollingText anchor="right" style={styles.clockText} text={clock} />
                </View>
              </View>
              <MarkChart game={game} countdown={setup} opensAt={opensAt} started={!preparing}
                live={!offline && !behind} pnl={paperPnl(game.equity)} waiting={waiting}>
                {picking ? (
                  <OpeningPicker game={game} order={order} seconds={setup} submitting={props.submitting}
                    offline={offline} ready={canPick} onPick={pick} />
                ) : null}
              </MarkChart>
              <PnlRow faces={faces} game={game} />
            </View>
            {/* Mounted in every phase (locked while it cannot be used), so nothing below the chart jumps. */}
            <ArenaTicket
              game={game} order={order} preparing={preparing} canEdit={canEdit}
              submitting={props.submitting} onEdit={openEditor} onMax={setupOpen ? askMax : undefined}
            />
            <ChunkyButton releaseOnUI label="Forfeit" variant="red" size="compact"
              interactionLocked={!canForfeit} onPress={() => setConfirm(true)} />
          </>
        )}
      </AppScreen>
      {editor && !result && (
        <OrderEditor key={editor.key} field={editor.field} visible={editor.visible && !side && !pending}
          equity={game.equity} order={order} clock={clock} countdown={phase !== 'setup'}
          onClose={close} onSave={save} />
      )}
      <ConfirmDialog
        actions="row" visible={maxing && setupOpen && !result} title="Go max?"
        confirmLabel="Go max" cancelLabel="Keep setup" confirmDisabled={!canEdit}
        onCancel={() => setMaxing(false)}
        onConfirm={() => { setMaxing(false); save(top); }}
      >
        <MaxTerms order={top} />
      </ConfirmDialog>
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
  panel: { borderRadius: radii.panel, borderCurve: 'continuous', backgroundColor: light.sheet, padding: spacing.md, gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: dp(32) },
  pot: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexShrink: 1, minWidth: 0 },
  potText: { ...typography.statLabel, flexShrink: 1, color: light.textSecondary },
  // The clock on the violet key (ink 6.4:1 on its fill), its figure rolling so seconds never jitter.
  clock: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, flexShrink: 0, paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs, borderRadius: radii.pill, backgroundColor: light.filterKey.violet.fill,
  },
  clockText: { ...typography.chipLabel, color: light.filterKey.violet.ink, fontVariant: ['tabular-nums'] },
});
