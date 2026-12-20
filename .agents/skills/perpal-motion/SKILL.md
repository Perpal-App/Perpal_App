---
name: perpal-motion
description: Build, tune, and review animations and transitions in Perpal's Expo and React Native app so they run at 60 fps (or the display's native rate) with short, smooth timing. Use for any change that adds or edits an animation, transition, gesture-driven motion, Lottie playback, or loader.
---
# Perpal motion: 60 fps by default
Every animation in Perpal must hold the display's frame rate: 60 fps, so a frame every 16.7 ms, and 120 fps (8.3 ms) on ProMotion and high-refresh Android. A dropped frame reads as jank no matter how good the curve is. Design for the frame budget first and the curve second.

## Where motion runs
- Drive animation with `react-native-reanimated` on the UI thread: shared values, `useAnimatedStyle`, `useAnimatedProps`, `withTiming`, `withSpring`, `withSequence`, `withDelay`. Never drive frames from React state, `setInterval`, `setTimeout`, or `requestAnimationFrame` on the JS thread.
- JavaScript only starts animations and learns that they finished (`runOnJS` in a completion callback). Nothing waits on a JS round trip between frames.
- Every function called inside `useAnimatedStyle`, `useAnimatedProps`, or another worklet is itself a worklet (a `'worklet';` directive as its first line, or inlined). A plain helper runs on the JS thread and throws "Tried to synchronously call a Remote Function" on the UI runtime.
- A view with a layout animation (`entering`, `exiting`, `layout`) never also carries a `transform` (or an animated style that sets one): the layout animation owns that view's transform and overwrites it, which Reanimated warns about. Put the layout animation on a wrapper and the transform (a tilt, a scale) on a view inside it.
- Animate `transform` and `opacity` only. Width, height, margins, padding, `top`/`left`, and border widths re-run layout every frame. If a size must change, scale a fixed-size view, or use a Reanimated layout transition on a small subtree.
- Measure before an animation starts, not during it. Use `measure()` in a worklet or a layout measured once, then animate transforms from those numbers.
- Animated SVG props (`useAnimatedProps`) are for small shapes such as loaders and icons. Do not animate the path data of large or complex SVGs; move or fade the whole view.
- Lottie plays on the native side. Keep files small, start playback from an effect, and never re-mount a player mid-animation.

## Timing
- Duration-based springs (`{ duration, dampingRatio }`) for anything chained or coordinated. They end on time; a physics spring's long settle tail delays whatever waits for it.
- Entrances: 200–350 ms. Exits: 120–200 ms, accelerating (`Easing.in`), and quicker than the entrance. Press feedback: under 100 ms to the pressed state.
- A soft overshoot (dampingRatio 0.55–0.75) for objects landing; 0.85–1 for panels and sheets that should settle without bounce.
- Keep durations and springs in `src/theme/motion.ts`, not in components, so related motion stays consistent.
- Chain dependent steps in worklet callbacks or with `withDelay` from one start time. Never stage steps with JS timers.
- Overlapping, not sequential: start the next element while the previous one settles, so nothing waits on a tail.

## Screen transitions (default)
Perpal uses Material's motion patterns, which is what gamified apps such as Duolingo read as: light, quick, and never the iOS side slide. Tokens live in `motion.screen`; the shared wrapper is `src/navigation/ScreenEnter.tsx`.
- Tab switches: fade-through (`renderTabScreen`). The arriving tab fades in over `colors.background` while growing from 0.96. Its growth uses the selected chip's spring (`tabBar.chip`) and its fade ends with the chip's label, so the bar and the screen finish together.
- Pushed screens: forward zoom (shared axis Z) through the root Stack's `screenLayout` (`renderStackScreen`). The native stack cross-fades (`animation: 'fade'`) while the content grows from 0.94 on the `screen.push` spring, the same spring that takes the tab bar away (`tabBar.dismiss`).
- Never use `slide_from_right`, `ios_from_right`, `simple_push`, or `flip` for app screens. Sheets and cards keep their own motion (`sheet`, `actionCard`).
- Floating cards and overlays opened by a tap render in the app's own tree (like `ActionCard`), not in a native `Modal`: presenting a modal window costs several frames before anything can move, so the tap looks ignored. Mount in the commit after the tap and start the entrance in the effect right after it.
- Menus and popovers opened from a button are a container morph out of it, as iOS menus are (`QuickActions`): a childless shape in the card's own colour starts behind the button at its size and circle (never in the button's colour, which reads as the button smearing), stretches with `scaleX`/`scaleY` into the card while its corner and colour settle, and the content layer fades in over the last half. Closing reverses it, content first, quicker than opening. Never a plain fade or a uniform pop.
- Press feedback on a control springs back with a damping ratio of 0.9 or more and releases in `onPress`; Pressable's 130 ms minimum press time must never hold a face down.
- Scrims have their own ease-out curve (`motion.scrim`) and one shared opacity (`light.scrimOpacity`), never the card's spring. When one layer hands over to another, the outgoing scrim fades on the incoming one's curve and duration so the dim stays level.
- A chooser over a card (`StackedCard`) is centred and grows from 0.92 while fading in on `motion.actionCard.stack.open`, as iOS menus do; the card beneath recedes slightly on the same progress. It leaves quicker on `stack.closeMs`, shrinking only to 0.96. Drag-to-dismiss for bottom cards is one hook, `useDragDismiss`.
- A control that opens something releases its press state in `onPress`, before the handler runs (see `ChunkyButton`), so heavy work in the handler can never hold it down.
- A fading full screen is drawn as one cached layer only while it settles (`renderToHardwareTextureAndroid`, `shouldRasterizeIOS`), then released. Never rasterise a screen with a WebView, video, or live chart.
- A new route gets the zoom automatically; do not add per-screen transitions. Any new motion beside a transition reuses its spring so they land on the same frame.

