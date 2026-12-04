---
name: perpal-motion
description: Build, tune, and review animations and transitions in Perpal's Expo and React Native app so they run at 60 fps (or the display's native rate) with short, smooth timing. Use for any change that adds or edits an animation, transition, gesture-driven motion, Lottie playback, or loader.
---
# Perpal motion: 60 fps by default
Every animation in Perpal must hold the display's frame rate: 60 fps, so a frame every 16.7 ms, and 120 fps (8.3 ms) on ProMotion and high-refresh Android. A dropped frame reads as jank no matter how good the curve is. Design for the frame budget first and the curve second.

## Where motion runs
- Drive animation with `react-native-reanimated` on the UI thread: shared values, `useAnimatedStyle`, `useAnimatedProps`, `withTiming`, `withSpring`, `withSequence`, `withDelay`. Never drive frames from React state, `setInterval`, `setTimeout`, or `requestAnimationFrame` on the JS thread.
- JavaScript only starts animations and learns that they finished (`runOnJS` in a completion callback). Nothing waits on a JS round trip between frames.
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

## Keeping frames cheap
- Keep work off the JS thread while something animates: no data fetching, parsing, or large re-renders started on the same frame as a transition. Batch state changes so a transition triggers at most one render.
- Opacity animations over complex content can cost an offscreen pass on Android; keep the animated view small, or animate the content's own transform instead.
- Avoid shadows and blurs that change every frame. Animate the view that carries a static shadow, not the shadow.
- Keep one owner per animated value. Two effects writing the same shared value produce visible jumps.

## Accessibility
- Respect reduced motion (`useReducedMotion`): replace travel, scale, and bounce with a short fade or an instant change. The state the animation shows must still be visible and announced.
- Motion never carries information on its own; pair it with text or an accessible state.

## Verification
- Run the change in a release or release-like build on a physical low or mid-tier Android phone and an iPhone. Enable the performance monitor (React Native dev menu or Android "Profile HWUI rendering") and watch both UI and JS frame rates during the animation.
- A pass: no frames dropped below the display rate during the animation, JS frame rate stays up while it runs, and nothing jumps at the start or the end.
- Record what was measured and on which device. TypeScript cannot check frame rate; report unmeasured animations as unverified. Follow the limits in `AGENTS.md`.

## Sources
- [React Native performance overview](https://reactnative.dev/docs/performance): the JS and UI threads, the 16.67 ms frame budget, and why work on the JS thread drops frames.
- [Reanimated performance guide](https://docs.swmansion.com/react-native-reanimated/docs/guides/performance/): animating on the UI thread and keeping layout-affecting props out of animations.
- [Android slow rendering](https://developer.android.com/topic/performance/vitals/render): frame deadlines, jank, and how to profile them.
- [Apple: Explore UI animation hitches and the render loop](https://developer.apple.com/videos/play/tech-talks/10855/): commit and render hitches and how they show up as dropped frames.
- [Material motion: easing and duration](https://m3.material.io/styles/motion/easing-and-duration): short durations, and exits faster than entrances.
