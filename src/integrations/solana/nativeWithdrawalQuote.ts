import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js';

import {
  readNativeWithdrawalQuoteInputs,
  transactionFee,
  type WithdrawalRpcInput,
} from '@/integrations/solana/directWithdrawalRpc';
import { resolveNativeWithdrawalAmount } from '@/integrations/solana/nativeWithdrawalAmount';

export async function quoteNativeWithdrawalMaximum(
  owner: string,
  rpc: WithdrawalRpcInput,
): Promise<bigint> {
  const { blockhash: recentBlockhash, solBalance: balanceLamports, nativeRentMinimum: rentMinimumLamports } =
    await readNativeWithdrawalQuoteInputs(owner, rpc);
  const feePayer = new PublicKey(owner);
  // A fee-only message works before a recipient is entered. The actual transfer is built at review.
  const message = new Transaction({ feePayer, recentBlockhash }).add(SystemProgram.transfer({
    fromPubkey: feePayer,
    toPubkey: feePayer,
    lamports: 1n,
  }));
  const feeLamports = await transactionFee(message, rpc);
  return resolveNativeWithdrawalAmount({
    amount: 'max', balanceLamports, feeLamports, rentMinimumLamports,
  });
}
