import Svg, { Path } from 'react-native-svg';
import { light } from '@/theme/tokens';

/**
 * Perpal's wordmark: lowercase "perpal" in Figtree Bold (weight 700), converted to outlines so it
 * renders identically everywhere and the app ships no extra font.
 *
 * Chosen the way the reference marks are built. Duolingo (Feather Bold), Coinbase (Coinbase Sans),
 * and Slice set a short lowercase name in a clean geometric sans at a bold, not heavy, weight, with
 * slightly tightened spacing and nothing else: no outline, no shadow. Figtree is the closest open
 * face to that family (Circular-like geometry, single-storey "a" and round bowls) and reads lighter
 * and more even than the rounded Nunito ExtraBold this replaces, which went blobby at splash size.
 *
 * Figtree is by Erik Kennedy, licensed under the SIL Open Font License 1.1
 * (https://github.com/erikdkennedy/figtree). Shaped with its kerning, tracked −10 units per 1000.
 * Box: 2745 × 900 font units (descender included).
 */
const WIDTH = 2745;
const HEIGHT = 900;
const OUTLINES =
  'M0 900V200H124.4L129.6 270.6Q155 231 193.7 209.5Q232.4 188 282.8 188Q351.8 188 402.5 220Q453.2 2' +
  '52 481 310.7Q508.8 369.4 508.8 450Q508.8 529.6 481 588.8Q453.2 648 402.5 680Q351.8 712 282.8 712' +
  'Q233 712 195.2 691.1Q157.4 670.2 132 632.4V900ZM249.2 590.8Q284.9 590.8 312.3 572.7Q339.8 554.6 ' +
  '355.9 522.9Q372 491.2 372 450Q372 408.8 356.5 377.1Q341 345.5 313.5 327.6Q286 309.8 250.2 309.8Q' +
  '215.8 309.8 188.9 327.7Q162.1 345.5 147 377.2Q132 408.9 132 450.1Q132 491.2 147 523Q162 554.9 18' +
  '8.5 572.8Q214.9 590.8 249.2 590.8ZM812 712Q738 712 681 678.5Q624 645 591.5 586Q559 527 559 450Q5' +
  '59 373 592.5 314Q626 255 684.5 221.5Q743 188 819 188Q885 188 940.5 222.5Q996 257 1029.5 323.5Q10' +
  '63 390 1063 485H697Q702 535 740 564.5Q778 594 826 594Q867 594 893 576.5Q919 559 933 531L1051 577' +
  'Q1030 619 996.5 649.5Q963 680 917 696Q871 712 812 712ZM704 387H920Q917 356 900 337Q883 318 860 3' +
  '09Q837 300 815 300Q794 300 769.5 308.5Q745 317 726.5 336Q708 355 704 387ZM1130 700V200H1262V291.' +
  '6Q1292.8 244.6 1340.5 221.3Q1388.2 198 1439 198V325.6Q1393.2 325.6 1352.7 336.9Q1312.2 348.2 128' +
  '7.1 373Q1262 397.8 1262 437.4V700ZM1504 900V200H1628.4L1633.6 270.6Q1659 231 1697.7 209.5Q1736.4' +
  ' 188 1786.8 188Q1855.8 188 1906.5 220Q1957.2 252 1985 310.7Q2012.8 369.4 2012.8 450Q2012.8 529.6' +
  ' 1985 588.8Q1957.2 648 1906.5 680Q1855.8 712 1786.8 712Q1737 712 1699.2 691.1Q1661.4 670.2 1636 ' +
  '632.4V900ZM1753.2 590.8Q1788.9 590.8 1816.3 572.7Q1843.8 554.6 1859.9 522.9Q1876 491.2 1876 450Q' +
  '1876 408.8 1860.5 377.1Q1845 345.5 1817.5 327.6Q1790 309.8 1754.2 309.8Q1719.8 309.8 1692.9 327.' +
  '7Q1666.1 345.5 1651 377.2Q1636 408.9 1636 450.1Q1636 491.2 1651 523Q1666 554.9 1692.5 572.8Q1718' +
  '.9 590.8 1753.2 590.8ZM2252 712Q2162 712 2112.5 672Q2063 632 2063 559Q2063 479 2116.5 438.5Q2170' +
  ' 398 2267 398H2385Q2378 352 2356 327.5Q2334 303 2293 303Q2261 303 2235 317Q2209 331 2191 360L207' +
  '5 320Q2089 288 2116 257.5Q2143 227 2186.5 207.5Q2230 188 2293 188Q2369 188 2419.5 217Q2470 246 2' +
  '494.5 298.5Q2519 351 2518 423L2515 700H2392L2390 642Q2371 676 2336.5 694Q2302 712 2252 712ZM2274' +
  ' 602Q2306 602 2332 587Q2358 572 2373 548Q2388 524 2388 498V496H2313Q2248 496 2223 511.5Q2198 527' +
  ' 2198 555Q2198 577 2218 589.5Q2238 602 2274 602ZM2613 700V0H2745V700Z';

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
