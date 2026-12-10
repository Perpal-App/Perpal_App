import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';

import { Icon3D } from '@/assets/svg/icons3d/Icon3D';
import { SocialMark, type SocialNetwork } from '@/assets/svg/SocialMark';
import { CopyKey } from '@/components/ui/CopyKey';
import { FitText } from '@/components/ui/FitText';
import { PressableScale } from '@/components/ui/PressableScale';
import { TokenLogo } from '@/features/portfolio/public';
import type { SwapTokenProfile } from '@/integrations/solana/swapTokenCatalogProtocol';
import { showAppToast } from '@/storage/appToast';
import { colors, layout, light, radii, spacing, typography } from '@/theme/tokens';
import { dp, textCap } from '@/theme/density';

const AVATAR = dp(84);
const RING = dp(4);
/** The avatar sits half over the banner's foot, as a profile photo sits over its cover. */
const OVERLAP = AVATAR / 2;
const SOCIAL_KEY = dp(40);

export type TokenStat = { readonly value: string; readonly label: string };

/**
 * The token's profile under its banner, after a social profile: the logo as the avatar on a page-coloured
 * ring, half over the banner; the ticker in bold with the verified badge and a copy key beside it (the
 * key copies the mint address, which is never printed); the name and categories; its own description;
 * its links; and its key numbers in one line, each a bold figure with a grey word.
 */
