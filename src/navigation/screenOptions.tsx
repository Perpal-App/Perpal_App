import type { ReactElement } from 'react';

import { ScreenEnter } from '@/navigation/ScreenEnter';
import { colors, motion } from '@/theme/tokens';

const { push } = motion.screen;

/**
 * Global navigation options shared by every native-stack layout in the app.
 *
 * A push is a forward zoom (Material's shared axis Z), not a side slide: the native stack
 * cross-fades the screens (`fade`, run natively) while `renderStackScreen` grows the arriving
 * content from `push.fromScale` on the UI thread. Both last as long as the tab bar's own exit
 * (`tabBar.dismiss`), so the bar leaves and the screen lands on the same frame.
 *
 * `animationDuration` applies on iOS; Android's native fade is fixed at 150 ms and the growth
 * still carries the full timing. Swipe-back stays on, and the gesture keeps the platform's
 * interactive edge drag so the screen follows the finger.
 */
export const globalScreenOptions = {
  headerShown: false,
  animation: 'fade' as const,
  animationDuration: push.fadeMs,
  gestureEnabled: true,
  contentStyle: { backgroundColor: colors.background },
};

/** Root routes are entered through the launch transition, never pushed, so they do not zoom. */
const ROOT_ROUTES = new Set(['(tabs)', '(auth)', 'index']);

/**
 * Stack `screenLayout`: wraps every pushed screen in the forward zoom. Root routes pass through
 * untouched. A route added later gets the zoom without opting in.
 */
export function renderStackScreen({
  children,
  route,
}: {
  readonly children: ReactElement;
  readonly route: { readonly name: string };
}): ReactElement {
  if (ROOT_ROUTES.has(route.name)) return children;
  return (
    <ScreenEnter active fromScale={push.fromScale} spring={push.spring}>
      {children}
    </ScreenEnter>
  );
}