## Keeping frames cheap
- Keep work off the JS thread while something animates: no data fetching, parsing, or large re-renders started on the same frame as a transition. Batch state changes so a transition triggers at most one render.
- Opacity animations over complex content can cost an offscreen pass on Android; keep the animated view small, or animate the content's own transform instead.
- Avoid shadows and blurs that change every frame. Animate the view that carries a static shadow, not the shadow.
- Keep one owner per animated value. Two effects writing the same shared value produce visible jumps.
- Content that swaps with an entrance (a chart range, a list page) owns its animation state: mount the new layer keyed by its data, with its shared values starting hidden, and start the entrance from its own mount effect. A parent's shared value is still at "shown" on the new layer's first frame, so resetting it from an effect draws the layer fully for a frame and then snaps it away: that flash reads as jitter.
- Start such an entrance one frame late (`withDelay(16, …)`) so the new content's first draw finishes while it is still hidden, cache a moving static drawing as a texture (`renderToHardwareTextureAndroid`, `shouldRasterizeIOS`), and hold live data updates to that layer until its entrance lands.
- A card whose content grows or shrinks glides to its new size, never jumps: the view whose frame moves (the bottom-anchored card, not a transformed wrapper) takes `CARD_RESIZE` (`ActionCard`, the iOS sheet curve in `motion.cardResize`), and everything inside it that moves takes the same transition, so the card's edge and its rows travel together and what sits below the change stays still. Keep rise and drag transforms on a fixed-size stage above it; clip the card to its corners.
- Keep the state a control changes next to what it changes. A chart range held in a screen-level component re-rendered every sibling panel on each tap; owning it in the chart's own subtree keeps the tap's render small. Never read a shared value during render (`useSharedValue(x.get())` included); seed from props.

## Live screens and loops
- A loop (`withRepeat`: a breathing dot, a ripple, a pulse) runs only while its screen is in front: gate it on `useIsFocused()` from `expo-router` and cancel it in the effect's cleanup. Tabs and covered screens stay mounted, and every frame of a loop commits through the shadow tree, so a loop left running behind a pushed screen taxes every animation on top of it.
- A live feed renders at most twice a second where it is the screen's subject (the order book) and once a second where it is a summary (the market screen): throttle in the hook (`usePhoenixPublicMarket(…, flushMs)`), never in the component. Its glides finish well inside that interval (`motion.orderBook.glide`), so shapes rest between updates instead of animating without pause.
- Rolling figures (`RollingText`) are memoised on their text and style; keep their styles registered (`styles.x`, not inline objects) so an unchanged figure skips its render.
- Polled data keeps the identity of unchanged items (see `usePhoenixMarkets`), so a poll that returns the same catalog re-renders nothing.
- Keep the number of simultaneously animating views low: under about 100 on a low-end Android phone (Reanimated's guidance). Per-character entering animations count one per character.

## Accessibility
- Respect reduced motion (`useReducedMotion`): replace travel, scale, and bounce with a short fade or an instant change. The state the animation shows must still be visible and announced.
- Motion never carries information on its own; pair it with text or an accessible state.

## Verification
- Never judge smoothness from a debug build on a phone: debug JavaScript and unoptimised native code run several times slower, and an emulator on a fast computer hides it. For day-to-day work on a device use `npm run android:fast` (the `debugOptimized` variant: optimised native code, DevTools still work); to judge motion, use `npm run android:release` or an EAS `preview` build.
- Run the change in a release or release-like build on a physical low or mid-tier Android phone and an iPhone. Enable the performance monitor (React Native dev menu or Android "Profile HWUI rendering") and watch both UI and JS frame rates during the animation.
- A pass: no frames dropped below the display rate during the animation, JS frame rate stays up while it runs, and nothing jumps at the start or the end.
- Record what was measured and on which device. TypeScript cannot check frame rate; report unmeasured animations as unverified. Follow the limits in `AGENTS.md`.

## Sources
- [React Native performance overview](https://reactnative.dev/docs/performance): the JS and UI threads, the 16.67 ms frame budget, and why work on the JS thread drops frames.
- [Reanimated performance guide](https://docs.swmansion.com/react-native-reanimated/docs/guides/performance/): animating on the UI thread and keeping layout-affecting props out of animations.
- [Android slow rendering](https://developer.android.com/topic/performance/vitals/render): frame deadlines, jank, and how to profile them.
- [Apple: Explore UI animation hitches and the render loop](https://developer.apple.com/videos/play/tech-talks/10855/): commit and render hitches and how they show up as dropped frames.
- [Material motion: easing and duration](https://m3.material.io/styles/motion/easing-and-duration): short durations, and exits faster than entrances.
