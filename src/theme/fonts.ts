import { interfaceType } from './interfaceType';

/**
 * Bundled Poppins faces. Select the exact PostScript name without a fontWeight
 * override. The Expo font plugin registers the matching Android families.
 */
export const fonts = {
  regular: 'Poppins-Regular',
  medium: 'Poppins-Medium',
  semiBold: 'Poppins-SemiBold',
  bold: 'Poppins-Bold',
} as const;

export type FontFace = (typeof fonts)[keyof typeof fonts];

/** Brand display roles and the shared app type scale. See TYPOGRAPHY.md. */
export const typography = {
  wordmark: {
    fontFamily: fonts.bold,
    fontSize: 46,
    lineHeight: 69,
    letterSpacing: -1.2,
  },
  display: {
    fontFamily: fonts.bold,
    fontSize: 36,
    lineHeight: 54,
    letterSpacing: -1,
  },
  title: {
    ...interfaceType.largeTitle,
    fontSize: 26,
    lineHeight: 39,
  },
  heading: {
    ...interfaceType.headline,
    fontSize: 18,
    lineHeight: 27,
    letterSpacing: -0.2,
  },
  body: {
    ...interfaceType.body,
    lineHeight: 23,
  },
  bodyCompact: {
    ...interfaceType.body,
    fontSize: 14,
    lineHeight: 21,
  },
  label: {
    ...interfaceType.controlCompact,
    lineHeight: 21,
  },
  caption: {
    ...interfaceType.overline,
    fontSize: 12,
  },
  rowLabel: {
    ...interfaceType.rowTitle,
    fontSize: 15,
    lineHeight: 23,
  },
  action: {
    ...interfaceType.action,
    fontSize: 16,
    lineHeight: 24,
  },
  keypad: {
    ...interfaceType.keypad,
    fontSize: 24,
    lineHeight: 36,
    fontWeight: '500',
  },
  eyebrow: {
    ...interfaceType.headline,
    fontSize: 11,
    lineHeight: 16,
    letterSpacing: 1,
  },
} as const;
