/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import { PHOENIX_PROGRAM_ADDRESS } from '@ellipsis-labs/rise';
import { base58 } from '@scure/base';

import { parseSolanaWalletAction } from '@/integrations/solana/solanaWalletActivityParser';

it('recognizes confirmed Phoenix market orders and excludes wallet setup from trade fallback', () => {
  const action = (discriminator: readonly number[]) => parseSolanaWalletAction({
    mainAddress: 'sample-main-wallet',
    tradingAddress: 'sample-previous-wallet',
    phoenixProgramId: PHOENIX_PROGRAM_ADDRESS,
    usdcMint: 'sample-usdc',
    usdtMint: 'sample-usdt',
    transaction: {
      meta: { err: null },
      transaction: { message: { instructions: [{
        programId: PHOENIX_PROGRAM_ADDRESS,
        data: base58.encode(Uint8Array.from(discriminator)),
      }] } },
    },
  });

  expect(action([90, 118, 192, 252, 192, 99, 39, 145])).toMatchObject({ type: 'perps', marketOrder: true });
  expect(action([75, 243, 224, 167, 1, 5, 51, 32])).not.toHaveProperty('marketOrder');
});
