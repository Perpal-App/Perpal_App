import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { ACTION_CARD_INNER_RADIUS } from '@/components/ui/ActionCard';
import { colors } from '@/theme/tokens';

/**
 * A field on the ticket: the swap card's flat raised grey with the inner 24 squircle, no rim and no
 * gradient, so the ticket and the swap read as one family of forms.
 */
export function TicketPanel({
  children,
  style,
}: {
  readonly children: ReactNode;
  readonly style?: StyleProp<ViewStyle>;
}) {
  return <View style={[styles.panel, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  panel: {
    overflow: 'hidden',
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
});
