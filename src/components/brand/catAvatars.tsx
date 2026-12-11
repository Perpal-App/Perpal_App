import { Image } from 'expo-image';
import type { ComponentType } from 'react';

/**
 * Perpal's cat avatars: the mascot's head in different shapes, colours, and expressions, each on
 * its own background with an accent shape, drawn to fill a circle (assets/mascot/avatars).
 * Each file clips itself to a disc, so a caller only sizes and positions it.
 *
 * The order is part of the address mapping below, so reordering this list reassigns every wallet's
 * face. Append; do not rearrange.
 */
const SOURCES = [
  require('../../../assets/mascot/avatars/perpal-cat-avatar-classic.svg') as number,
  require('../../../assets/mascot/avatars/perpal-cat-avatar-sweet.svg') as number,
  require('../../../assets/mascot/avatars/perpal-cat-avatar-wink.svg') as number,
  require('../../../assets/mascot/avatars/perpal-cat-avatar-cheeky.svg') as number,
  require('../../../assets/mascot/avatars/perpal-cat-avatar-silly.svg') as number,
  require('../../../assets/mascot/avatars/perpal-cat-avatar-sleepy.svg') as number,
  require('../../../assets/mascot/avatars/perpal-cat-avatar-wow.svg') as number,
  require('../../../assets/mascot/avatars/perpal-cat-avatar-focused.svg') as number,
  require('../../../assets/mascot/avatars/perpal-cat-avatar-joyful.svg') as number,
] as const;

export type AvatarProps = {
  readonly size: number;
};

function avatarFor(source: number): ComponentType<AvatarProps> {
  return function CatAvatar({ size }: AvatarProps) {
    return (
      <Image
        accessible={false}
        contentFit="contain"
        source={source}
        style={{ width: size, height: size }}
      />
    );
  };
}

export const AVATARS = SOURCES.map(avatarFor) as unknown as readonly [
  ComponentType<AvatarProps>,
  ...ComponentType<AvatarProps>[],
];

/**
 * FNV-1a, 32-bit. Wallet addresses share long runs of the same base58 alphabet and differ in a few
 * positions, so the hash mixes after every byte rather than summing characters.
 */
function hash(value: string): number {
  let result = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    result ^= value.charCodeAt(index);
    // `imul` because the FNV prime overflows 32 bits.
    result = Math.imul(result, 0x01000193);
  }
  return result >>> 0;
}

/**
 * The avatar belonging to an address. Derived rather than stored, so a wallet keeps the same face
 * on every device with nothing to persist. A portrait, not a fingerprint: nine faces cannot
 * identify a wallet. Before the address resolves, the first avatar stands in.
 */
export function avatarForAddress(address: string | null): ComponentType<AvatarProps> {
  if (address === null || address.length === 0) return AVATARS[0];
  return AVATARS[hash(address) % AVATARS.length] ?? AVATARS[0];
}
