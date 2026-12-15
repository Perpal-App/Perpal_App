import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { ARENA_TIERS, type ArenaLobby, type Tier } from '@/integrations/perps-arena/protocol';
import { colors, dp, layout, light, radii, spacing, typography } from '@/theme/tokens';

import { StakeTile } from './StakeTile';

const HEADING_ICON = dp(28);
const ROOM_ICON = dp(40);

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
  const [selected, setSelected] = useState<Tier[]>(['1']);
  const [invalid, setInvalid] = useState(false);
  const toggle = (tier: Tier) => {
    setInvalid(false);
    setSelected((current) => current.includes(tier)
      ? current.filter((item) => item !== tier)
      : [...current, tier]);
  };

  return (
    <>
      <View style={styles.section}>
        <View style={styles.heading}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Icon3D name="bolt" size={HEADING_ICON} />
          </View>
          <Text accessibilityRole="header" style={styles.title}>Quick match</Text>
        </View>
        <Text style={styles.detail}>Choose one or more stakes.</Text>
        <View style={styles.grid}>
          {ARENA_TIERS.map((tier, index) => (
            <StakeTile
              checked={selected.includes(tier)}
              count={waiting?.[tier]}
              disabled={busy}
              index={index}
              key={tier}
              offline={offline}
              onPress={() => toggle(tier)}
              tier={tier}
            />
          ))}
        </View>
        {invalid || error ? (
          <Text accessibilityRole="alert" style={styles.error}>{invalid ? 'Choose a stake to search.' : error}</Text>
        ) : null}
        <ChunkyButton
          label={offline ? 'Try again' : 'Find opponent'}
          loading={busy || (!waiting && !offline)}
          onPress={() => {
            if (offline) onRetry();
            else if (selected.length === 0) setInvalid(true);
            else onQueue(selected);
          }}
          style={styles.action}
        />
      </View>
      <View style={styles.room}>
        <View style={styles.roomHead}>
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Icon3D name="door" size={ROOM_ICON} />
          </View>
          <View style={styles.roomCopy}>
            <Text accessibilityRole="header" style={styles.title}>Private room</Text>
            <Text style={styles.detail}>Invite a friend. Set a stake from 1 USDC.</Text>
          </View>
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
  room: {
    backgroundColor: light.sheet, gap: spacing.md, padding: spacing.md,
    borderRadius: radii.panel, borderCurve: 'continuous',
  },
  roomHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  roomCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  buttons: { flexDirection: 'row', gap: spacing.xs },
  half: { flex: 1, minHeight: layout.minTouchTarget },
  error: { ...typography.bodyCompact, color: colors.negative },
});
