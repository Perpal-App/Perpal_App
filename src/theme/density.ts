import { Dimensions, PixelRatio, Platform, type TextStyle } from 'react-native';

/**
 * The app's one density for this device, so a screen keeps the same proportions on every phone.
 *
 * Every size in the app is designed at a reference phone width: the Pixel "Medium phone" (411dp) on
 * Android, the iPhone 15 (393pt) on iOS. A phone narrower than that in logical units (most Android
 * phones run 360–393dp, and a larger display-size setting lowers it further) draws everything a little
 * smaller, by the same ratio, so the screen looks as it does on the reference phone instead of every
 * card, icon, and line taking a bigger share of a smaller screen. This is the continuous form of
 * Android's own smallest-width resource buckets (`values-sw360dp`), applied once, here.
 *
 * Rules (see `perpal-mobile-layout`):
 * - It only ever scales down, never up: a wider phone or a tablet keeps the designed sizes and gets
 *   more room, and wide layouts bound their column instead.
 * - It never goes below `MIN_SCALE`, and text never below `MIN_FONT_SIZE`.
 * - Touch targets are not scaled (`layout.minTouchTarget` stays a physical 48), nor are hairlines,
 *   breakpoints, durations, or hit slops.
 * - It is read once, from the screen's shorter side, so rotating, splitting, or resizing the window
 *   never changes it mid-session.
 */
const REFERENCE_WIDTH = Platform.OS === 'ios' ? 393 : 411;
const MIN_SCALE = 0.85;
/** Apple's floor for legible text. */
const MIN_FONT_SIZE = 11;
/**
 * The most the system text size can enlarge the app's text. Text still grows with the setting up to
 * 130%, which covers the common "large" settings; past that, layouts built for one line of a figure or a
 * label would break apart, so the extra is not applied. Applied through the type scale (`scaleTextRoles`)
 * so it holds for every text in the app; per-element caps go through `textCap`.
 */
export const FONT_SCALE_CAP = 1.3;

const screen = Dimensions.get('screen');
const shortSide = Math.min(screen.width, screen.height);
/** The density factor, `MIN_SCALE`–1. 1 on the reference phone and anything wider. */
export const uiScale = shortSide > 0 ? Math.min(1, Math.max(MIN_SCALE, shortSide / REFERENCE_WIDTH)) : 1;
const fontScale = PixelRatio.getFontScale();
/** What the type scale multiplies sizes by so the system's text size never enlarges past the cap. */
const fontCapFactor = fontScale > FONT_SCALE_CAP ? FONT_SCALE_CAP / fontScale : 1;

/**
 * A layout size at this device's density: padding, gaps, radii, icon and control sizes, fixed heights.
 * Snapped to the pixel grid so edges stay crisp. Use it for every hand-written size in a style or a
 * size prop; tokens (`spacing`, `radii`, `typography`) already come scaled.
 */
export function dp(value: number): number {
  return uiScale === 1 ? value : PixelRatio.roundToNearestPixel(value * uiScale);
}

/** A text size or line height at this device's density, with the system text-size cap applied. */
export function sp(value: number): number {
  const scaled = value * uiScale;
  return Math.max(Math.min(value, MIN_FONT_SIZE), Math.round(scaled * 2) / 2) * fontCapFactor;
}

/**
 * A per-element text-scale cap that agrees with the global one. The type scale has already divided out
 * anything past `FONT_SCALE_CAP`, so the raw multiplier would be applied on top of that and shrink the
 * text as the setting grows; this converts it. Pass the cap you want the element to have (1.2 means it
 * grows to 120% of its size at most).
 */
export function textCap(cap: number): number;
export function textCap<T extends null | undefined>(cap: number | T): number | T;
export function textCap(cap: number | null | undefined): number | null | undefined {
  if (cap === undefined || cap === null) return cap;
  return fontCapFactor === 1 ? cap : cap / fontCapFactor;
}

/**
 * The type scale at this device's density: every role's size and line height through `sp`, its tracking
 * by the density and the text-size cap. Applied once to the exported scales (`typography`, `interfaceType`), never to a style
 * that was already built from one of them.
 */
export function scaleTextRoles<T extends Record<string, TextStyle>>(roles: T): T {
  if (uiScale === 1 && fontCapFactor === 1) return roles;
  const scaled: Record<string, TextStyle> = {};
  for (const [name, role] of Object.entries(roles)) {
    scaled[name] = {
      ...role,
      ...(typeof role.fontSize === 'number' ? { fontSize: sp(role.fontSize) } : null),
      ...(typeof role.lineHeight === 'number' ? { lineHeight: sp(role.lineHeight) } : null),
      // Tracking grows with the system text size too, so it takes the same cap as the size.
      ...(typeof role.letterSpacing === 'number' ? { letterSpacing: role.letterSpacing * uiScale * fontCapFactor } : null),
    };
  }
  return scaled as T;
}
