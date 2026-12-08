import * as Clipboard from 'expo-clipboard';
import { useCallback, useState } from 'react';
import { PixelRatio, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Rect } from 'react-native-svg';
import {
  SOLANA_MARK_HEIGHT,
  SOLANA_MARK_WIDTH,
  SolanaMark,
  SolanaMarkPaths,
} from '@/assets/svg/brand/SolanaMark';
import { ACTION_CARD_INNER_RADIUS } from '@/components/ui/ActionCard';
import { ChunkyButton } from '@/components/ui/ChunkyButton';
import { WalletQr } from '@/features/portfolio/components/WalletQr';
import { useWalletProvisioning } from '@/integrations/privy/useWalletProvisioning';
import { showAppToast } from '@/storage/appToast';
import { colors, light, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

/**
 * QR geometry, all on the 8-point grid where it is a spacing value. Modules are rounded and glued so
 * neighbours flow into one soft shape; the three eyes get their own radii, outer and inner, so they
 * stay crisp squircles the scanner can find. The white plate's radius is the outer eye's radius
 * plus the plate's padding, so the plate and the eyes are concentric.
 */
const MODULE = 5;
const PLATE_PADDING = spacing.xs; // 8
const OUTER_EYE_RADIUS = 8;
/** The plate on the panel is concentric with the eyes inside it: 8 + 8 = 16, on the radius scale. */
const PLATE_RADIUS = OUTER_EYE_RADIUS + PLATE_PADDING; // 16
/**
 * The Solana mark in the QR's centre: a white badge 24% of the code's width, with the mark at 64%
 * of the badge. The code is encoded at error correction H (30% recoverable), so covering the
 * centre leaves it fully scannable.
 */
const BADGE_SHARE = 0.24;
const MARK_SHARE = 0.64;
const BADGE_RADIUS = spacing.xs;
const ADDRESS_MARK = dp(20);
/**
 * Fitting the full address on one line. Monospace glyphs advance about 0.6 em, so the largest size
 * that fits is the line's width over 0.6 × the character count, capped at the address style's own
 * size. The result is divided by the system font scale so the line renders at exactly that size:
 * this one value is fitted to its box, and the full address is also spoken and copied.
 */
const MONO_ADVANCE = 0.605;
const ADDRESS_MAX = 16;
const ADDRESS_GAP = spacing.xs;
const ADDRESS_MIN = 9;

function qrCentre(size: number) {
  const badge = size * BADGE_SHARE;
  const markWidth = badge * MARK_SHARE;
  const scale = markWidth / SOLANA_MARK_WIDTH;
  const markHeight = SOLANA_MARK_HEIGHT * scale;
  const x = (size - markWidth) / 2;
  const y = (size - markHeight) / 2;
  return (
    <>
      <Rect
        fill={light.qrPlate}
        height={badge}
        rx={BADGE_RADIUS}
        width={badge}
        x={(size - badge) / 2}
        y={(size - badge) / 2}
      />
      <SolanaMarkPaths gradientId="pc-qr-solana" transform={`translate(${x} ${y}) scale(${scale})`} />
    </>
  );
}

/**
 * The receive card's body: a violet panel with a heading, the main wallet's QR code on a rounded
 * white plate, and a `Scan me` prompt; then the address on one line, cropped in the middle when it
 * does not fit; then the copy action. Screen readers get the full address.
 */
export function ReceivePanel() {
  const wallet = useWalletProvisioning();
  const address = wallet.embeddedWalletAddress;
  const [lineWidth, setLineWidth] = useState(0);
  const measureLine = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    setLineWidth(nativeEvent.layout.width);
  }, []);

  const copy = async () => {
    if (address === null) return;
    try {
      await Clipboard.setStringAsync(address);
      showAppToast({ outcome: 'success', message: 'Address copied.' });
    } catch {
      showAppToast({ outcome: 'error', message: 'Couldn’t copy the address.' });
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
      <View style={styles.panel}>
        <View style={styles.heading}>
          <Text accessibilityRole="header" style={styles.title}>Your wallet address</Text>
          <Text style={styles.subtitle}>Solana Mainnet</Text>
        </View>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.plate}
        >
          <WalletQr
            color={light.qrInk}
            data={address}
            eyeColor={light.qrEye}
            innerEyeRadius={MODULE}
            liquidRadius={MODULE / 3}
            moduleRadius={MODULE / 2}
            moduleSize={MODULE}
            outerEyeRadius={OUTER_EYE_RADIUS}
          >
            {qrCentre}
          </WalletQr>
        </View>
        <Text style={styles.prompt}>Scan me</Text>
      </View>
      {/* The row is measured; the text gets all of it except the mark and an 8-point gap, so the
          mark sits right beside the text and the text is as large as the width allows. */}
      <View accessibilityLabel={`Address ${address}`} accessible onLayout={measureLine} style={styles.addressBox}>
        <SolanaMark width={ADDRESS_MARK} />
        {lineWidth > 0 ? (
          <Text
            numberOfLines={1}
            style={[
              styles.address,
              { fontSize: fitAddress(address, lineWidth - ADDRESS_MARK - ADDRESS_GAP - spacing.md * 2) },
            ]}
          >
            {address}
          </Text>
        ) : null}
      </View>
      <ChunkyButton label="Copy address" onPress={() => void copy()} />
    </View>
  );
}

function fitAddress(address: string, width: number): number {
  const fitted = width / (address.length * MONO_ADVANCE);
  const size = Math.max(ADDRESS_MIN, Math.min(ADDRESS_MAX, Math.floor(fitted * 4) / 4));
  return size / PixelRatio.getFontScale();
}

const styles = StyleSheet.create({
  root: { gap: spacing.md },
  pending: { gap: spacing.md, paddingVertical: spacing.xs },
  note: { ...typography.bodyCompact, color: colors.textSecondary },
  // Concentric with the card: its radius is the card's minus the card's padding.
  panel: {
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: light.qrPanel,
  },
  heading: { alignItems: 'center' },
  title: { ...typography.qrTitle, color: light.qrOnPanel, textAlign: 'center' },
  subtitle: { ...typography.bodyCompact, color: light.qrOnPanelMuted, textAlign: 'center' },
  plate: {
    padding: PLATE_PADDING,
    borderRadius: PLATE_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: light.qrPlate,
  },
  prompt: { ...typography.qrPrompt, color: light.qrOnPanel },
  // The mark and the address on one line, centred together.
  addressBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: ADDRESS_GAP,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: ACTION_CARD_INNER_RADIUS,
    borderCurve: 'continuous',
    backgroundColor: colors.surfaceElevated,
  },
  // Sized to the row's remaining width, so it is never cut or scrolled; no flex, so it hugs the mark.
  address: { ...typography.address, flexShrink: 1, color: colors.textPrimary },
});
