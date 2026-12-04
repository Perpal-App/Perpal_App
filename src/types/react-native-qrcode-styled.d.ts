// The installed package ships declarations without a package-level types entry, and its options
// type comes from `qrcode`, which has no types here, so the encoder options are declared here.
declare module 'react-native-qrcode-styled' {
  import type { ComponentProps, ComponentType } from 'react';
  type Base = typeof import('react-native-qrcode-styled/lib/typescript/module/src/index').default;
  const QRCodeStyled: ComponentType<
    ComponentProps<Base> & { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' }
  >;
  export default QRCodeStyled;
}

// Deep imports of the package's compiled encoder and path builders, used by `WalletQr` to draw the
// whole code as two paths. Typed here for the same reason as above: the package has no types entry
// for these files.
declare module 'react-native-qrcode-styled/lib/module/adapters/qrcode' {
  export function createQRCode(
    message: string,
    options: { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' },
  ): { size: number; bitMatrix: (0 | 1)[][] };
}

declare module 'react-native-qrcode-styled/lib/module/helpers' {
  type EyePosition = 'topLeft' | 'topRight' | 'bottomLeft';
  export function getPieceRoundedSquarePathData(options: {
    x: number;
    y: number;
    size: number;
    cornerType?: 'rounded' | 'cut';
    borderRadius?: number[];
    isGlued?: boolean;
    isLiquid?: boolean;
    bitMatrix: (0 | 1)[][];
  }): string;
  export function getRoundedOuterEyePathData(
    position: EyePosition,
    borderRadius: number[],
    pieceSize: number,
    qrSize: number,
  ): string;
  export function getRoundedInnerEyePathData(
    position: EyePosition,
    borderRadius: number[],
    pieceSize: number,
    qrSize: number,
  ): string;
  export function isCoordsOfInnerEyes(x: number, y: number, qrSize: number): boolean;
  export function isCoordsOfOuterEyes(x: number, y: number, qrSize: number): boolean;
  export function isLiquidPieceInEyes(x: number, y: number, qrSize: number): boolean;
}