export function TokenProfileHeader({ aside, imageUrl, mint, name, profile, stats, symbol }: {
  /** Set at the right of the avatar, just below the banner (the price history's credit). */
  readonly aside?: ReactNode;
  readonly imageUrl: string | null;
  readonly mint: string;
  readonly name: string | null;
  readonly profile: SwapTokenProfile | null;
  readonly stats: readonly TokenStat[];
  readonly symbol: string | null;
}) {
  const subtitle = [name !== null && name !== symbol ? name : null, ...(profile?.categories.slice(0, 2) ?? [])].filter(Boolean).join(' · ');
  // The networks as a row of round keys with their own marks, the way a profile lists them; the website
  // as one line under the bio, as a profile shows its link.
  const socials: { readonly network: SocialNetwork; readonly label: string; readonly url: string }[] = [
    profile?.twitter == null ? null : { network: 'x' as const, label: `@${profile.twitter} on X`, url: `https://x.com/${profile.twitter}` },
    profile?.telegram == null ? null : { network: 'telegram' as const, label: 'Telegram', url: `https://t.me/${profile.telegram}` },
    profile?.discord == null ? null : { network: 'discord' as const, label: 'Discord', url: profile.discord },
    profile?.farcaster == null ? null : { network: 'farcaster' as const, label: 'Farcaster', url: profile.farcaster },
    profile?.reddit == null ? null : { network: 'reddit' as const, label: 'Reddit', url: profile.reddit },
    profile?.zora == null ? null : { network: 'zora' as const, label: 'Zora', url: profile.zora },
  ].filter((link) => link !== null);
  const open = (url: string) => void Linking.openURL(url).catch(() => showAppToast({ outcome: 'error', message: 'Couldn’t open the link.' }));
  return (
    <View style={styles.root}>
      {/* The avatar, and at the right, in the strip below the banner, what credits the banner's chart. */}
      <View style={styles.avatarRow}>
        <View style={styles.avatar}>
          <TokenLogo size={AVATAR} url={imageUrl} />
        </View>
        {aside === undefined ? null : <View style={styles.aside}>{aside}</View>}
      </View>
      <View style={styles.nameLine}>
        <FitText accessibilityRole="header" containerStyle={styles.symbolBox} maxFontSizeMultiplier={textCap(1.15)} minScale={0.75} style={styles.symbol}>
          {symbol ?? 'Token'}
        </FitText>
        {profile?.verified === true ? (
          <View accessibilityLabel="Verified by GeckoTerminal" accessible>
            <Icon3D name="shield" size={dp(22)} />
          </View>
        ) : null}
        <CopyKey hint="Copies the token’s mint address" label="Copy token address" value={mint} />
      </View>
      {subtitle === '' ? null : <Text numberOfLines={1} style={styles.subtitle}>{subtitle}</Text>}
      {profile?.description == null ? null : <Text numberOfLines={4} style={styles.bio}>{profile.description}</Text>}
      {profile?.website == null ? null : (
        <PressableScale
          accessibilityHint="Opens in your browser"
          accessibilityLabel={`Website, ${hostOf(profile.website)}`}
          accessibilityRole="link"
          hitSlop={8}
          onPress={() => open(profile.website ?? '')}
          pressedScale={0.97}
          style={styles.website}
        >
          <Ionicons color={light.link} name="link" size={dp(16)} />
          <Text numberOfLines={1} style={styles.websiteText}>{hostOf(profile.website)}</Text>
        </PressableScale>
      )}
      {stats.length === 0 ? null : (
        <View style={styles.stats}>
          {stats.map((stat) => (
            <FitText
              accessibilityLabel={`${stat.label}, ${stat.value}`}
              containerStyle={styles.statBox}
              key={stat.label}
              maxFontSizeMultiplier={textCap(1.15)}
              minScale={0.8}
              style={styles.statLabel}
            >
              <Text style={styles.statValue}>{stat.value}</Text>
              {` ${stat.label}`}
            </FitText>
          ))}
        </View>
      )}
      {socials.length === 0 ? null : (
        <View style={styles.socials}>
          {socials.map((social) => (
            <PressableScale
              accessibilityHint="Opens in your browser"
              accessibilityLabel={social.label}
              accessibilityRole="link"
              hitSlop={(layout.minTouchTarget - SOCIAL_KEY) / 2}
              key={social.network}
              onPress={() => open(social.url)}
              pressedScale={0.9}
              style={styles.socialKey}
            >
              <SocialMark network={social.network} size={dp(20)} />
            </PressableScale>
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
  avatarRow: { flexDirection: 'row', alignItems: 'stretch', gap: spacing.sm },
  // The space right of the avatar below the banner's foot: the aside centred in it, at the right edge,
  // and allowed to shrink (never under the avatar), so a long credit fits rather than wrapping.
  aside: {
    flex: 1,
    minWidth: 0,
    paddingTop: OVERLAP,
    marginBottom: spacing.xxs,
    alignItems: 'flex-end',
    justifyContent: 'center',
  },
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
  symbolBox: { flexShrink: 1, minWidth: 0, alignSelf: 'center' },
  // The name and categories in the secondary ink, 7.1:1 on the page.
  subtitle: { ...typography.bodyCompact, color: colors.textSecondary },
  // The token's own words, the body face at 15 in the primary ink, 8 under the name block.
  bio: { ...typography.body, marginTop: spacing.xs, color: colors.textPrimary },
  // The website as a profile's link line: the link mark and the host in the link ink (6.0:1 on the page).
  website: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.xxs + dp(2) },
  websiteText: { ...typography.chipLabel, flexShrink: 1, minWidth: 0, color: light.link },
  // Bold figure, grey word, 16 apart, wrapping on a narrow phone.
  stats: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: spacing.xxs },
  statValue: { ...typography.rowFigure, color: colors.textPrimary },
  statLabel: { ...typography.bodyCompact, color: colors.textSecondary },
  // A stat keeps its own width in the wrapping line, shrinking to fit only if alone it is wider than the line.
  statBox: { flexShrink: 1, minWidth: 0, maxWidth: '100%' },
  // The networks as round white keys on the page, 8 apart, each mark in its own colour; 48 to touch.
  socials: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.xxs },
  socialKey: {
    width: SOCIAL_KEY,
    height: SOCIAL_KEY,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: SOCIAL_KEY / 2,
    backgroundColor: light.sheet,
  },
});
