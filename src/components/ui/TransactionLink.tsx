import * as Clipboard from 'expo-clipboard';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/ui/PressableScale';
import { transactionUrl, type TransactionNetwork } from '@/integrations/solana/transactionExplorer';
import { showAppToast } from '@/storage/appToast';
import { colors, layout, light, spacing, typography } from '@/theme/tokens';

type Props = {
  readonly network: TransactionNetwork;
  readonly signature: string;
};

async function copyHash(signature: string) {
  try {
    await Clipboard.setStringAsync(signature);
    showAppToast({ outcome: 'success', message: 'Hash copied.' });
  } catch {
    showAppToast({ outcome: 'error', message: 'Couldn’t copy the hash.' });
  }
}

export function TransactionLink({ network, signature }: Props) {
  const url = transactionUrl(signature, network);
  if (!url) return null;
  const short = signature.slice(0, 6) + '…' + signature.slice(-6);
  return (
    <View style={styles.row}>
      <PressableScale
        accessibilityLabel={`View ${network} transaction ${short} on Solscan`}
        accessibilityRole="link"
        onPress={() => void Linking.openURL(url).catch(() => {
          showAppToast({ outcome: 'error', message: 'Couldn’t open Solscan.' });
        })}
        style={styles.link}
      >
        <Text style={styles.label}>View on Solscan</Text>
        <Text style={styles.hash}>{short}</Text>
      </PressableScale>
      <PressableScale
        accessibilityLabel="Copy transaction hash"
        accessibilityRole="button"
        onPress={() => void copyHash(signature)}
        style={styles.copy}
      >
        <Text style={styles.label}>Copy</Text>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.md },
  link: {
    flexGrow: 1, flexShrink: 1, minWidth: layout.minTouchTarget, minHeight: layout.minTouchTarget,
    flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', alignContent: 'center',
    justifyContent: 'space-between', columnGap: spacing.sm,
  },
  copy: { minWidth: layout.minTouchTarget, minHeight: layout.minTouchTarget, alignItems: 'center', justifyContent: 'center' },
  label: { ...typography.label, color: light.link, textDecorationLine: 'underline', flexShrink: 1 },
  hash: { ...typography.bodyCompact, fontVariant: ['tabular-nums'], color: colors.textPrimary, flexShrink: 1 },
});
