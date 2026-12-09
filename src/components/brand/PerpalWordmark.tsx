import Svg, { Path } from 'react-native-svg';
import { light } from '@/theme/tokens';

/**
 * Perpal's wordmark: "Perpal", capital P, in Figtree Bold (weight 700), converted to outlines so it
 * renders identically everywhere and the app ships no extra font.
 *
 * Chosen the way the reference marks are built. Duolingo (Feather Bold), Coinbase (Coinbase Sans),
 * and Slice set a short name in a clean geometric sans at a bold, not heavy, weight, with slightly
 * tightened spacing and nothing else: no outline, no shadow. Figtree is the closest open face to that
 * family (Circular-like geometry, single-storey "a" and round bowls) and reads lighter and more even
 * than the rounded Nunito ExtraBold this replaces, which went blobby at splash size.
 *
 * Figtree is by Erik Kennedy, licensed under the SIL Open Font License 1.1
 * (https://github.com/erikdkennedy/figtree). The capital P is Figtree Bold's own glyph, its left side
 * bearing trimmed like the rest, and "erpal" follows at the P's advance width; tracked −10 units per
 * 1000. Box: 2733 × 900 font units (the second p's descender included).
 */
const WIDTH = 2733;
const HEIGHT = 900;
const OUTLINES =
  'M0 700L0 0L260 0Q334 0 391 29.5Q448 59 480 111.5Q512 164 512 233Q512 302 481 355Q450 408 395.5 4' +
  '38Q341 468 271 468L137 468L137 700L0 700ZM137 342L268 342Q314 342 343.5 311.5Q373 281 373 233Q37' +
  '3 185 340.5 155Q308 125 257 125L137 125L137 342ZM800 712Q726 712 669 678.5Q612 645 579.5 586Q547' +
  ' 527 547 450Q547 373 580.5 314Q614 255 672.5 221.5Q731 188 807 188Q873 188 928.5 222.5Q984 257 1' +
  '017.5 323.5Q1051 390 1051 485H685Q690 535 728 564.5Q766 594 814 594Q855 594 881 576.5Q907 559 92' +
  '1 531L1039 577Q1018 619 984.5 649.5Q951 680 905 696Q859 712 800 712ZM692 387H908Q905 356 888 337' +
  'Q871 318 848 309Q825 300 803 300Q782 300 757.5 308.5Q733 317 714.5 336Q696 355 692 387ZM1118 700' +
  'V200H1250V291.6Q1280.8 244.6 1328.5 221.3Q1376.2 198 1427 198V325.6Q1381.2 325.6 1340.7 336.9Q13' +
  '00.2 348.2 1275.1 373Q1250 397.8 1250 437.4V700ZM1492 900V200H1616.4L1621.6 270.6Q1647 231 1685.' +
  '7 209.5Q1724.4 188 1774.8 188Q1843.8 188 1894.5 220Q1945.2 252 1973 310.7Q2000.8 369.4 2000.8 45' +
  '0Q2000.8 529.6 1973 588.8Q1945.2 648 1894.5 680Q1843.8 712 1774.8 712Q1725 712 1687.2 691.1Q1649' +
  '.4 670.2 1624 632.4V900ZM1741.2 590.8Q1776.9 590.8 1804.3 572.7Q1831.8 554.6 1847.9 522.9Q1864 4' +
  '91.2 1864 450Q1864 408.8 1848.5 377.1Q1833 345.5 1805.5 327.6Q1778 309.8 1742.2 309.8Q1707.8 309' +
  '.8 1680.9 327.7Q1654.1 345.5 1639 377.2Q1624 408.9 1624 450.1Q1624 491.2 1639 523Q1654 554.9 168' +
  '0.5 572.8Q1706.9 590.8 1741.2 590.8ZM2240 712Q2150 712 2100.5 672Q2051 632 2051 559Q2051 479 210' +
  '4.5 438.5Q2158 398 2255 398H2373Q2366 352 2344 327.5Q2322 303 2281 303Q2249 303 2223 317Q2197 33' +
  '1 2179 360L2063 320Q2077 288 2104 257.5Q2131 227 2174.5 207.5Q2218 188 2281 188Q2357 188 2407.5 ' +
  '217Q2458 246 2482.5 298.5Q2507 351 2506 423L2503 700H2380L2378 642Q2359 676 2324.5 694Q2290 712 ' +
  '2240 712ZM2262 602Q2294 602 2320 587Q2346 572 2361 548Q2376 524 2376 498V496H2301Q2236 496 2211 ' +
  '511.5Q2186 527 2186 555Q2186 577 2206 589.5Q2226 602 2262 602ZM2601 700V0H2733V700Z';

type PerpalWordmarkProps = {
  /** Logical width. Height follows the wordmark's aspect ratio. */
  width: number;
  color?: string;
};

export function PerpalWordmark({ width, color = light.brand }: PerpalWordmarkProps) {
  return (
    <Svg
      accessibilityLabel="Perpal"
      accessibilityRole="image"
      height={(width * HEIGHT) / WIDTH}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      width={width}
    >
      <Path d={OUTLINES} fill={color} />
    </Svg>
  );
}
