import type { ReactElement } from 'react';
import { Platform } from 'react-native';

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
 * `animationDuration` applies on iOS; Android's native fade is fixed at 150 ms, which read as a cut, so
 * on Android the content also fades in on our own longer curve and, on a pop, eases away smaller before
 * the native fade takes it (iOS's swipe-back stays interactive, so nothing there fights the finger).
 * The growth is a slow critically damped spring, the way UIKit settles a view, from just under full size.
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
  navigation,
  route,
}: {
  readonly children: ReactElement;
  readonly navigation?: unknown;
  readonly route: { readonly name: string };
}): ReactElement {
  if (ROOT_ROUTES.has(route.name)) return children;
  const android = Platform.OS === 'android';
  return (
    <ScreenEnter
      active
      exit={android ? EXIT : undefined}
      fadeMs={android ? push.fadeMs : undefined}
      fromScale={push.fromScale}
      onLeave={android ? (leave) => onClosing(navigation, leave) : undefined}
      spring={push.spring}
    >
      {children}
    </ScreenEnter>
  );
}

const EXIT = { ms: push.exitMs, toScale: push.toScale } as const;

type TransitionListener = { addListener: (type: 'transitionStart', listener: (event: { data?: { closing?: boolean } }) => void) => () => void };

/** Calls `leave` when the native stack starts taking this screen off. */
function onClosing(navigation: unknown, leave: () => void): () => void {
  if (typeof navigation !== 'object' || navigation === null || typeof (navigation as Partial<TransitionListener>).addListener !== 'function') {
    return () => undefined;
  }
  return (navigation as TransitionListener).addListener('transitionStart', (event) => {
    if (event.data?.closing === true) leave();
  });
}
