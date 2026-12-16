import { useFocusEffect } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';

import { Icon3D, type Icon3DName } from '@/assets/svg/icons3d/Icon3D';
import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ActionCard } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { FitText } from '@/components/ui/FitText';
import { HomeScreenHeader } from '@/features/home/public';
import { showAppToast } from '@/storage/appToast';
import { privateIdentifier } from '@/storage/privateIdentifier';
import { textCap } from '@/theme/density';
import { colors, dp, interfaceType, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

import { LiveMatch } from '../components/LiveMatch';
import { MatchPicker } from '../components/MatchPicker';
import { Reservation } from '../components/Reservation';
import { RoomForm, type RoomTask } from '../components/RoomForm';
import { useArenaLobby, type ArenaAction } from '../hooks/useArenaLobby';

export function PerpsArenaScreen() {
  const session = useTradingSession();
  const scope = useMemo(() => privateIdentifier('perps-arena', session.mainWalletAddress ?? ''), [session.mainWalletAddress]);
  return <Arena key={scope} session={session} />;
}

function Arena({ session }: { session: ReturnType<typeof useTradingSession> }) {
  const gutter = useContentGutter();
  const { lobby, busy, offline, error, notice, refresh, send } = useArenaLobby(session);
  const [task, setTask] = useState<RoomTask | null>(null);
  const [open, setOpen] = useState(false);
  const seat = lobby?.seat;
  const network = !lobby ? null : lobby.network === 'devnet' ? 'Devnet · test funds' : 'Paper match';
  const canEdit = task?.mode === 'counter'
    ? seat?.phase === 'paired' && seat.id === task.id && task.revision === seat.revision
    : !seat;
  const visible = open && canEdit && session.signer !== null && !!lobby;
  // Arena's reasons are toasts, never lines in the lobby, seat, or match. While the room card is open its
  // own line says it beside the field, so no toast doubles it. A reason toasts once: a poll that fails again
  // with the same reason stays quiet, and it may toast again only after it has cleared.
  const toasted = useRef<string | null>(null);
  useEffect(() => {
    if (notice === null) {
      toasted.current = null;
      return;
    }
    if (visible || notice === toasted.current) return;
    toasted.current = notice;
    showAppToast({ outcome: offline ? 'info' : 'error', message: notice });
  }, [notice, offline, visible]);
  const edit = (next: RoomTask) => {
    setTask(next);
    setOpen(true);
  };
  const submit = async (action: ArenaAction) => {
    if (await send(action)) setOpen(false);
  };
  // Searching and an open invite are steps inside Arena, shown full screen: back steps out of them to the
  // lobby (leaving the queue or closing the room, both undone by starting again) rather than out of Arena.
  // A matched pair and a live round keep the usual back.
  const stepId = seat?.phase === 'searching' || seat?.phase === 'inviting' ? seat.id : null;
  const leaveStep = useRef<() => void>(() => undefined);
  leaveStep.current = () => {
    if (stepId !== null && !busy) void send({ action: 'leave', id: stepId });
  };
  const stepOut = useMemo(() => stepId === null ? undefined : () => leaveStep.current(), [stepId]);
  useFocusEffect(useCallback(() => {
    if (stepOut === undefined) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      stepOut();
      return true;
    });
    return () => subscription.remove();
  }, [stepOut]));

  return (
    <>
      <AppScreen contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}>
        <HomeScreenHeader title="Perps Arena" fallback="/home" onBack={stepOut} />
        {/* The rules lead the lobby only; a seat's card is the whole screen and names its own funds. */}
        {!seat ? <MatchRules network={network} /> : seat.phase === 'game' && network !== null ? (
          <Text style={styles.network}>{network}</Text>
        ) : null}
        {session.signer === null ? (
          <View style={styles.session}>
            <Text accessibilityLiveRegion="polite" style={styles.sessionText}>
              {session.status === 'restoring' ? 'Restoring your session…'
                : session.status === 'waiting-for-wallet' ? 'Waiting for your wallet. Check wallet access in Profile.'
                  : 'Couldn’t restore your Arena session.'}
            </Text>
            {session.status === 'error' && <ChunkyButton label="Try again" onPress={session.retryRestore} />}
          </View>
        ) : seat?.phase === 'game' && lobby ? (
          <LiveMatch
            key={seat.id}
            seat={seat}
            now={lobby.now}
            busy={busy}
            offline={offline}
            onAction={(action) => void send(action)}
          />
        ) : seat && seat.phase !== 'game' ? (
          <Reservation
            address={session.mainWalletAddress}
            network={network ?? ''}
            now={lobby.now}
            busy={busy || offline}
            key={seat.id}
            seat={seat}
            onAction={(action) => void send(action)}
            onCounter={(paired) => edit({
              mode: 'counter', id: paired.id, stake: paired.stake, revision: paired.revision,
            })}
          />
        ) : (
          <MatchPicker
            busy={busy || (!lobby && !offline)}
            offline={offline}
            waiting={lobby?.waiting ?? null}
            onQueue={(stakes) => void send({ action: 'queue', stakes })}
            onRetry={() => void refresh()}
            onRoom={(mode) => edit({ mode })}
          />
        )}
      </AppScreen>
      <ActionCard
        accessibilityLabel={task?.mode === 'join' ? 'Join room' : task?.mode === 'counter' ? 'Change stake' : 'Create room'}
        onClose={() => setOpen(false)}
        visible={visible}
      >
        {task && (
          <RoomForm
            key={task.mode === 'counter' ? task.id + task.revision : task.mode}
            task={task}
            busy={busy}
            error={error}
            onSubmit={(action) => void submit(action)}
          />
        )}
      </ActionCard>
    </>
  );
}

