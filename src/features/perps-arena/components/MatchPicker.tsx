import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { ARENA_TIERS, type ArenaLobby, type Tier } from '@/integrations/perps-arena/protocol';
import { colors, dp, layout, light, radii, spacing, typography } from '@/theme/tokens';

import { RoomArt } from './ArenaArt';
import { StakeCard } from './StakeCard';

const HEADING_ICON = dp(28);

type Props = {
  waiting: ArenaLobby['waiting'] | null;
  busy: boolean;
  offline: boolean;
  error: string | null;
  onRetry: () => void;
  onQueue: (stakes: Tier[]) => void;
  onRoom: (mode: 'create' | 'join') => void;
};

export function MatchPicker({ waiting, busy, error, offline, onQueue, onRetry, onRoom }: Props) {
  // The pool whose button was pressed, so only that card shows progress while the queue request runs.
  const [pressed, setPressed] = useState<Tier | null>(null);
  const locked = busy || offline || !waiting;

  return (
    <>
      <View style={styles.section}>
        <View style={styles.heading}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Icon3D name="bolt" size={HEADING_ICON} />
          </View>
          <Text accessibilityRole="header" style={styles.title}>Quick match</Text>
        </View>
        <View style={styles.grid}>
          {ARENA_TIERS.map((tier, index) => (
            <StakeCard
              count={waiting?.[tier]}
              index={index}
              key={tier}
              loading={busy && pressed === tier}
              locked={locked}
              offline={offline}
              onPlay={() => {
                setPressed(tier);
                onQueue([tier]);
              }}
              tier={tier}
            />
          ))}
        </View>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        {offline ? <ChunkyButton label="Try again" onPress={onRetry} style={styles.action} variant="grey" /> : null}
      </View>
      <View style={styles.room}>
        <View style={styles.roomCover}><RoomArt /></View>
        <View style={styles.roomCopy}>
          <Text accessibilityRole="header" style={styles.title}>Private room</Text>
          <Text numberOfLines={2} style={styles.detail}>Play a friend with a room code.</Text>
        </View>
        <View style={styles.buttons}>
          <ChunkyButton
            accessibilityHint="Set the room stake and get an invite code"
            interactionLocked={busy || !waiting}
            label="Create"
            onPress={() => onRoom('create')}
            size="compact"
            style={styles.half}
            variant="grey"
          />
          <ChunkyButton
            accessibilityHint="Enter a private room code"
            interactionLocked={busy || !waiting}
            label="Join"
            onPress={() => onRoom('join')}
            size="compact"
            style={styles.half}
            variant="grey"
          />
        </View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: spacing.xs },
  heading: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  title: { ...typography.cardTitle, flexShrink: 1, color: light.text },
  detail: { ...typography.bodyCompact, color: colors.textSecondary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xs },
  action: { marginTop: spacing.xs },
  // A white card on the page; its pill buttons are centred on its width, so they take no corner radius.
  // A white card on the page, 32 corners; its cover 8 in takes 24, its text and buttons 16 in.
  room: {
    backgroundColor: light.sheet, gap: spacing.sm, padding: spacing.xs, paddingBottom: spacing.md,
    borderRadius: radii.panel, borderCurve: 'continuous',
  },
  roomCover: { borderRadius: radii.panel - spacing.xs, borderCurve: 'continuous', overflow: 'hidden' },
  roomCopy: { gap: spacing.xxs, paddingHorizontal: spacing.xs },
  buttons: { flexDirection: 'row', gap: spacing.xs, paddingHorizontal: spacing.xs },
  half: { flex: 1, minHeight: layout.minTouchTarget },
  error: { ...typography.bodyCompact, color: colors.negative },
});
