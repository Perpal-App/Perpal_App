import { StyleSheet, Text, View } from 'react-native';

import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { colors, spacing, typography } from '@/theme/tokens';
import type { TradingSessionRecovery } from '@/wallet/trading/TradingSessionProvider';

export function TradingWalletRecoveryDialog({
  error,
  loading,
  onCancel,
  onConfirm,
  recovery,
  visible,
}: {
  readonly error: string | null;
  readonly loading: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly recovery: TradingSessionRecovery | null;
  readonly visible: boolean;
}) {
  if (recovery === null) return null;
  return (
    <ConfirmDialog
      confirmLabel="Verify and recover"
      confirmLoading={loading}
      onCancel={onCancel}
      onConfirm={onConfirm}
      title="Review account recovery"
      visible={visible}
    >
      <View style={styles.content}>
        <Text style={styles.message}>
          Sign a message to verify account ownership and restore your saved access.
        </Text>
        <ReviewRow label="Reason" value={recovery.reason === 'mismatch' ? 'Identity mismatch' : 'Version upgrade'} />
        <ReviewRow label="Recorded" value={shortAddress(recovery.recorded.address)} />
        <ReviewRow label="Proposed" value={shortAddress(recovery.derived.address)} />
        <Text style={styles.notice}>
          A proposed identity is adopted only if the recorded wallet, Pacifica account, and every
          pending operation are confirmed empty. Otherwise the recorded identity is preserved.
        </Text>
        {error === null ? null : <Text style={styles.error}>{error}</Text>}
      </View>
    </ConfirmDialog>
  );
}

function ReviewRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text selectable style={styles.value}>{value}</Text>
    </View>
  );
}

function shortAddress(value: string): string {
  return `${value.slice(0, 6)}…${value.slice(-6)}`;
}
const styles = StyleSheet.create({
  content: { gap: spacing.sm },
  message: { ...typography.bodyCompact, color: colors.textSecondary },
  notice: { ...typography.bodyCompact, color: colors.textMuted },
  error: { ...typography.bodyCompact, color: colors.negative },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  label: { ...typography.bodyCompact, flex: 1, color: colors.textMuted },
  value: { ...typography.label, flexShrink: 1, color: colors.textPrimary, textAlign: 'right' },
});
