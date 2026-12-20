/**
 * Motion tokens — durations, springs and offsets, in one place.
 *
 * Split out of `tokens.ts` rather than living in it: that file reached its 500-line ceiling, and
 * motion is the one group in it with no dependency on the colour, spacing or type scales. It is
 * re-exported from `@/theme/tokens`, exactly as `fonts` is, so `import { motion } from '@/theme/tokens'`
 * keeps working everywhere and no call site had to move.
 *
 * Durations are ms. Springs are Reanimated `WithSpringConfig` and are consumed on the UI thread, so a
 * value here never costs a JS frame.
 */

export const motion = {
  pressScale: 0.96,
  spring: {
    damping: 18,
    stiffness: 280,
    mass: 0.55,
  },
  /**
   * Squash for a chip press: the same stiffness so the response is immediate, a third of the damping
   * so it settles back through one soft overshoot. The give is the point — that is what reads as
   * gooey rather than as a rigid step — and it stays on the UI thread, so it cannot go choppy.
   */
  /**
   * How far a raised button squashes as its face goes down onto its lip (`ChunkyButton`): 4%, so a
   * tap reads as a press from across the screen, then it springs back on `pressGooey`. A quick tap
   * still runs the full press before the rebound, so it never looks as if nothing happened.
   */
  buttonSquash: 0.04,
  /** A raised button dimming to its held state (busy, or waiting on a fresh quote) and back. */
  buttonDimMs: 180,
  pressGooey: {
    damping: 11,
    stiffness: 280,
    mass: 0.5,
  },
  /**
   * The rebound after a gooey press: how long the control takes to spring back past rest to its crest,
   * before the gooey spring settles it. Feedback only — the action has already run on release.
   */
  pressRebound: {
    crestMs: 140,
  },
  /** Cross-fade reveal: opacity only, no delay and no movement. */
  fade: {
    duration: 420,
  },
  /**
   * Concealing and revealing a figure, for the eye toggle on the balance headers.
   *
   * Eased at both ends rather than only on the way out, because this is one control run in two
   * directions and an asymmetric curve makes hiding and showing feel like different gestures. Long
   * enough to read as the number being veiled, short enough that nobody waits to see their balance.
   *
   * The value contracts slightly and lifts as it goes while the mask rises into its place, so the two
   * read as one thing replacing another rather than as two independent fades crossing over. Both legs
   * are transform and opacity only: several figures conceal at once on these screens, and anything
   * touching layout would reflow the whole card on every tap.
   *
   * `travel` is deliberately tiny. At a hero figure's size a longer slide reads as the balance
   * escaping upward, and the same distance applied to a 12pt tile figure looks like a glitch — a
   * couple of points is enough to give the fade a direction at every size it runs on.
   */
  conceal: {
    duration: 280,
    travel: 3,
    scale: 0.96,
  },
  /**
   * Staggered candle reveal. Each candle starts `stagger` ms after the one to
   * its left, so the series reads left to right. Because `duration` is much
   * longer than `stagger`, neighbouring fades overlap and the run lands as one
   * continuous sweep rather than eight separate steps.
   */
  candleReveal: {
    duration: 520,
    stagger: 95,
  },
  /**
   * Slide-and-fade reveal. `offsetY` is applied as a transform, so the travel is
   * composited and never moves anything in layout. `stagger` spaces consecutive
   * elements when several rise as one cascade.
   */
  /**
   * The markets list's first paint: the first screenful of rows rises `travel` points and fades in,
   * each `staggerMs` after the one above, so the list reads as one cascade landing. Once per market
   * per session; scrolling never replays it.
   */
  marketRow: { durationMs: 280, staggerMs: 28, travel: 12 },
  rise: {
    duration: 520,
    offsetY: 18,
    stagger: 90,
  },
  /**
   * Gauge fill sweep: colour running across a row of ticks, left to right, once when a
   * reading arrives.
   *
   * `overlap` is the share of the sweep a single tick takes to come up, as a fraction. It
   * has to be well above one tick's share of the total or the ticks light one at a time and
   * the run reads as a counter ticking over; at this value each tick is still rising as
   * several of its neighbours start, so the fill reads as one front moving across.
   */
  gaugeFill: {
    duration: 640,
    overlap: 0.24,
  },
  /**
   * Bookmark toggle: the ribbon reacting to being saved, and to being given up.
   *
   * Deliberately asymmetric, because the two taps are not the same statement. Saving overshoots
   * — the glyph grows past its resting size and springs back, which is the shape of a
   * confirmation. Unsaving dips under instead and returns, acknowledging the tap without
   * celebrating it. One control, and the direction of the scale is what tells them apart.
   *
   * `popMs` and `dipMs` cover only the outbound leg; the return is `spring` in both cases, so
   * the settle carries the same elasticity as every other press in the app.
   *
   * The fill crossfades in faster than it goes out for the same reason. A saved state should
   * land with the pop, while a ribbon being emptied reads better draining than blinking off.
   */
  bookmarkToggle: {
    popScale: 1.3,
    dipScale: 0.84,
    popMs: 120,
    dipMs: 110,
    fillInMs: 140,
    fillOutMs: 190,
  },
  /**
   * Feather touch: the lightest acknowledgement in the app, for a small control that confirms and
   * then settles — the read tick on a notification.
   *
   * `dipScale` is shallow deliberately. The compression that reads as give on a full-width button
   * reads as a stutter on a 32pt disc, and the movement a finger actually registers at this size is
   * the halo leaving the control, not the glyph shrinking. Paired with a stiff, lightly damped
   * spring so the return is quick and carries one soft overshoot rather than stopping dead.
   *
   * The halo is a ring expanding out of the control's own edge and fading as it travels: scale and
   * opacity only, composited, never a layout dimension. It stops barely past the target because a
   * wide ripple on a small control reads as a material splash, which is a different language from
   * this app's.
   *
   * `commitMs` is the separate, slower leg — the outline filling in once the event is acknowledged.
   * Slower than the halo on purpose: the ripple is the reaction to the finger, the fill is the
   * state that outlives it, and running both at ripple speed made the change look like a flicker.
   */
  featherTouch: {
    dipScale: 0.9,
    spring: {
      damping: 13,
      stiffness: 320,
      mass: 0.4,
    },
    haloMs: 460,
    haloScale: 1.7,
    haloOpacity: 0.4,
    commitMs: 260,
  },
  layoutMorph: {
    damping: 22,
    stiffness: 190,
    mass: 0.85,
  },
  /**
   * The order ticket's keypad, and the figure it writes.
   *
   * The press halo arrives almost at once and leaves slowly: arriving is the acknowledgement, so it has
   * to land inside the touch, while the fade out is only there so the key does not blink. `haloFrom` is
   * the scale it grows out of.
   *
   * A digit rises `digitTravel` into its slot on `spring` and fades out on `digitExitMs` when deleted —
   * short, because a deleted digit is gone the moment the key is released and should look it.
   */
  keypad: {
    pressInMs: 70,
    releaseMs: 280,
    haloFrom: 0.72,
    digitTravel: 14,
    digitExitMs: 140,
  },
  /**
   * A figure changing digit by digit: the digits that changed roll out and their replacements roll in, up
   * for a larger number and down for a smaller one, while the digits that stayed hold still. Short enough
   * that a slider dragged through several steps never leaves a queue of digits behind the thumb.
   */
  digitRoll: {
    inMs: 200,
    outMs: 140,
    /** How far a digit travels, as a share of its size. */
    travelShare: 0.5,
  },
  /**
   * The refusal shake, for input that cannot be accepted — a seventh decimal, a second point.
   *
   * The passcode field's gesture: a few quick, shrinking swings either side of rest. Small enough to
   * read as "no" rather than as an error dialog, and it carries no colour change, so the figure stays
   * legible while it moves.
   */
  reject: {
    travel: 7,
    stepMs: 48,
  },

  /**
   * How a row arrives when a filter swaps the set under it.
   *
   * `layout` alone cannot cover this. It animates the frame of a view that exists in both the old
   * and the new render, and a filter swap replaces the rows with different components under
   * different keys — so the ones that carry over slide, and the ones that are genuinely new have no
   * previous frame to travel from and would otherwise appear instantly. This is what those get.
   *
   * Short, and shorter than the morph spring on purpose: the rows should be readable while the box
   * around them is still settling, so the two read as one movement rather than a queue.
   */
  rowSwap: {
    fadeMs: 150,
  },
  /**
   * Skeleton sweep. One pass of the highlight across a placeholder, looped while
   * data is pending. Slow enough to read as "working" rather than "spinning",
   * and every skeleton on screen shares a single clock so the sheen moves as one
   * front instead of a field of independent flickers.
   */
  shimmer: {
    duration: 1_150,
  },
  /**
   * Screen transitions (Material motion patterns, the ones gamified apps such as Duolingo read as).
   *
   * `tab` is a fade-through for sibling tabs: the outgoing tab is gone at once and the arriving one
   * fades in while growing from `fromScale`. Its scale rides the selected chip's own spring
   * (`tabBar.chip`) and its fade lands with the chip's label (`tabBar.label`), so the screen and
   * the bar finish as one movement.
   *
   * `push` is a forward zoom (shared axis Z) for a screen pushed over the shell: a native cross-fade
   * of `fadeMs` while the content grows from `fromScale`, on the same critically damped spring that
   * takes the tab bar away, so the bar leaves and the screen arrives together. No side slide.
   */
  screen: {
    tab: { fadeMs: 240, fromScale: 0.96 },
    push: { fadeMs: 320, fromScale: 0.96, spring: { duration: 420, dampingRatio: 1 }, exitMs: 220, toScale: 0.97 },
  },
  /**
   * Backdrop slide-up on entry. Ease-out reads as fast-then-smooth: the gradient
   * rushes up and decelerates into place. `offsetRatio` is a fraction of screen
   * height so the travel scales with the device, and `contentDelay` holds the
   * logo and text back just until the panel is settling — not long enough to
   * feel like a wait.
   */
  backdropSlide: {
    duration: 560,
    offsetRatio: 0.16,
    contentDelay: 300,
  },
  /**
   * The segmented control, tuned to feel like UIKit's.
   *
   * `slide` carries the thumb from one segment to the next: quick to leave and a long soft arrival, with a
   * damping ratio just under 1, so it settles with no bounce you can see. `press` is the thumb giving under
   * a finger — to `squeeze` of its size — stiff enough to answer the touch at once. `pane` is what the
   * control switches arriving under it: a short fade with `travel` points of slide from the side the thumb
   * went, so the content and the control read as one movement.
   */
  /**
   * The on/off switch, tuned like UIKit's: the thumb slides across on `slide` (a short soft settle, no
   * visible bounce) while the track's colour crossfades on the same duration; held under a finger the thumb
   * stretches to `stretch` of its width toward where it will go, released on `press`.
   */
  toggle: {
    slide: { duration: 300, dampingRatio: 0.86 },
    press: { duration: 180, dampingRatio: 1 },
    stretch: 1.22,
  },
  segment: {
    slide: { duration: 380, dampingRatio: 0.88 },
    press: { duration: 220, dampingRatio: 1 },
    squeeze: 0.95,
    pane: { duration: 260, travel: 18 },
  },
  /**
   * A dialog growing out of the control that asked for it, and going back into it: the morph iOS gives a
   * menu or an alert rising from a button.
   *
   * `open` is a spring with a breath of overshoot, so the card lands as a soft object rather than a sliding
   * plate. `closeMs` is a short fixed curve rather than a spring: a spring's long tail left the dialog
   * invisible but still in front of the screen, and a screen that ignores taps for a moment after a dialog
   * has gone reads as stuck. `fromControl` is the size it grows from when there is a control to grow from,
   * `fromScale` when there is not.
   */
  dialog: {
    open: { duration: 460, dampingRatio: 0.82 },
    closeMs: 220,
    fromControl: 0.1,
    fromScale: 0.94,
  },
  /**
   * Splash to first screen, as a sequential fade-through: the outgoing face and the incoming
   * character are never on screen together. The face and the character are different drawings,
   * so morphing or crossfading one into the other always shows two heads; Material's fade-through
   * and Duolingo's pop-in both swap the drawing while nothing is visible.
   *
   * After the blink: the face squashes (`squash`), then shrinks away into the centre (`exitMs`) while
   * a blob of the next screen's surface grows out from it (`blobMs`), jiggling while it is small.
   * The blob, in the sign-in stage colour, covers the screen on the same frame the face is gone. The
   * character pops in at its own spot (`pop`, from `popFrom`) and the form sheet springs up from
   * below the screen a beat behind it (`enter` after `enterDelayMs`).
   *
   * Every spring is duration-based so each step ends on time and nothing waits out a settle tail.
   * All of it runs on the UI thread; JavaScript only learns it has finished.
   */
  /**
   * App toast. `enter` drops it in with a small overshoot and is over in about a third of a second;
   * `exitMs` lifts it away on an accelerating curve, quicker than it came. `nudgeMs` is the squeeze
   * when a new message replaces a visible one. `drop` is how far above its place it starts and ends.
   */
  toast: {
    enter: { duration: 320, dampingRatio: 0.62 },
    exitMs: 160,
    nudgeMs: 70,
    drop: 24,
  },
  /**
   * The floating action card (receive, swap, send), drawn in the app's own tree rather than a native
   * modal so it starts moving on the frame after the tap.
   *
   * `open` rises it `travel` points from below and grows it from `fromScale` on a duration-based
   * spring with a breath of settle, so it lands as an object rather than snapping in; it fades in
   * over `fadeMs`, well inside the rise, so it is never a ghost moving into place. `closeMs` drops it
   * `closeTravel` on an ease-in curve, quicker than it came. The scrim follows the same progress.
   */
  actionCard: {
    // The iOS sheet: critically damped, so it rises once and settles with no overshoot or wobble.
    open: { duration: 340, dampingRatio: 1 },
    fadeMs: 160,
    travel: 48,
    fromScale: 0.96,
    closeMs: 180,
    closeTravel: 24,
    /**
     * Drag down to close, tuned against accidental closes: the drag starts after `startDistance`
     * points and fails on sideways movement; it closes past `distanceShare` of the card's height or on
     * a flick faster than `flickVelocity` (points a second) that has travelled `flickMinDistance`.
     * Otherwise it springs back on `settle`. Taps outside are ignored for `tapGuardMs` after opening.
     */
    /**
     * A chooser card centred over this one (the token picker): it grows from `fromScale` and fades in
     * on `open`, a short spring with a breath of settle; it leaves on `closeMs`, shrinking only to
     * `leaveScale`. Meanwhile this card recedes `lift` points up and `shrink` of its size.
     */
    stack: {
      // iOS's menu and chooser feel: critically damped, so it grows in once and stops, no bounce, from
      // just under its size; it leaves quicker, barely shrinking.
      open: { duration: 340, dampingRatio: 1 },
      closeMs: 180,
      fromScale: 0.95,
      leaveScale: 0.97,
      lift: 6,
      shrink: 0.03,
    },
    dismiss: {
      startDistance: 12,
      distanceShare: 0.33,
      flickVelocity: 900,
      flickMinDistance: 40,
      lockedResistance: 0.15,
      settle: { duration: 300, dampingRatio: 0.9 },
      tapGuardMs: 350,
    },
  },
  /**
   * The dimming scrim behind a menu or card. Its own curve, never the card's spring: a scrim tied to
   * a spring's fast start dims the screen in a couple of frames, which reads as a flash, and an
   * ease-in exit holds it dark and then drops it. Ease-out both ways, leaving a little quicker.
   */
  scrim: { inMs: 220, outMs: 180 },
  /**
   * The swap check's rows arriving as quotes and history land: each new row fades in while it rises
   * `travel` points over `enterMs`; a row that goes fades out over `exitMs`; the panel and the button
   * under it ease to their new place over `layoutMs`, so nothing jumps when a row appears.
   */
  /**
   * A card (and everything inside it that moves) gliding to its new size when content comes or goes:
   * the iOS sheet curve (0.32, 0.72, 0, 1) over `ms`. One curve for the card and its contents, so the
   * card's edge and the rows inside it travel together and nothing below the change appears to move.
   */
  cardResize: { ms: 440, curve: [0.32, 0.72, 0, 1] as const },
  swapCheck: { enterMs: 240, travel: 6, exitMs: 140, layoutMs: 320 },
  /**
   * The quote countdown: a pop when a fresh quote lands (up to `popScale` quickly, then a soft settle),
   * and while one is fetched, an arc spins once per `spinMs`.
   */
  quoteTimer: { popScale: 1.08, popInMs: 90, settle: { duration: 260, dampingRatio: 0.6 }, spinMs: 800 },
  /** A changed figure in the swap check: the old value fades out as the new one fades in. */
  valueFadeMs: 180,
  /**
   * The position card's live figures, after Robinhood's ticker: digits roll (`digitRoll`), and the Mark
   * tile blinks the way the price moved (in over `flashInMs`, fading out over `flashOutMs`) so a live
   * price reads as live without anything changing size. On each new figure the arrow nudges `nudge`
   * points along its direction (out in `outMs`) and lands on `settle`. When the trade turns from profit
   * to loss or back, the new 3D arrow pops to `popScale` and springs back on `pop`.
   */
  /**
   * The position card's 3D balloon figure: on a changed value it squashes by `squash` (and widens by
   * 60% of that) in `squashMs`, then springs back through a soft overshoot on `settle`, like a tapped
   * balloon. At most once per `minGapMs`, so a fast feed reads as alive rather than wobbling.
   */
  balloon: {
    squash: 0.06,
    squashMs: 90,
    settle: { duration: 420, dampingRatio: 0.42 },
    minGapMs: 1200,
  },
  /**
   * The balance card's shine: a band of light crosses the card in `sweepMs` (eased in and out), rests for
   * `restMs`, and crosses again, for as long as the card is on screen. Transform only, on the UI thread.
   */
  balanceShine: { sweepMs: 1400, restMs: 3600 },
  /**
   * The portfolio analysis, opening like an iOS widget: the ring's arcs grow round from the top on
   * `open`, the legend's rows rise `rowRise` points into place `rowStaggerMs` apart on `row`, and on
   * close it all winds back in `closeMs`, eased in. Dash props of a few SVG circles, transform and opacity,
   * on the UI thread.
   */
  analysis: {
    /** The arcs growing round: a duration-based spring that just overshoots, then settles. */
    open: { duration: 720, dampingRatio: 0.72 },
    closeMs: 180,
    row: { duration: 420, dampingRatio: 0.8 },
    rowStaggerMs: 55,
    rowRise: 10,
  },
  positionCard: {
    nudge: 3,
    outMs: 100,
    settle: { duration: 280, dampingRatio: 0.5 },
    flashInMs: 70,
    flashOutMs: 650,
    popScale: 1.18,
    pop: { duration: 380, dampingRatio: 0.45 },
  },
  /**
   * The order book's depth bars, the bid/ask balance and the depth graph: each glides to its new
   * shape as the book updates (on the UI thread), and sweeps in from nothing the first
   * time the book lands.
   */
  orderBook: {
    /**
     * A live figure's shape moving to a new value (the book's depth bars, the bid/ask tug of war, the
     * depth graph's steps): a critically damped spring, no overshoot. Well under the feed's interval
     * (500 ms book, 1 s market screen), so shapes rest between updates rather than animate nonstop.
     */
    glide: { duration: 320, dampingRatio: 1 },
  },
  /**
   * The leverage slider's thumb landing on its step (a tap, a stepper, a drag let go) and growing under
   * the finger: short and critically damped, so it feels light and lands at once with no wobble.
   */
  leverageSlider: { settle: { duration: 220, dampingRatio: 1 } },
  /**
   * A dropdown menu (`AnchoredMenu`): it grows out of its control's corner on a duration-based spring
   * with a breath of settle (the quick-action menu's, `tabBar.menu.open`), while the scrim fades in; its
   * rows settle in one after another, `rowLag` of the open apart. It leaves quicker, on an ease-in,
   * shrinking only a little.
   */
  menu: { open: { duration: 340, dampingRatio: 0.84 }, closeMs: 170, fromScale: 0.86, leaveScale: 0.94, rowLag: 0.07 },
  /**
   * The notifications panel growing out of the bell, as the tab bar's + grows into its menu: the shape
   * morphs on `open`, a duration-based spring with a breath of settle, the contents fading in once it
   * is mostly open; it runs back into the bell over `closeMs` on an ease-in, quicker than it opened.
   */
  notifications: { open: { duration: 380, dampingRatio: 0.86 }, closeMs: 220, contentOutMs: 90 },
  /** A copy key confirming: the tick pops in on `pop`, holds `holdMs`, and the copy mark fades back over `backMs`. */
  copied: { pop: { duration: 360, dampingRatio: 0.5 }, holdMs: 1_200, backMs: 180 },
  /** A token card arriving in the picker (a new list, a search result): a short fade, no movement. */
  tokenCard: { fadeMs: 180 },
  /**
   * Swapping the swap form's two sides: the contents slip `travel` toward each other while fading out
   * over `outMs`, change over hidden, and settle back in over `inMs`; the mark turns half a turn on
   * `turn`, a quick spring with a breath of overshoot.
   */
  swapFlip: { outMs: 120, inMs: 220, travel: 8, turn: { duration: 380, dampingRatio: 0.8 } },
  /**
   * The market chart. A new range or chart type draws itself in from left to right over `revealMs`
   * (a clip that travels with the data, on an ease-out curve) while it fades in over `fadeInMs`, and
   * the one it replaces fades out quicker (`fadeOutMs`). The scrub dot pops in on `dotPop` and leaves on `dotOutMs`. The live end
   * glides to each new price over `glideMs`, and its halo breathes once every `pulseMs`. The range
   * thumb glides on `thumb`. Transform and opacity only.
   */
  chart: {
    revealMs: 340,
    /** One frame before the reveal moves, so the new drawing's first draw is done while it is hidden. */
    revealDelayMs: 16,
    fadeInMs: 220,
    fadeOutMs: 150,
    dotPop: { duration: 220, dampingRatio: 0.7 },
    /** The live dot, the dashed price line and its pill moving to a new price. */
    glideMs: 240,
    dotOutMs: 140,
    pulseMs: 1600,
    pulseScale: 2.6,
    thumb: { duration: 300, dampingRatio: 0.8 },
    /** A pinch let go past its limit, or a double tap fitting the range: settles with no bounce. */
    zoomSettle: { duration: 320, dampingRatio: 1 },
  },
  /**
   * A filter chip being chosen: its tonal layer pops in from `fromScale` on a springy, duration-based
   * curve while it fades in; the chip it leaves fades out quicker and shrinks back a little. On the
   * UI thread from the tap, before the list it filters re-renders.
   */
  filterChip: {
    select: { duration: 300, dampingRatio: 0.68 },
    fromScale: 0.82,
    fadeInMs: 140,
    fadeOutMs: 120,
  },
  /** Tab bar: `chip` is the selected tab's pill gliding to its new width. */
  tabBar: {
    chip: { duration: 300, dampingRatio: 0.86 },
    /** The selected tab's name: fades in just after the chip starts opening, out quicker. */
    label: { inMs: 180, inDelayMs: 60, outMs: 120 },
    /** The bar leaving while a screen is pushed over the shell: the same spring as `screen.push`. */
    dismiss: { duration: 420, dampingRatio: 1 },
    /**
     * The quick-action menu, a container morph out of the action button (iOS menus grow from their
     * control). `open` stretches the button's circle into the card on a duration-based spring with a
     * breath of settle, long enough to read as the button expanding; the rows fade in over the last
     * half and grow from `rowsFromScale`. `closeMs` shrinks it back into the button on a standard
     * curve, quicker than it opened. The plus turns to a cross on the same progress.
     */
    menu: { open: { duration: 340, dampingRatio: 0.84 }, closeMs: 220, rowsFromScale: 0.92 },
    /**
     * The action button's face springing back up off its lip: quick and only just under critical
     * damping, so it returns in one clean move. A lower ratio wobbled the face, which felt heavy.
     */
    press: { duration: 160, dampingRatio: 0.9 },
  },
  launch: {
    /** The sign-in scene's burst: each object pops out from the mascot on a back ease, one after another. */
    burst: { itemMs: 560, staggerMs: 55, overshoot: 1.7, sparkleDelayMs: 260, sparkleMs: 420 },
    recoverMs: 250,
    squash: { ms: 90, scaleX: 0.08, scaleY: 0.1 },
    exitMs: 250,
    blobDelayMs: 40,
    blobMs: 300,
    blobWobble: 0.14,
    wobbleSpring: { duration: 420, dampingRatio: 0.3 },
    pop: { duration: 460, dampingRatio: 0.55 },
    popFrom: 0.55,
    popFadeMs: 90,
    enter: { duration: 520, dampingRatio: 0.7 },
    enterDelayMs: 70,
    fadeMs: 160,
  },
  /**
   * Home's banners: the carousel moves on by itself every `autoplayMs` while Home is in front and nobody
   * is touching it (never under reduce motion), and waits `resumeMs` after a swipe before it carries on.
   * The page dot's pill slides with the scroll itself, transform only.
   */
  // `glideMs`: the autoplay's move to the next banner, UIKit's ease-in-out on the UI thread, a page's
  // paging pace (iOS pages in about 0.35 to 0.45 s).
  banner: { autoplayMs: 4000, resumeMs: 5000, glideMs: 420 },
  /**
   * Fear & Greed's card (it rises like the swap card, `ActionCard`): the gauge's knob sweeps from the
   * scale's start to the reading on `knob`, a soft spring with a little give, and pops on `markerPop`.
   */
  mood: {
    knob: { duration: 620, dampingRatio: 0.78 },
    markerPop: { duration: 420, dampingRatio: 0.6 },
    markerFrom: 0.4,
    /**
     * The 30-day line draws in left to right over `chartDrawMs` on an ease-out (a window sliding open over
     * it, transform only), each time the card opens or the history changes; the end dot pops on
     * `markerPop` as the line reaches it, `chartDotDelayMs` in.
     */
    chartDrawMs: 340,
    chartDotDelayMs: 260,
    /**
     * Home's Fear & Greed row: two rings ripple out of the reading's key, one after the other, to say it
     * can be tapped and that the reading is live. Each grows to `rippleScale` and fades from
     * `rippleOpacity` over `rippleMs`, the second `rippleMs / 2` behind, then rests `rippleRestMs`.
     * Transform and opacity only; only while Home is in front; a single still ring under reduce motion.
     */
    rippleMs: 1600,
    rippleRestMs: 900,
    rippleScale: 1.7,
    rippleOpacity: 0.45,
  },
  /**
   * Home's market tiles: the chosen pill's dark fill fades in over `pillMs`, in place (on the UI thread); the old tiles
   * are hidden on the tap and the new ones fade in over `tilesInMs`, drifting `drift` points in from the
   * right, from the frame they are first drawn. The row itself is a plain native scroll,
   * so it moves at the display's rate under the finger.
   */
  tiles: { pillMs: 180, tilesInMs: 240, drift: 16 },
  /**
   * A market tile's favourite star: keeping one dips it to 72% over `dipMs` and springs it back on `pop`
   * (bouncy, so it overshoots and settles) with a turn, while gold sparks travel `sparkReach` points out and
   * fade over `burstMs`; letting one go dips to 82% and settles on `settle`.
   */
  star: {
    dipMs: 90,
    pop: { duration: 460, dampingRatio: 0.42 },
    settle: { duration: 280, dampingRatio: 0.8 },
    burstMs: 460,
    sparkReach: 22,
  },
  /**
   * The events timeline: the next release's ring breathes out over `pulseMs` and rests `pulseRestMs`. The chart draws in over `mood.chartDrawMs` as the Fear & Greed chart does.
   */
  timeline: { pulseMs: 1400, pulseRestMs: 1000 },
  /**
   * The news screen's filter switch: the list fades out over `outMs` (ease-in), is swapped while clear, and
   * fades in over `inMs` on iOS's emphasised ease-out, rising `rise` points.
   */
  news: { outMs: 120, inMs: 300, rise: 10 },
  /**
   * Home's search hints: each holds for `holdMs`, lifts `travel` points and fades over `outMs`, and the next
   * rises in from below over `inMs` (exit quicker than entrance).
   */
  hint: { holdMs: 2600, outMs: 160, inMs: 260, travel: 10 },
  /**
   * Perps Arena's lobby: a waiting player's face pops into a pool's stack on `avatarIn` and leaves in
   * `avatarOutMs`, so the stack grows and shrinks with the real count. Transform and opacity on the UI thread.
   */
  arena: {
    /** A cover's players slide in from their sides on a landing spring; the VS badge pops after them. */
    artIn: { duration: 340, dampingRatio: 0.7, badgeDelayMs: 120 },
    /** The seat still being filled breathes once every `searchPulseMs`, only while the screen is in front. */
    searchPulseMs: 1400,
    /**
     * The full-screen stage: its rays turn once every `raysTurnMs` (linear, slow enough to read as light, not
     * a spinner), and while an opponent is looked for two rings ripple out of the empty seat every `radarMs`.
     * Loops run only while the screen is in front; under reduce motion the stage is still.
     */
    raysTurnMs: 24_000,
    radarMs: 1800,
    /** One twinkle of the stage's stars (bright, faint, bright), each star on its own phase of it. */
    twinkleMs: 2_600,
    /** The banners' floating objects: one slow drift-and-sway loop, as the sign-in scene's objects float. */
    floatMs: 7_000,
    avatarIn: { duration: 320, dampingRatio: 0.65 },
    avatarOutMs: 160,
    /**
     * The chart's live PnL badge: on each change of mood the new emoji springs in over the old one fading
     * out, and the badge bumps once (`bumpMs` up, then back); while the mood holds, the emoji keeps one small
     * loop in character (a bounce up, a rock, a shiver, a droop) every `loopMs`, only while the screen is in front.
     */
    mood: { popIn: { duration: 300, dampingRatio: 0.55 }, outMs: 140, bumpMs: 140, loopMs: 1_100 },
    /**
     * A big emoji over the chart when your mood changes: it pops in over the first 20% of `ms` (overshooting
     * to 1.2, then settling), holds while it rises, and fades over the last 18% (about 200 ms). At most one
     * every `gapMs`, so a PnL hovering on a band's edge cannot flicker faces.
     */
    moodBurst: { ms: 1_100, gapMs: 2_000 },
    /**
     * The PnL keys' live reactions: the leader's laughing face and the trailing side's crying face spring in
     * when the lead changes hands, then keep their loops while the screen is in front: a quick laughing
     * bounce every `laughMs`, a slow sobbing shake every `cryMs`.
     */
    reaction: { popIn: { duration: 320, dampingRatio: 0.55 }, outMs: 140, laughMs: 520, cryMs: 900 },
    /**
     * A win on the result's stage. Your face grows to `liftScale` (a loss settles to `lostScale`) on a
     * landing spring, the crown drops onto it after `crownDelayMs` and bobs on `bobMs` while the screen is in
     * front, coins and sparks burst out of it once over `burstMs`, and confetti falls across the stage once:
     * each piece over `confettiMs`, the pieces let go across `confettiStaggerMs`. The payout key pops once after
     * `payoutDelayMs`. Under reduce motion: the end state, no confetti.
     */
    win: {
      lift: { duration: 340, dampingRatio: 0.6 },
      liftScale: 1.12,
      lostScale: 0.9,
      crownIn: { duration: 340, dampingRatio: 0.5 },
      crownDelayMs: 240,
      burstMs: 1_100,
      confettiMs: 2_400,
      confettiStaggerMs: 900,
      bobMs: 2_400,
      payoutDelayMs: 520,
      payoutPulseMs: 160,
    },
  },
} as const;
