import * as Clipboard from 'expo-clipboard';
import { StyleSheet, Text, View } from 'react-native';
import QRCodeStyled from 'react-native-qrcode-styled';
import { ACTION_CARD_INNER_RADIUS } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import { showAppToast } from '@/storage/appToast';
import { colors, light, radii, spacing, typography } from '@/theme/tokens';

/** QR module size; with 33 modules and a 4-module quiet zone the code is 205 points, near 8 × 26. */
const QR_MODULE = 5;

/**
 * The receive card's body: the network, the main wallet's QR code, the address in full, and a copy
 * action. Everything on the 8-point grid, with inner surfaces at the card's concentric radius.
 */
export function ReceivePanel() {
  const wallet = useWalletProvisioning();
  const address = wallet.embeddedWalletAddress;

  const copy = async () => {
    if (address === null) return;
    try {
      await Clipboard.setStringAsync(address);
      showAppToast({ outcome: 'success', message: 'Address copied.' });
    } catch {
      showAppToast({ outcome: 'error', message: 'Could not copy the address.' });
    }
  };

  if (address === null) {
    const failed = wallet.status === 'error' || wallet.status === 'needs-recovery';
    return (
      <View style={styles.pending}>
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {failed ? 'Your receiving address is unavailable.' : 'Preparing your receiving address…'}
        </Text>
        {failed ? <ChunkyButton label="Restore access" onPress={() => void wallet.retry()} /> : null}
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.network}>
        <View style={styles.networkDot} />
        <Text style={styles.networkLabel}>Solana network only</Text>
      </View>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.qr}
      >
        <QRCodeStyled color={colors.textPrimary} data={address} padding={QR_MODULE * 2} pieceSize={QR_MODULE} />
      </View>
      <View accessibilityLabel={`Address ${address}`} accessible style={styles.addressBox}>
        {/* Two balanced lines instead of a full line and a stray tail. */}
        <Text selectable style={styles.address}>{splitAddress(address)}</Text>
      </View>
      <ChunkyButton label="Copy address" onPress={() => void copy()} />
    </View>
  );
}

function splitAddress(address: string): string {
  const half = Math.ceil(address.length / 2);
  return `${address.slice(0, half)}\n${address.slice(half)}`;
}

const styles = StyleSheet.create({
  root: { gap: spacing.md },
  pending: { gap: spacing.md, paddingVertical: spacing.xs },
  note: { ...typography.bodyCompact, color: colors.textSecondary },
  network: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: colors.surfaceElevated,
  },
  networkDot: { width: spacing.xs, height: spacing.xs, borderRadius: spacing.xxs, backgroundColor: light.solid },
  networkLabel: { ...typography.label, color: colors.textSecondary },
  // White under the code so it scans in any theme; concentric with the card.
  qr: {
    alignSelf: 'center',
    padding: spacing.xs,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: '#FFFFFF',
  },
  addressBox: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  address: { ...typography.address, color: colors.textPrimary, textAlign: 'center' },
});
