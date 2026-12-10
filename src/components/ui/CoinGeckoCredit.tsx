import { Linking, Pressable, StyleSheet, Text } from 'react-native';
import { FitText } from '@/components/ui/FitText';
import { COINGECKO_ATTRIBUTION_URL } from '@/integrations/market-data/goalHistory';
import { showAppToast } from '@/storage/appToast';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const SOURCES = {
  CoinGecko: COINGECKO_ATTRIBUTION_URL,
  GeckoTerminal: 'https://www.geckoterminal.com/',
};

function openSource(provider: keyof typeof SOURCES) {
  void Linking.openURL(SOURCES[provider]).catch(() => {
    showAppToast({ outcome: 'error', message: `Couldn’t open ${provider}.` });
  });
}

/**
 * The data credit everywhere a section shows CoinGecko's data, as the swap details card sets it:
 * `Powered by` in the secondary ink, then the source's name semibold in its own colour (CoinGecko's parrot
 * green; GeckoTerminal, CoinGecko's on-chain arm, in the primary ink). No underline and no other words.
 * One line on every phone (it shrinks a little rather than wrapping), 48 to touch, opens the source.
 * `align` sets it at a section's foot (`center`), beside a heading (`end`), or on a content edge (`start`).
 */
export function CoinGeckoCredit({ align = 'center', provider = 'CoinGecko' }: {
  readonly align?: 'start' | 'center' | 'end';
  readonly provider?: keyof typeof SOURCES;
}) {
  return (
    <Pressable
      accessibilityHint={`Opens ${provider}`}
      accessibilityLabel={`Powered by ${provider}`}
      accessibilityRole="link"
      onPress={() => openSource(provider)}
      style={[styles.link, ALIGN[align]]}
    >
      <FitText maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.creditText}>
        {'Powered by '}
        <Text style={[styles.creditBrand, provider === 'GeckoTerminal' && styles.terminalBrand]}>{provider}</Text>
      </FitText>
    </Pressable>
  );
}

const ALIGN = {
  start: { alignSelf: 'flex-start' },
  center: { alignSelf: 'center' },
  end: { alignSelf: 'flex-end' },
} as const;

/** The badge's height: a compact pill, made up to 48 to touch by its slop. */
const BADGE_HEIGHT = dp(30);
const BADGE_SLOP = Math.max(0, (layout.minTouchTarget - BADGE_HEIGHT) / 2);

/**
 * The credit as the swap details card sets it, on a white pill: what the data is in the secondary ink
 * (`Price history by`), then `CoinGecko` in its own parrot green, semibold. One line on every phone: it
 * shrinks a little to fit the room it is given (`FitText`), never wraps, and caps its growth with the
 * system text size. Opens CoinGecko.
 */
export function CoinGeckoBadge({ plain = false, prefix }: {
  /** The same words with no pill, centred: for a card's foot, where a white pill would sink into the card. */
  readonly plain?: boolean;
  readonly prefix: string;
}) {
  return (
    <Pressable
      accessibilityHint="Opens CoinGecko"
      accessibilityLabel={`${prefix} CoinGecko`}
      accessibilityRole="link"
      hitSlop={BADGE_SLOP}
      onPress={() => openSource('CoinGecko')}
      style={[styles.badge, plain && styles.plain]}
    >
      <FitText containerStyle={styles.badgeText} maxFontSizeMultiplier={textCap(1.15)} minScale={0.8} style={styles.creditText}>
        {`${prefix} `}
        <Text style={styles.creditBrand}>CoinGecko</Text>
      </FitText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: {
    minHeight: layout.minTouchTarget,
    minWidth: layout.minTouchTarget,
    maxWidth: '100%',
    justifyContent: 'center',
  },
  // GeckoTerminal has no green of its own here: its name semibold in the primary ink (16.9:1).
  terminalBrand: { color: colors.textPrimary },
  // A flat white pill on the grey page, as the banner's 30-day pill is.
  badge: {
    maxWidth: '100%',
    height: BADGE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm,
    borderRadius: radii.pill,
    borderCurve: 'continuous',
    backgroundColor: light.sheet,
  },
  plain: { alignSelf: 'center', backgroundColor: undefined },
  badgeText: { flexShrink: 1, alignSelf: 'center' },
  // The secondary ink on white, 7.9:1; the brand in CoinGecko's parrot green, semibold (the grey words
  // carry the meaning beside it, as on the swap details card).
  creditText: { ...typography.caption, color: colors.textSecondary },
  creditBrand: { fontFamily: typography.buttonCompact.fontFamily, color: light.coingecko.parrot },
});
