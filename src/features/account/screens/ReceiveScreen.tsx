import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import QRCodeStyled from 'react-native-qrcode-styled';

import { AppScreen } from '@/components/layout/AppScreen';
import { useContentGutter } from '@/components/layout/useContentGutter';
import { Button } from '@/components/ui/Button';
import { PressableScale } from '@/components/ui/PressableScale';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import { showAppToast } from '@/storage/appToast';
import { layout, light, spacing, typography } from '@/theme/tokens';

const QR_MODULE = 5;

export function ReceiveScreen() {
  const router = useRouter();
  const wallet = useWalletProvisioning();
  const address = wallet.embeddedWalletAddress;
  const gutter = useContentGutter();

  const copy = async () => {
    if (address === null) return;
    try {
      await Clipboard.setStringAsync(address);
      showAppToast({ outcome: 'success', message: 'Address copied.' });
    } catch {
      showAppToast({ outcome: 'error', message: 'Could not copy the address.' });
    }
  };

  return (
    <AppScreen contentContainerStyle={[styles.content, { paddingHorizontal: gutter }]}>
      <View style={styles.header}>
        <PressableScale
          accessibilityLabel="Back"
          accessibilityRole="button"
          onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/portfolio')}
          style={styles.back}
        >
          <Ionicons color={light.text} name="chevron-back" size={24} />
        </PressableScale>
        <Text accessibilityRole="header" style={styles.title}>Receive</Text>
      </View>
      {address !== null ? (
        <View style={styles.details}>
          <Text style={styles.note}>Use Solana mainnet to send to this address.</Text>
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={styles.qr}
          >
            <QRCodeStyled
              color={light.text}
              data={address}
              padding={QR_MODULE * 4}
              pieceSize={QR_MODULE}
            />
          </View>
          <Text selectable style={styles.address}>{address}</Text>
          <Button label="Copy address" onPress={() => void copy()} />
        </View>
      ) : (
        <View style={styles.details}>
          {wallet.status === 'error' || wallet.status === 'needs-recovery' ? (
            <>
              <Text style={styles.note}>Your receiving address is unavailable.</Text>
              <Button label="Restore access" onPress={() => void wallet.retry()} />
            </>
          ) : (
            <Text accessibilityLiveRegion="polite" style={styles.note}>
              Preparing your receiving address…
            </Text>
          )}
        </View>
      )}
    </AppScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: layout.maxContentWidth,
    alignSelf: 'center',
    paddingVertical: spacing.lg,
    gap: spacing.lg,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  back: {
    minWidth: layout.minTouchTarget,
    minHeight: layout.minTouchTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { ...typography.title, flexShrink: 1, color: light.text },
  details: { gap: spacing.lg, paddingHorizontal: spacing.sm },
  note: { ...typography.bodyCompact, color: light.textSecondary },
  qr: { alignSelf: 'center', backgroundColor: light.sheet },
  address: { ...typography.bodyCompact, color: light.text, textAlign: 'center' },
});
