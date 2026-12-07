import { returnIdlePhoenixCollateral } from '@/integrations/perps/phoenix/phoenixAutoReturn';
import type { PhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolio';
import { refreshPhoenixPortfolioSnapshot } from '@/integrations/perps/phoenix/phoenixPortfolioStore';
import { ensurePhoenixCollateralInWallet, hasPendingPhoenixWithdrawal } from '@/integrations/perps/phoenix/phoenixWithdrawal';
import { readPendingTradeAction } from '@/integrations/perps/tradeActionStorage';
import { confirmSignature } from '@/integrations/solana/transactionConfirmation';

jest.mock('@/integrations/solana/transactionConfirmation', () => ({ confirmSignature: jest.fn() }));
jest.mock('@/integrations/perps/phoenix/phoenixPortfolioStore', () => ({ refreshPhoenixPortfolioSnapshot: jest.fn() }));
jest.mock('@/integrations/perps/tradeActionStorage', () => ({ readPendingTradeAction: jest.fn() }));
jest.mock('@/integrations/perps/phoenix/phoenixTransactions', () => ({
  withPhoenixAction: (_owner: string, action: () => Promise<unknown>) => action(),
}));
jest.mock('@/integrations/perps/phoenix/phoenixWithdrawal', () => ({
  hasPendingPhoenixWithdrawal: jest.fn(), ensurePhoenixCollateralInWallet: jest.fn(),
}));

const ensure = jest.mocked(ensurePhoenixCollateralInWallet);
const confirm = jest.mocked(confirmSignature);
const refresh = jest.mocked(refreshPhoenixPortfolioSnapshot);
const input = {
  account: 'wallet', apiOrigin: 'https://phoenix.example.test', closeOrderId: 'order', closeSignature: 'signature',
  mint: 'usdc', publicSigner: jest.fn(), reviewedFeeBaseUnits: 5_000n, rpcUrl: 'https://rpc.example.test',
  signer: { publicKey: new Uint8Array(32), sign: jest.fn() },
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(hasPendingPhoenixWithdrawal).mockResolvedValue(false);
  jest.mocked(readPendingTradeAction).mockResolvedValue(null);
});

it('keeps funds on Phoenix while the approved close is only submitted', async () => {
  confirm.mockResolvedValue('submitted');
  await expect(returnIdlePhoenixCollateral({ ...input, reviewedUntilMs: Date.now() + 60_000 })).resolves.toBeNull();
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ signature: input.closeSignature }));
  expect(refresh).not.toHaveBeenCalled();
  expect(ensure).not.toHaveBeenCalled();
});

it('returns the live free balance after confirmation with the approved fee and recipient', async () => {
  confirm.mockResolvedValue('confirmed');
  const flat = { initialized: true, positions: [], orders: [], availableToWithdraw: '1.25' } as unknown as PhoenixPortfolioSnapshot;
  refresh.mockResolvedValue(flat);
  const receipt = { creditedBaseUnits: 1_245_000n, feeBaseUnits: 5_000n, requestedBaseUnits: 1_250_000n };
  ensure.mockResolvedValue(receipt);
  await expect(returnIdlePhoenixCollateral({ ...input, reviewedUntilMs: Date.now() + 60_000 })).resolves.toEqual(receipt);
  expect(ensure).toHaveBeenCalledWith(null, expect.objectContaining({
    account: input.account, feePayer: input.account, onlyIdle: true,
    reviewedFeeBaseUnits: input.reviewedFeeBaseUnits, reviewedGross: 1_250_000n,
  }));
});
