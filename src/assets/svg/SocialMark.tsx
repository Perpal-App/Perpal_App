import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Circle, Path } from 'react-native-svg';

import { light } from '@/theme/tokens';
import { dp } from '@/theme/density';

export type SocialNetwork = 'x' | 'telegram' | 'discord' | 'farcaster' | 'reddit' | 'zora';

/**
 * A social network's mark in its own colour, for a token's links: X, Discord and Reddit from Ionicons'
 * logo set; Telegram, Farcaster and Zora drawn here on the 24 grid as their recognisable shapes (the paper
 * plane on the round, the arch, the orb), flat, one colour each.
 */
export function SocialMark({ network, size = dp(20) }: { readonly network: SocialNetwork; readonly size?: number }) {
  const color = light.social[network];
  if (network === 'x') return <Ionicons color={color} name="logo-x" size={size} />;
  if (network === 'discord') return <Ionicons color={color} name="logo-discord" size={size} />;
  if (network === 'reddit') return <Ionicons color={color} name="logo-reddit" size={size} />;
  return (
    <Svg height={size} viewBox="0 0 24 24" width={size}>
      {network === 'telegram' ? (
        <>
          <Circle cx={12} cy={12} fill={color} r={11} />
          <Path d="M5.6 11.7 16.9 7.3c.5-.2 1 .1.8.9l-1.9 9c-.1.6-.6.8-1.1.5l-3-2.2-1.4 1.4c-.2.2-.4.3-.7.3l.2-3.1 5.6-5.1c.2-.2 0-.4-.4-.2l-6.9 4.3-3-.9c-.6-.2-.6-.6.1-.9Z" fill={light.textOnSolid} />
        </>
      ) : network === 'farcaster' ? (
        <Path d="M5 3h14v18h-3.2v-7.4a3.8 3.8 0 0 0-7.6 0V21H5V3Z" fill={color} />
      ) : (
        <Circle cx={12} cy={12} fill={color} r={10} />
      )}
    </Svg>
  );
}
