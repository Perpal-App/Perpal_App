import { memo, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { ActionCard } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { HomeScreenHeader } from '@/features/home/public';
import { privateIdentifier } from '@/storage/privateIdentifier';
import { colors, dp, layout, light, radii, spacing, typography } from '@/theme/tokens';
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
  const { lobby, busy, offline, error, refresh, send } = useArenaLobby(session);
  const [task, setTask] = useState<RoomTask | null>(null);
  const [open, setOpen] = useState(false);
  const seat = lobby?.seat;
  const canEdit = task?.mode === 'counter'
    ? seat?.phase === 'paired' && seat.id === task.id && task.revision === seat.revision
    : !seat;
  const visible = open && canEdit && session.signer !== null && !!lobby;
  const edit = (next: RoomTask) => {
    setTask(next);
    setOpen(true);
  };
  const submit = async (action: ArenaAction) => {
    if (await send(action)) setOpen(false);
  };

  return (
    <>
      <AppScreen contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}>
        <HomeScreenHeader title="Perps Arena" fallback="/home" />
        {seat?.phase !== 'game' && <MatchRules />}
        {lobby && (
          <Text style={styles.detail}>
            {lobby.network === 'devnet' ? 'Devnet · Test USDC and SOL only' : 'Mainnet · Paper match'}
          </Text>
        )}
        {session.signer === null ? (
          <View style={styles.session}>
            <Text accessibilityLiveRegion="polite" style={styles.detail}>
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
            error={error}
            onAction={(action) => void send(action)}
          />
        ) : seat && seat.phase !== 'game' ? (
          <Reservation
            now={lobby.now}
            busy={busy || offline}
            error={error}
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
            error={error}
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

const MatchRules = memo(function MatchRules() {
  return (
    <View style={styles.intro}>
      <View style={styles.match}>
        <View style={styles.summary}>
          <Text style={styles.format}>1v1 · 30 seconds</Text>
          <Text style={styles.market}>SOL-PERP</Text>
          <Text style={styles.rules}>Start with $1,000 each in paper funds. Highest balance wins.</Text>
        </View>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon3D name="crown" size={dp(72)} />
        </View>
      </View>
      <Text style={styles.detail}>3 entries · 50× paper leverage · Moves fill on the first mark after acceptance</Text>
    </View>
  );
});

const tone = light.banner.blue;
const styles = StyleSheet.create({
  content: {
    width: '100%', maxWidth: layout.maxContentWidth, alignSelf: 'center',
    gap: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.xl,
  },
  intro: { gap: spacing.xs },
  match: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.xl,
    backgroundColor: tone.face, borderRadius: radii.panel, borderCurve: 'continuous',
  },
  summary: { flex: 1, minWidth: 0, gap: spacing.xxs },
  format: { ...typography.bannerChip, color: tone.ink, fontVariant: ['tabular-nums'] },
  market: { ...typography.cardHeading, color: tone.ink },
  rules: { ...typography.bannerBody, color: tone.body },
  detail: { ...typography.bodyCompact, textAlign: 'center', color: colors.textSecondary },
  session: { gap: spacing.md, padding: spacing.md },
});
