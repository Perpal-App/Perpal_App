import { dp } from '@/theme/density';
/** The solid pill. Tall enough for a 48-point touch target with room around it. */
export const BAR_HEIGHT = dp(62);
/** The selected tab's chip inside the pill. */
export const CHIP_HEIGHT = dp(48);
/** The round quick-action button beside the pill, the same height as the pill. */
export const ACTION_SIZE = dp(62);
/** The action button's darker lip, which the face presses down onto. */
export const ACTION_LIP = dp(4);
export const BAR_MARGIN = dp(16);
export const BAR_GAP = dp(10);
/** Tab icons are 3D objects that fill their box, so 28 reads as large as a 32 outline glyph. */
export const ICON_SIZE = dp(28);

/**
 * Bottom padding a tab screen adds so its last row clears the floating bar. The bar sits inside the
 * screen's own safe area, so this is only the bar and its margins.
 */
export const TAB_BAR_CLEARANCE = BAR_HEIGHT + ACTION_LIP + BAR_MARGIN * 2;

export type TabItem = {
  readonly name: string;
  readonly label: string;
  readonly icon: 'home' | 'trade' | 'portfolio' | 'account';
};