const FACTS = [
  { icon: 'stopwatch', value: '30 s', label: 'Round' },
  { icon: 'leverage', value: '50×', label: 'Leverage' },
  { icon: 'activity', value: '3', label: 'Entries' },
] as const satisfies readonly { icon: Icon3DName; value: string; label: string }[];

/**
 * The match at a glance: the pastel hero with the market, the rules and the trophy, then one white card of
 * facts (each a 3D mark over its figure and name), with the fill rule and the network under a rule.
 */
const MatchRules = memo(function MatchRules({ network }: { readonly network: string | null }) {
  return (
    <View style={styles.intro}>
      <View style={styles.match}>
        <View style={styles.summary}>
          <View style={styles.tags}>
            <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.tag}>1v1</Text>
            {network === null ? null : (
              <Text maxFontSizeMultiplier={textCap(1.15)} numberOfLines={1} style={styles.tag}>{network}</Text>
            )}
          </View>
          <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.market}>SOL-PERP</FitText>
          <Text numberOfLines={2} style={styles.rules}>$1,000 in paper funds each. Top balance wins.</Text>
        </View>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon3D name="trophy" size={TROPHY} />
        </View>
      </View>
      <View style={styles.facts}>
        {FACTS.map((fact, index) => (
          <View
            accessibilityLabel={`${fact.label}, ${fact.value}`}
            accessible
            key={fact.label}
            style={[styles.fact, index > 0 && styles.factRule]}
          >
            <Icon3D name={fact.icon} size={FACT_ICON} />
            <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.factValue}>{fact.value}</FitText>
            <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.factLabel}>{fact.label}</FitText>
          </View>
        ))}
      </View>
    </View>
  );
});

const TROPHY = dp(64);
const FACT_ICON = dp(28);
const tone = light.banner.blue;
const key = light.marketTile.blue;
const styles = StyleSheet.create({
  content: {
    width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center',
    gap: spacing.xl, paddingTop: spacing.xs, paddingBottom: spacing.xl,
  },
  intro: { gap: spacing.xs },
  // The one tinted container on the screen: the lesson banners' pastel blue, ink 8.8:1, body 5.4:1 on it.
  match: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.xl,
    backgroundColor: tone.face, borderRadius: radii.panel, borderCurve: 'continuous',
  },
  summary: { flex: 1, minWidth: 0, gap: spacing.xs },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xxs },
  // Solid keys in the hero's own hue (the blue tile key), deep blue ink on them 7.2:1 or more.
  tag: {
    ...typography.bannerChip, flexShrink: 0, color: key.ink, backgroundColor: key.key,
    paddingHorizontal: spacing.xs, paddingVertical: dp(2), borderRadius: radii.pill, overflow: 'hidden',
  },
  market: { ...typography.cardHeading, color: tone.ink },
  rules: { ...typography.bannerBody, color: tone.body },
  // White on the page, 32 corners like the hero, three facts abreast divided by hairlines.
  facts: {
    flexDirection: 'row', paddingVertical: spacing.md, backgroundColor: light.sheet,
    borderRadius: radii.panel, borderCurve: 'continuous',
  },
  fact: { flex: 1, minWidth: 0, alignItems: 'center', gap: spacing.xxs, paddingHorizontal: spacing.xs },
  factRule: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: light.separator },
  factValue: { ...interfaceType.figureLead, color: light.text, textAlign: 'center' },
  factLabel: { ...interfaceType.footnote, color: colors.textSecondary, textAlign: 'center' },
  network: { ...interfaceType.caption, color: colors.textSecondary },
  session: { gap: spacing.md, padding: spacing.md },
  sessionText: { ...typography.bodyCompact, textAlign: 'center', color: colors.textSecondary },
});
