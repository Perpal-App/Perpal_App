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
  /**
   * A welcome, onboarding, or celebration headline, such as `Get Started` or `You’re in`. Poppins
   * Bold, pulled in slightly as display type is. One per screen.
   */
  welcome: {
    fontFamily: fonts.bold,
    fontSize: 28,
    lineHeight: 38,
    letterSpacing: -0.5,
  },
  /** A raised brand button's label: Poppins Bold in sentence case. Weight carries the emphasis. */
  button: {
    fontFamily: fonts.bold,
    fontSize: 16,
    lineHeight: 24,
  },
  /**
   * Text typed into a field on a brand surface, and its placeholder, which inherits the input's
   * face. No line height: Android sizes the caret box from the font's own metrics, and a forced
   * one clips typed text.
   */
  field: {
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  /** A toast's one sentence: Poppins SemiBold, white on the toast's solid outcome colour. */
  toast: {
    fontFamily: fonts.semiBold,
    fontSize: 14,
    lineHeight: 20,
  },
  /** A short separator word between groups of actions, such as `or`. Lowercase, semibold, small. */
  separatorLabel: {
    fontFamily: fonts.semiBold,
    fontSize: 13,
    lineHeight: 20,
  },
  /** The selected tab's name in its chip: Poppins Bold, sentence case. */
  tabLabel: {
    fontFamily: fonts.bold,
    fontSize: 14,
    lineHeight: 20,
  },
  /** A quick action's name in the tab bar's menu: large and bold, one or two words. */
  menuAction: {
    fontFamily: fonts.bold,
    fontSize: 20,
    lineHeight: 28,
    letterSpacing: -0.2,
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
