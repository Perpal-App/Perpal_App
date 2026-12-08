import Ionicons from '@expo/vector-icons/Ionicons';
import * as Clipboard from 'expo-clipboard';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { LineIcon } from '@/assets/svg/line/LineIcon';
import { PressableScale } from '@/components/ui/PressableScale';
import { TokenLogo } from '@/features/portfolio/public';
import type { SwapTokenProfile } from '@/integrations/solana/swapTokenCatalogProtocol';
import { showAppToast } from '@/storage/appToast';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { dp } from '@/theme/density';

const AVATAR = dp(84);
const RING = dp(4);
/** The avatar sits half over the banner's foot, as a profile photo sits over its cover. */
const OVERLAP = AVATAR / 2;

export type TokenStat = { readonly value: string; readonly label: string };

/**
 * The token's profile under its banner, after a social profile: the logo as the avatar on a page-coloured
 * ring, half over the banner; the ticker in bold with the verified badge and a copy key beside it (the
 * key copies the mint address, which is never printed); the name and categories; its own description;
 * its links; and its key numbers in one line, each a bold figure with a grey word.
 */
export function TokenProfileHeader({ imageUrl, mint, name, profile, stats, symbol }: {
  readonly imageUrl: string | null;
  readonly mint: string;
  readonly name: string | null;
  readonly profile: SwapTokenProfile | null;
  readonly stats: readonly TokenStat[];
  readonly symbol: string | null;
}) {
  const copy = () => {
    void Clipboard.setStringAsync(mint)
      .then(() => showAppToast({ outcome: 'success', message: 'Address copied.' }))
      .catch(() => showAppToast({ outcome: 'error', message: 'Couldn’t copy.' }));
  };
  const subtitle = [name !== null && name !== symbol ? name : null, ...(profile?.categories.slice(0, 2) ?? [])].filter(Boolean).join(' · ');
  const links = [
    profile?.website == null ? null : { key: 'web', icon: 'globe-outline' as const, label: hostOf(profile.website), url: profile.website },
    profile?.twitter == null ? null : { key: 'x', icon: 'logo-x' as const, label: `@${profile.twitter}`, url: `https://x.com/${profile.twitter}` },
    profile?.telegram == null ? null : { key: 'tg', icon: 'paper-plane-outline' as const, label: 'Telegram', url: `https://t.me/${profile.telegram}` },
    profile?.discord == null ? null : { key: 'discord', icon: null, label: 'Discord', url: profile.discord },
    profile?.farcaster == null ? null : { key: 'farcaster', icon: null, label: 'Farcaster', url: profile.farcaster },
    profile?.zora == null ? null : { key: 'zora', icon: null, label: 'Zora', url: profile.zora },
    profile?.reddit == null ? null : { key: 'reddit', icon: null, label: 'Reddit', url: profile.reddit },
  ].filter((link) => link !== null);
  return (
    <View style={styles.root}>
      <View style={styles.avatar}>
        <TokenLogo size={AVATAR} url={imageUrl} />
      </View>
      <View style={styles.nameLine}>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.symbol}>{symbol ?? 'Token'}</Text>
        {profile?.verified === true ? (
          <View accessibilityLabel="Verified by GeckoTerminal" accessible>
            <Icon3D name="shield" size={dp(22)} />
          </View>
        ) : null}
        <PressableScale
          accessibilityHint="Copies the token’s mint address"
          accessibilityLabel="Copy token address"
          accessibilityRole="button"
          hitSlop={10}
          onPress={copy}
          pressedScale={0.88}
          style={styles.copy}
        >
          <LineIcon color={colors.textSecondary} name="copy" size={dp(18)} />
        </PressableScale>
      </View>
      {subtitle === '' ? null : <Text numberOfLines={1} style={styles.subtitle}>{subtitle}</Text>}
      {profile?.description == null ? null : <Text numberOfLines={4} style={styles.bio}>{profile.description}</Text>}
      {links.length === 0 ? null : (
        <View style={styles.links}>
          {links.map((link) => (
            <PressableScale
              accessibilityHint="Opens in your browser"
              accessibilityLabel={link.label}
              accessibilityRole="link"
              key={link.key}
              onPress={() => void Linking.openURL(link.url).catch(() => showAppToast({ outcome: 'error', message: 'Couldn’t open the link.' }))}
              pressedScale={0.95}
              style={styles.link}
            >
              {link.icon === null ? null : <Ionicons color={light.link} name={link.icon} size={dp(14)} />}
              <Text style={styles.linkText}>{link.label}</Text>
            </PressableScale>
          ))}
        </View>
      )}
      {stats.length === 0 ? null : (
        <View style={styles.stats}>
          {stats.map((stat) => (
            <Text accessibilityLabel={`${stat.label}, ${stat.value}`} key={stat.label} style={styles.statLabel}>
              <Text style={styles.statValue}>{stat.value}</Text>
              {` ${stat.label}`}
            </Text>
          ))}
        </View>
      )}
    </View>
  );
}

function hostOf(url: string): string {
  return url.replace(/^https:\/\//u, '').replace(/^www\./u, '').replace(/\/.*$/u, '').slice(0, 28);
}

const styles = StyleSheet.create({
  // Pulled up so the avatar sits half over the banner; the rest of the column runs 16 in.
  root: { marginTop: -OVERLAP, paddingHorizontal: spacing.md, gap: spacing.xs },
  // The logo on a ring in the page colour, so it cuts cleanly into the banner.
  avatar: {
    alignSelf: 'flex-start',
    padding: RING,
    marginBottom: spacing.xxs,
    borderRadius: radii.pill,
    backgroundColor: colors.background,
  },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  // Poppins Bold 24, 16.9:1 on the page.
  symbol: { ...typography.cardHeading, flexShrink: 1, color: colors.textPrimary },
  copy: { width: dp(28), height: dp(28), alignItems: 'center', justifyContent: 'center' },
  // The name and categories in the secondary ink, 7.1:1 on the page.
  subtitle: { ...typography.bodyCompact, marginTop: -spacing.xxs, color: colors.textSecondary },
  // The token's own words, the body face at 15 in the primary ink.
  bio: { ...typography.body, marginTop: spacing.xxs, color: colors.textPrimary },
  links: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xxs },
  // A white pill on the page with the link ink (6.0:1 on white).
  link: {
    maxWidth: '100%',
    minHeight: layout.minTouchTarget,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs + dp(2),
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs + dp(2),
    borderRadius: radii.pill,
    backgroundColor: light.sheet,
  },
  linkText: { ...typography.chipLabel, flexShrink: 1, color: light.link },
  // Bold figure, grey word, 16 apart, wrapping on a narrow phone.
  stats: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: spacing.xxs, marginTop: spacing.xs },
  statValue: { ...typography.rowFigure, color: colors.textPrimary },
  statLabel: { ...typography.bodyCompact, color: colors.textSecondary },
});
