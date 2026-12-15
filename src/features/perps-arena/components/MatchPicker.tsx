import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { ARENA_TIERS, type ArenaLobby, type Tier } from '@/integrations/perps-arena/protocol';
import { colors, dp, interfaceType, layout, light, radii, spacing, typography } from '@/theme/tokens';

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
        <Text accessibilityRole="header" style={styles.title}>Quick match</Text>
        <Text style={styles.detail}>Choose one or more stakes in USDC.</Text>
        <View style={styles.grid}>
          {ARENA_TIERS.map((tier) => {
            const checked = selected.includes(tier);
            const count = waiting?.[tier];
            const activity = count === undefined ? (offline ? 'Unavailable' : 'Checking…') : `${count} waiting`;
            return (
              <Pressable
                key={tier}
                accessibilityRole="checkbox"
                accessibilityState={{ checked, disabled: busy }}
                accessibilityLabel={`${tier} USDC, ${activity}`}
                disabled={busy}
                onPress={() => toggle(tier)}
                style={({ pressed }) => [styles.choice, (checked || pressed) && styles.tinted]}
              >
                {({ pressed }) => (
                  <>
                    <View style={styles.figures}>
                      <Text style={[styles.stake, (checked || pressed) && styles.on]}>{tier} USDC</Text>
                      <Text style={styles.count}>{activity}</Text>
                    </View>
                    {checked && (
                      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                        <Icon3D name="bolt" size={dp(24)} />
                      </View>
                    )}
                  </>
                )}
              </Pressable>
            );
          })}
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
        <Text accessibilityRole="header" style={styles.title}>Private room</Text>
        <Text style={styles.detail}>Invite a friend. Set a stake from 1 USDC.</Text>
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
  title: { ...typography.cardTitle, color: light.text },
  detail: { ...typography.bodyCompact, color: colors.textSecondary },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xs },
  choice: {
    flexBasis: '45%', flexGrow: 1, minHeight: layout.minTouchTarget,
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
    borderRadius: radii.lg, borderCurve: 'continuous', backgroundColor: light.sheet,
    padding: spacing.md,
  },
  tinted: { backgroundColor: light.chipPressedFill },
  figures: { flex: 1, minWidth: 0, gap: spacing.xxs },
  stake: { ...interfaceType.figureLead, color: light.text },
  on: { color: light.link },
  count: { ...interfaceType.figureCaption, color: colors.textSecondary },
  action: { marginTop: spacing.xs },
  room: {
    backgroundColor: light.sheet, gap: spacing.xs, padding: spacing.md,
    borderRadius: radii.panel, borderCurve: 'continuous',
  },
  buttons: { flexDirection: 'row', gap: spacing.xs, marginTop: spacing.xs },
  half: { flex: 1, minHeight: layout.minTouchTarget },
  error: { ...typography.bodyCompact, color: colors.negative },
});
