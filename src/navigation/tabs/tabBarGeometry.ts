import type { TabIconName } from '@/assets/svg/TabBarIcon';

/** The solid pill. Tall enough for a 48-point touch target with room around it. */
export const BAR_HEIGHT = 62;
/** The selected tab's chip inside the pill. */
export const CHIP_HEIGHT = 48;
/** The round quick-action button beside the pill, the same height as the pill. */
export const ACTION_SIZE = 62;
/** The action button's darker lip, which the face presses down onto. */
export const ACTION_LIP = 4;
export const BAR_MARGIN = 16;
export const BAR_GAP = 10;
/** Tab icons are 3D objects that fill their box, so 28 reads as large as a 32 outline glyph. */
export const ICON_SIZE = 28;

/**
 * Bottom padding a tab screen adds so its last row clears the floating bar. The bar sits inside the
 * screen's own safe area, so this is only the bar and its margins.
 */
export const TAB_BAR_CLEARANCE = BAR_HEIGHT + ACTION_LIP + BAR_MARGIN * 2;

export type TabItem = {
  readonly name: string;
  readonly label: string;
  readonly icon: TabIconName;
};
