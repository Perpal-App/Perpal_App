import { useRouter } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import {
  PositionCard,
  positionKey,
  useLivePositions,
  usePhoenixPositionClose,
} from '@/features/trade/public';
import type { PhoenixPosition } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { spacing } from '@/theme/tokens';

/**
 * The portfolio's open positions, valued at live prices and closable where they stand.
 *
 * One full-width card per position, stacked, so every open trade is in view without a sideways swipe.
 * Named by the segment above it, so it carries no heading of its own.
 *
 * The price feed is subscribed here rather than by the screen, so a tick redraws only these cards and not
 * the whole portfolio around them. `useLivePositions` holds it, with the leverage each position runs at,
 * and lets it go while the cards are out of sight.
 */
export function OpenPositions({
  apiOrigin,
  assetOrigin,
  enabled,
  legacy = false,
  onClosed,
  positions,
  wsOrigin,
}: {
  readonly apiOrigin: string;
  readonly assetOrigin: string;
  /** Whether the cards are on screen, which is what holds the price feed. */
  readonly enabled: boolean;
  readonly legacy?: boolean;
  /** After a close attempt ends, so the screen's own account read catches up. */
  readonly onClosed: () => void;
  readonly positions: readonly PhoenixPosition[];
  readonly wsOrigin: string;
}) {
  const router = useRouter();
  const live = useLivePositions({ apiOrigin, assetOrigin, enabled, positions, wsOrigin });
  const positionClose = usePhoenixPositionClose({ apiOrigin, assetOrigin, legacy, onSettled: onClosed });

  if (positions.length === 0) return null;

  return (
    <View style={styles.list}>
      {positions.map((position) => {
        const facts = live(position);
        const frozen = positionClose.frozen(position);
        return (
          <View key={positionKey(position)}>
            <PositionCard
              {...(frozen?.facts ?? facts)}
              closeDisabled={positionClose.closing !== null}
              editableProtection={!legacy}
              closing={frozen !== null}
              onClose={() => positionClose.close(position, facts)}
              // Only here: the market screen's own cards already sit on a market.
              {...(legacy ? {} : { onOpen: () => router.push({
                pathname: '/market/[venueRef]',
                params: { venueRef: position.symbol },
              }) })}
              position={frozen?.position ?? position}
            />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
});
