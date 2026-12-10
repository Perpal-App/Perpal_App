/** @jest-environment-options {"customExportConditions":["node","node-addons"]} */
import { EMBER_PROGRAM_ADDRESS, getEmberWithdrawEncoder, getWithdrawFundsEncoder, USDC_MINT_ADDRESS } from '@ellipsis-labs/rise';
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Keypair, PublicKey, TransactionInstruction } from '@solana/web3.js';

import {
  getPhoenixDepositInstructions,
  getPhoenixWithdrawalInstructions,
} from '@/integrations/perps/phoenix/phoenixCollateralInstructions';
import { verifiedPhoenixClient } from '@/integrations/perps/phoenix/phoenixTransactions';

jest.mock('@/integrations/perps/phoenix/phoenixTransactions', () => ({
  phoenixInstruction: (instruction: TransactionInstruction) => instruction,
  verifiedPhoenixClient: jest.fn(),
  verifyPhoenixInstructions: jest.fn(),
}));

const address = (byte: number) => Keypair.fromSeed(new Uint8Array(32).fill(byte)).publicKey;
const owner = address(1);
const collateralMint = address(2);
const globalVault = address(3);
const phoenix = address(4);
const usdcMint = new PublicKey(USDC_MINT_ADDRESS);
const usdcAta = getAssociatedTokenAddressSync(usdcMint, owner);
const collateralAta = getAssociatedTokenAddressSync(collateralMint, owner);
const input = {
  apiOrigin: 'https://phoenix.example',
  owner: owner.toBase58(),
  payer: owner.toBase58(),
  mint: USDC_MINT_ADDRESS,
  amount: 450_000n,
};

function instruction(programId: PublicKey, accounts: PublicKey[] = []) {
  return new TransactionInstruction({
    programId,
    keys: accounts.map((pubkey) => ({ pubkey, isSigner: pubkey.equals(owner), isWritable: true })),
  });
}

function fixture() {
  const setup = instruction(phoenix);
  const ember = new PublicKey(EMBER_PROGRAM_ADDRESS);
  const wrap = instruction(ember, [owner, ember, usdcMint, collateralMint, usdcAta, collateralAta]);
  const deposit = instruction(phoenix, [phoenix, phoenix, phoenix, owner, collateralAta, phoenix, globalVault]);
  const withdraw = instruction(phoenix, [phoenix, phoenix, phoenix, owner, phoenix, phoenix, globalVault, collateralAta]);
  withdraw.data = Buffer.from(getWithdrawFundsEncoder().encode(input.amount));
  const unwrap = instruction(ember, [owner, ember, usdcMint, collateralMint, usdcAta, collateralAta]);
  unwrap.data = Buffer.from(getEmberWithdrawEncoder().encode(input.amount));
  const depositInstructions = [setup, wrap, deposit];
  const withdrawalInstructions = [setup, setup, setup, withdraw, unwrap];
  jest.mocked(verifiedPhoenixClient).mockResolvedValue({
    client: {
      pda: { getProgramAddress: () => phoenix.toBase58() },
      ixs: {
        buildDepositIxs: async () => ({ instructions: depositInstructions }),
        buildWithdrawIxs: async () => ({ instructions: withdrawalInstructions }),
      },
    },
    keys: { canonicalMint: collateralMint.toBase58(), globalVault: globalVault.toBase58() },
    usdcMint: USDC_MINT_ADDRESS,
  } as unknown as Awaited<ReturnType<typeof verifiedPhoenixClient>>);
  return { depositInstructions, withdrawalInstructions, wrap, withdraw };
}

describe('Phoenix collateral accounts', () => {
  it('verifies the mints on Ember while the Phoenix vault legs use token accounts', async () => {
    const { depositInstructions, withdrawalInstructions } = fixture();
    await expect(getPhoenixDepositInstructions(input)).resolves.toEqual(depositInstructions);
    await expect(getPhoenixWithdrawalInstructions(input)).resolves.toEqual(withdrawalInstructions);
  });

  it('rejects a substituted USDC source or collateral destination', async () => {
    const { wrap, withdraw } = fixture();
    wrap.keys[4]!.pubkey = collateralAta;
    withdraw.keys[7]!.pubkey = usdcAta;
    await expect(getPhoenixDepositInstructions(input)).rejects.toThrow('unexpected token accounts');
    await expect(getPhoenixWithdrawalInstructions(input)).rejects.toThrow('unexpected token accounts');
  });
});
