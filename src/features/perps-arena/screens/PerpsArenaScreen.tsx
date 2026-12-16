import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ActionCard } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { HomeScreenHeader } from '@/features/home/public';
import { showAppToast } from '@/storage/appToast';
import { privateIdentifier } from '@/storage/privateIdentifier';
import { colors, interfaceType, layout, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

import { ArenaBanners } from '../components/ArenaBanners';
import { LiveMatch } from '../components/LiveMatch';
import { MatchPicker } from '../components/MatchPicker';
import { Reservation } from '../components/Reservation';
import { RoomForm, type RoomTask } from '../components/RoomForm';
import { arenaUnit } from '../arenaUnit';
import { useArenaLobby, type ArenaAction } from '../hooks/useArenaLobby';

export function PerpsArenaScreen() {
  const session = useTradingSession();
  const scope = useMemo(() => privateIdentifier('perps-arena', session.mainWalletAddress ?? ''), [session.mainWalletAddress]);
  return <Arena key={scope} session={session} />;
}

function Arena({ session }: { session: ReturnType<typeof useTradingSession> }) {
  const gutter = useContentGutter();
  const { lobby, busy, offline, notice, refresh, send } = useArenaLobby(session);
  const [task, setTask] = useState<RoomTask | null>(null);
  const [open, setOpen] = useState(false);
  const seat = lobby?.seat;
  const network = !lobby ? null : lobby.network === 'devnet' ? 'Devnet · test funds' : 'Paper match';
  const unit = arenaUnit(lobby?.network);
  const canEdit = task?.mode === 'counter'
    ? seat?.phase === 'paired' && seat.id === task.id && task.revision === seat.revision
    : !seat;
  const visible = open && canEdit && session.signer !== null && !!lobby;
  // Arena's reasons are toasts, never lines on the screen or in the room card. A reason toasts once: a poll
  // that fails again with the same reason stays quiet, and it may toast again only after it has cleared.
  const toasted = useRef<string | null>(null);
  useEffect(() => {
    if (notice === null) {
      toasted.current = null;
      return;
    }
    if (notice === toasted.current) return;
    toasted.current = notice;
    showAppToast({ outcome: offline ? 'info' : 'error', message: notice });
  }, [notice, offline]);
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
        {/*
          The banners lead the lobby only; a seat's card is the whole screen and names its own funds. They run to
          the screen's edges and pad themselves onto the gutter, as Home's banners do.
        */}
        {!seat ? (
          <View style={[styles.bleed, { marginHorizontal: -gutter }]}><ArenaBanners gutter={gutter} network={network} /></View>
        ) : seat.phase === 'game' && network !== null ? (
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
            unit={unit}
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
            unit={unit}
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
            onSubmit={(action) => void submit(action)}
            unit={unit}
          />
        )}
      </ActionCard>
    </>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center',
    gap: spacing.xl, paddingTop: spacing.xs, paddingBottom: spacing.xl,
  },
  bleed: { alignSelf: 'stretch' },
  network: { ...interfaceType.caption, color: colors.textSecondary },
  session: { gap: spacing.md, padding: spacing.md },
  sessionText: { ...typography.bodyCompact, textAlign: 'center', color: colors.textSecondary },
});
