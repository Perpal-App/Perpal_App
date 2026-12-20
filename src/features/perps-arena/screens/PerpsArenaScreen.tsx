import { useFocusEffect, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, Text, View } from 'react-native';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ActionCard } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { HomeScreenHeader } from '@/features/home/public';
import { showAppToast } from '@/storage/appToast';
import { privateIdentifier } from '@/storage/privateIdentifier';
import { layout, light, radii, spacing, typography } from '@/theme/tokens';
import { useTradingSession } from '@/wallet/trading/TradingSessionProvider';

import { ArenaBanners } from '../components/ArenaBanners';
import { LiveMatch } from '../components/LiveMatch';
import { MatchPicker } from '../components/MatchPicker';
import { Reservation } from '../components/Reservation';
import { RoomForm, type RoomTask } from '../components/RoomForm';
import { arenaIssueToast } from '@/integrations/perps-arena/client';
import { arenaUnit } from '../arenaUnit';
import { useArenaLobby, type ArenaAction } from '../hooks/useArenaLobby';

export function PerpsArenaScreen() {
  const session = useTradingSession();
  const scope = useMemo(() => privateIdentifier('perps-arena', session.mainWalletAddress ?? ''), [session.mainWalletAddress]);
  return <Arena key={scope} session={session} />;
}

const RESTORE_FIRST_MS = 2_000;
const RESTORE_MAX_MS = 30_000;

/**
 * The Arena session recovers by itself instead of asking for a Try again: a failed restore is retried with
 * bounded exponential backoff and jitter while the screen is in front, and the attempts reset once it is back.
 * A missing wallet is something only the player can fix, so it says so once, in a toast.
 */
function useSessionRecovery(session: ReturnType<typeof useTradingSession>) {
  const focused = useIsFocused();
  const attempts = useRef(0);
  const { retryRestore, status } = session;
  useEffect(() => {
    if (status !== 'error') {
      if (status === 'ready') attempts.current = 0;
      return;
    }
    if (!focused) return;
    const delay = Math.min(RESTORE_MAX_MS, RESTORE_FIRST_MS * 2 ** attempts.current) + Math.random() * 300;
    const timer = setTimeout(() => {
      attempts.current += 1;
      retryRestore();
    }, delay);
    return () => clearTimeout(timer);
  }, [focused, retryRestore, status]);
  useEffect(() => {
    if (focused && status === 'waiting-for-wallet') showAppToast({ outcome: 'info', message: 'Connect a wallet in Profile.' });
  }, [focused, status]);
}

function Arena({ session }: { session: ReturnType<typeof useTradingSession> }) {
  const gutter = useContentGutter();
  const { lobby, busy, offline, notice, send, sample, submitting, returning, viewResult } = useArenaLobby(session);
  useSessionRecovery(session);
  const [task, setTask] = useState<RoomTask | null>(null);
  const [open, setOpen] = useState(false);
  const seat = lobby?.seat;
  const network = !lobby ? null : lobby.network === 'devnet' ? 'Test funds' : 'Paper match';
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
  // The seat's funding issue (a delayed connection, a missed move, an expired quote) is a toast too, once per
  // issue, never a line in the card; the server keeps retrying behind it.
  const issue = seat?.funding?.issue ?? null;
  const toastedIssue = useRef<string | null>(null);
  useEffect(() => {
    if (issue === null) {
      toastedIssue.current = null;
      return;
    }
    if (issue === toastedIssue.current) return;
    toastedIssue.current = issue;
    showAppToast(arenaIssueToast(issue));
  }, [issue]);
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

  if (seat?.phase === 'game' && lobby && !returning) {
    return (
      <LiveMatch
        address={session.mainWalletAddress}
        key={seat.id}
        seat={seat}
        sample={sample}
        submitting={submitting}
        now={lobby.now}
        busy={busy}
        offline={offline}
        onAction={(action) => void send(action)}
      />
    );
  }
  return (
    <>
      <AppScreen contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}>
        <HomeScreenHeader title="Perps Arena" fallback="/home" onBack={stepOut} />
        {returning && (
          <View style={styles.pending}>
            <Text accessibilityLiveRegion="polite" style={styles.status}>
              {offline ? 'Reconnecting to check your last match…' : returning === 'dismiss' ? 'Opening matchmaking…'
                : returning === 'refresh' ? 'Updating your balance…' : 'New matches unlock after settlement.'}
            </Text>
            {(returning !== 'dismiss' || offline) && (
              <ChunkyButton label="View result" onPress={viewResult} size="compact" variant="grey" />
            )}
          </View>
        )}
        {/*
          The banners lead the lobby only; a seat's card is the whole screen and names its own funds. They run to
          the screen's edges and pad themselves onto the gutter, as Home's banners do.
        */}
        {!seat || returning ? (
          <View style={[styles.bleed, { marginHorizontal: -gutter }]}><ArenaBanners gutter={gutter} network={network} /></View>
        ) : null}
        {seat && seat.phase !== 'game' ? (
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
          // While the session restores or the lobby reconnects, the pools stay on screen, locked, with their counts
          // held as placeholders; both recover by themselves.
          <MatchPicker
            busy={busy || !!returning || !lobby || session.signer === null}
            offline={offline}
            waiting={lobby?.waiting ?? null}
            onQueue={(stakes) => void send({ action: 'queue', stakes })}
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
  pending: { padding: spacing.md, gap: spacing.sm, backgroundColor: light.sheet, borderRadius: radii.panel },
  status: { ...typography.bodyCompact, color: light.text, textAlign: 'center' },
});
