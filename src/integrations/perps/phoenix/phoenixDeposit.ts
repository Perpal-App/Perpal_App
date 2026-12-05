import { PublicKey, Transaction } from '@solana/web3.js';
import {
  readNativeSolBalance,
  readSwapTokenAccount,
  readTokenAccountRent,
} from '@/integrations/solana/stablecoinSwapBalances';

import { getPhoenixDepositInstructions, phoenixCollateralMint } from './phoenixCollateralInstructions';
import {
  phoenixBlockhash, phoenixNetworkFee, quotePhoenixTransaction, type PhoenixRpc,
} from './phoenixTransactions';

type DepositIntent = {
  readonly apiOrigin: string;
  readonly amountBaseUnits: bigint;
  readonly feePayer: string;
  readonly mint: string;
  readonly owner: string;
};

type PhoenixDepositQuote = {
  readonly rentLamports: bigint;
  readonly simulation: 'passed' | 'insufficient-token' | 'insufficient-sol';
  readonly tokenBalanceBaseUnits: bigint;
};

export async function quotePhoenixDeposit(input: DepositIntent & PhoenixRpc): Promise<PhoenixDepositQuote> {
  if (input.amountBaseUnits <= 0n ||
      input.amountBaseUnits > 0xffff_ffff_ffff_ffffn) {
    throw new Error('Enter a valid USDC deposit amount.');
  }
  if (input.owner !== input.feePayer && !new PublicKey(input.owner).equals(new PublicKey(input.signer.publicKey))) {
    throw new Error('The trading account changed. Review the deposit again.');
  }
  const [transaction, solBalanceLamports, token, collateral, tokenRent] = await Promise.all([
    buildDeposit(input, input),
    readNativeSolBalance({ ...input, owner: input.feePayer }),
    readSwapTokenAccount({ ...input, decimals: 6 }),
    phoenixCollateralMint(input.apiOrigin).then((mint) => readSwapTokenAccount({ ...input, mint, decimals: 6 })),
    readTokenAccountRent(input),
  ]);

  const feeLamports = await phoenixNetworkFee(transaction, input);
  const rentLamports = collateral.exists ? 0n : tokenRent;
  const simulation = token.amountBaseUnits < input.amountBaseUnits ? 'insufficient-token'
    : solBalanceLamports < feeLamports + rentLamports ? 'insufficient-sol' : 'passed';
  if (simulation === 'passed') await quotePhoenixTransaction(transaction, input);
  return { rentLamports, simulation, tokenBalanceBaseUnits: token.amountBaseUnits };
}

async function buildDeposit(intent: DepositIntent, rpc: PhoenixRpc): Promise<Transaction> {
  const [blockhash, instructions] = await Promise.all([
    phoenixBlockhash(rpc),
    getPhoenixDepositInstructions({
      apiOrigin: intent.apiOrigin, mint: intent.mint, owner: intent.owner,
      payer: intent.feePayer, amount: intent.amountBaseUnits,
    }),
  ]);
  return new Transaction({ feePayer: new PublicKey(intent.feePayer), recentBlockhash: blockhash })
    .add(...instructions);
}
