import { createContext, useContext, type PropsWithChildren } from 'react';
import {
  useAnimatedScrollHandler,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

/** Below this lift-off speed no momentum follows, so the scroll has ended. */
const REST_VELOCITY = 0.2;

const PageScrollContext = createContext<SharedValue<boolean> | null>(null);

export function PageScrollProvider({ children }: PropsWithChildren) {
  const moving = useSharedValue(false);
  return <PageScrollContext.Provider value={moving}>{children}</PageScrollContext.Provider>;
}

/** Lets floating controls ignore a tap intended to stop a scrolling page. */
export function usePageMoving(): SharedValue<boolean> {
  const shared = useContext(PageScrollContext);
  const local = useSharedValue(false);
  return shared ?? local;
}

export function usePageScrollHandler() {
  const moving = usePageMoving();
  return useAnimatedScrollHandler({
    onScroll: () => moving.set(true),
    onBeginDrag: () => moving.set(true),
    // A slow drag may end without a momentum event.
    onEndDrag: (event) => {
      if (Math.abs(event.velocity?.y ?? 0) < REST_VELOCITY) moving.set(false);
    },
    onMomentumEnd: () => moving.set(false),
  });
}
