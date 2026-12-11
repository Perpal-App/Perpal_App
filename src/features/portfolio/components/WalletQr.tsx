import { useMemo, type ReactNode } from 'react';
import Svg, { Path } from 'react-native-svg';
import { createQRCode } from 'react-native-qrcode-styled/lib/module/adapters/qrcode';
import {
  getPieceRoundedSquarePathData,
  getRoundedInnerEyePathData,
  getRoundedOuterEyePathData,
  isCoordsOfInnerEyes,
  isCoordsOfOuterEyes,
  isLiquidPieceInEyes,
} from 'react-native-qrcode-styled/lib/module/helpers';

const EYES = ['topLeft', 'topRight', 'bottomLeft'] as const;
/** Seam cover, in points: 0.25 on each side of a module, under a twentieth of its width. */
const SEAM = 0.5;

type WalletQrProps = {
  readonly data: string;
  readonly moduleSize: number;
  readonly moduleRadius: number;
  /** The concave fillet that glues diagonal neighbours into one soft shape. */
  readonly liquidRadius: number;
  readonly outerEyeRadius: number;
  readonly innerEyeRadius: number;
  readonly color: string;
  readonly eyeColor: string;
  /** Drawn over the code, in its coordinates: the centre badge. */
  readonly children?: (size: number) => ReactNode;
};

/**
 * The receive QR, drawn as two SVG paths: every module in one, the three eyes in the other.
 *
 * Same geometry as `react-native-qrcode-styled` (its own path builders and encoder), but that
 * component renders one `<Path>` per module and per fillet, about a thousand native views for an
 * address at error correction H. Mounting those blocked the card from appearing for a noticeable
 * moment. Joined into two paths the code mounts as two views, and the path data is computed once
 * per address.
 */
export function WalletQr({
  children,
  color,
  data,
  eyeColor,
  innerEyeRadius,
  liquidRadius,
  moduleRadius,
  moduleSize,
  outerEyeRadius,
}: WalletQrProps) {
  const geometry = useMemo(() => {
    const { bitMatrix } = createQRCode(data, { errorCorrectionLevel: 'H' });
    const count = bitMatrix.length;
    const size = count * moduleSize;
    const radii = [moduleRadius, moduleRadius, moduleRadius, moduleRadius];
    const pieces: string[] = [];
    const filled = (x: number, y: number) => bitMatrix[y]?.[x] === 1;
    for (let y = 0; y < count; y += 1) {
      for (let x = 0; x < count; x += 1) {
        if (filled(x, y)) {
          if (isCoordsOfInnerEyes(x, y, count) || isCoordsOfOuterEyes(x, y, count)) continue;
          pieces.push(getPieceRoundedSquarePathData({
            x,
            y,
            size: moduleSize,
            borderRadius: radii,
            isGlued: true,
            isLiquid: true,
            bitMatrix,
          }));
        } else if (!isLiquidPieceInEyes(x, y, count)) {
          pieces.push(fillets(x, y, moduleSize, liquidRadius, filled));
        }
      }
    }
    const eyes = EYES.map((position) =>
      getRoundedOuterEyePathData(position, [outerEyeRadius, outerEyeRadius, outerEyeRadius, outerEyeRadius], moduleSize, size)
      + getRoundedInnerEyePathData(position, [innerEyeRadius, innerEyeRadius, innerEyeRadius, innerEyeRadius], moduleSize, size));
    return { size, pieces: pieces.join(''), eyes: eyes.join('') };
  }, [data, innerEyeRadius, liquidRadius, moduleRadius, moduleSize, outerEyeRadius]);

  return (
    <Svg height={geometry.size} width={geometry.size}>
      {/* A hairline stroke in the same colour closes the antialiasing seams where glued modules
          meet edge to edge, which otherwise show as a faint grid across the code. */}
      <Path d={geometry.pieces} fill={color} stroke={color} strokeWidth={SEAM} />
      <Path d={geometry.eyes} fill={eyeColor} fillRule="evenodd" />
      {children?.(geometry.size)}
    </Svg>
  );
}

/**
 * The concave fillets in an empty cell, one in each corner whose two neighbours are filled. Each is
 * the corner, a point `r` along each edge, and an arc centred `r` in from the corner.
 */
function fillets(
  x: number,
  y: number,
  size: number,
  liquid: number,
  filled: (x: number, y: number) => boolean,
): string {
  const r = Math.min(liquid, size);
  const left = x * size;
  const top = y * size;
  const right = left + size;
  const bottom = top + size;
  let d = '';
  if (filled(x - 1, y) && filled(x, y - 1)) {
    d += `M${left} ${top}L${left + r} ${top}A${r} ${r} 0 0 0 ${left} ${top + r}Z`;
  }
  if (filled(x - 1, y) && filled(x, y + 1)) {
    d += `M${left} ${bottom}L${left + r} ${bottom}A${r} ${r} 0 0 1 ${left} ${bottom - r}Z`;
  }
  if (filled(x + 1, y) && filled(x, y - 1)) {
    d += `M${right} ${top}L${right - r} ${top}A${r} ${r} 0 0 1 ${right} ${top + r}Z`;
  }
  if (filled(x + 1, y) && filled(x, y + 1)) {
    d += `M${right} ${bottom}L${right - r} ${bottom}A${r} ${r} 0 0 0 ${right} ${bottom - r}Z`;
  }
  return d;
}
